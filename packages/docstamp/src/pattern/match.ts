import { sortPaths } from '../core/order.ts';
import { literalPath, type Atom, type ParsedPattern, type Segment } from './parse.ts';

type Node =
  | { kind: 'char'; accepts: (cp: string) => boolean; next: number }
  | { kind: 'star'; next: number }
  | { kind: 'eps'; nexts: number[] }
  | { kind: 'match' };

export interface Glob {
  test(path: string): boolean;
  // SPEC §8.3: the path matches, or a prefix of it that ends immediately before a "/"
  testWithPrefixes(path: string): boolean;
}

const isSlash = (cp: string) => cp === '/';
const notSlash = (cp: string) => cp !== '/';

function classAccepts(atom: Extract<Atom, { kind: 'class' }>): (cp: string) => boolean {
  const inItems = (cp: string) => {
    const code = cp.codePointAt(0) ?? 0;
    return atom.items.some(
      ([lo, hi]) => code >= (lo.codePointAt(0) ?? 0) && code <= (hi.codePointAt(0) ?? 0),
    );
  };
  return (cp) => cp !== '/' && inItems(cp) !== atom.negated;
}

class Builder {
  readonly nodes: Node[] = [];
  add(node: Node): number {
    this.nodes.push(node);
    return this.nodes.length - 1;
  }
  atom(atom: Atom, next: number): number {
    switch (atom.kind) {
      case 'lit':
        return this.add({ kind: 'char', accepts: (cp) => cp === atom.value, next });
      case 'star':
        return this.add({ kind: 'star', next });
      case 'any':
        return this.add({ kind: 'char', accepts: notSlash, next });
      case 'class':
        return this.add({ kind: 'char', accepts: classAccepts(atom), next });
      case 'alt':
        return this.add({ kind: 'eps', nexts: atom.alts.map((alt) => this.atoms(alt, next)) });
    }
  }
  atoms(atoms: Atom[], next: number): number {
    return atoms.reduceRight((following, atom) => this.atom(atom, following), next);
  }
}

// SPEC §8.2: a position-set simulation, linear in the path for a pattern, never backtracking
export function compileGlob(segments: Segment[]): Glob {
  const b = new Builder();
  let next = b.add({ kind: 'match' });
  const slashTo = (target: number) => b.add({ kind: 'char', accepts: isSlash, next: target });
  segments.toReversed().forEach((segment, offset) => {
    const last = offset === 0;
    if (segment.kind === 'parts') {
      next = b.atoms(segment.atoms, last ? next : slashTo(next));
      return;
    }
    const body = b.add({ kind: 'eps', nexts: [] });
    const first = b.add({ kind: 'char', accepts: notSlash, next: body });
    const more = b.add({ kind: 'char', accepts: notSlash, next: body });
    if (last) {
      b.nodes[body] = { kind: 'eps', nexts: [more, next, slashTo(first)] };
      next = first;
      return;
    }
    const loop = b.add({ kind: 'eps', nexts: [next, first] });
    b.nodes[body] = { kind: 'eps', nexts: [more, slashTo(loop)] };
    next = loop;
  });
  const start = next;
  const { nodes } = b;
  const close = (into: Set<number>, id: number): void => {
    if (into.has(id)) return;
    into.add(id);
    const node = nodes[id]!;
    if (node.kind === 'eps') node.nexts.forEach((n) => close(into, n));
    else if (node.kind === 'star') close(into, node.next);
  };
  // the states a node leads to without reading a code point, computed once per glob
  const closures = nodes.map((_, id) => {
    const into = new Set<number>();
    close(into, id);
    return [...into].filter((reached) => nodes[reached]!.kind !== 'eps');
  });
  const isMatch = (id: number) => nodes[id]!.kind === 'match';
  const seenAt = new Uint32Array(nodes.length);
  let step = 0;
  const run = (path: string, withPrefixes: boolean): boolean => {
    let states = closures[start]!;
    for (const cp of path) {
      if (withPrefixes && cp === '/' && states.some(isMatch)) return true;
      step += 1;
      const advanced: number[] = [];
      for (const id of states) {
        const node = nodes[id]!;
        const reached =
          node.kind === 'char' && node.accepts(cp)
            ? closures[node.next]!
            : node.kind === 'star' && cp !== '/'
              ? closures[id]!
              : [];
        for (const next of reached) {
          if (seenAt[next] === step) continue;
          seenAt[next] = step;
          advanced.push(next);
        }
      }
      if (advanced.length === 0) return false;
      states = advanced;
    }
    return states.some(isMatch);
  };
  return { test: (path) => run(path, false), testWithPrefixes: (path) => run(path, true) };
}

interface Matcher {
  // the path of a pattern of Literals only, which needs no glob
  literal: string | null;
  // the leading literal segments of any other pattern, followed by "/": every match starts with it
  head: string;
  glob: Glob | null;
  // every Declaration asks a shared pattern about the same files of the Universe
  answers: Map<string, boolean>;
}

function headOf(pattern: ParsedPattern): string {
  const firstGlob = pattern.segments.findIndex(
    (segment) => literalPath({ negated: false, segments: [segment] }) === null,
  );
  const literals = pattern.segments.slice(0, firstGlob);
  return literals
    .map((segment) => `${literalPath({ negated: false, segments: [segment] })}/`)
    .join('');
}

const cache = new WeakMap<ParsedPattern, Matcher>();
function matcherOf(pattern: ParsedPattern): Matcher {
  let matcher = cache.get(pattern);
  if (!matcher) {
    const literal = literalPath(pattern);
    const head = literal === null ? headOf(pattern) : '';
    matcher = { literal, head, glob: null, answers: new Map() };
    cache.set(pattern, matcher);
  }
  return matcher;
}

// SPEC §8.3: steps 2 and 3 in one pass over the path
export function patternMatches(pattern: ParsedPattern, path: string): boolean {
  const matcher = matcherOf(pattern);
  if (matcher.literal !== null) {
    return path === matcher.literal || path.startsWith(`${matcher.literal}/`);
  }
  if (!path.startsWith(matcher.head)) return false;
  let answer = matcher.answers.get(path);
  if (answer === undefined) {
    matcher.glob ??= compileGlob(pattern.segments);
    answer = matcher.glob.testWithPrefixes(path);
    matcher.answers.set(path, answer);
  }
  return answer;
}

// SPEC §8.4
export function select(
  patterns: readonly ParsedPattern[],
  candidates: readonly string[],
): string[] {
  return sortPaths(candidates).filter((path) => {
    let selected = false;
    for (const pattern of patterns) {
      if (patternMatches(pattern, path)) selected = !pattern.negated;
    }
    return selected;
  });
}

// SPEC §12.3 step 6, §13.8 step 4.2
export function viaOf(
  dependencies: readonly string[],
  patterns: readonly ParsedPattern[],
  path: string,
): string[] {
  return dependencies.filter((_, i) => !patterns[i]!.negated && patternMatches(patterns[i]!, path));
}
