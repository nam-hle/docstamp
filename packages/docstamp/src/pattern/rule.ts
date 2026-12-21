import { isRepoPath } from '../core/repo-path.ts';

// SPEC §9.7.1
type TemplatePart =
  | { readonly kind: 'literal'; readonly text: string }
  | { readonly kind: 'capture'; readonly name: string };

export interface Template {
  readonly parts: readonly TemplatePart[];
  readonly test: RegExp;
}

const NAME = /^[a-z][a-z0-9_]*$/u;
const PLACEHOLDER = /\\[^]|\{([a-z][a-z0-9_]*)\}/gu;
const SUBSTITUTED = /[\\*?[\]{},!:]/gu;
const REGEXP_SPECIAL = /[\\^$.*+?()[\]{}|]/gu;

// SPEC §9.7.1: the template, or the reason it is not one
export function parseTemplate(key: string): Template | string {
  const parts: TemplatePart[] = [];
  const addLiteral = (text: string) => {
    const last = parts.at(-1);
    if (last?.kind === 'literal')
      parts[parts.length - 1] = { kind: 'literal', text: last.text + text };
    else parts.push({ kind: 'literal', text });
  };
  // oxlint-disable-next-line typescript/no-misused-spread -- code point split is intended
  const cps = [...key];
  for (let i = 0; i < cps.length; i += 1) {
    const cp = cps[i]!;
    if (cp === '\\') {
      const next = cps[i + 1];
      if (next === undefined || next === '/')
        return 'a "\\" must escape a code point other than "/"';
      addLiteral(next);
      i += 1;
    } else if (cp === '{') {
      const close = cps.indexOf('}', i);
      const name = close === -1 ? '' : cps.slice(i + 1, close).join('');
      if (!NAME.test(name)) return 'a "{" must open a capture such as {path}, or be written "\\{"';
      if (parts.some((p) => p.kind === 'capture' && p.name === name)) {
        return `the capture {${name}} occurs twice`;
      }
      if (parts.at(-1)?.kind === 'capture') return 'two captures must have a literal between them';
      parts.push({ kind: 'capture', name });
      i = close;
    } else if ('*?[],}'.includes(cp)) {
      return `"${cp}" is not allowed in a template; write "\\${cp}" for a literal`;
    } else addLiteral(cp);
  }
  if (!parts.some((p) => p.kind === 'capture')) return 'it has no capture such as {path}';
  const probe = parts.map((p) => (p.kind === 'literal' ? p.text : 'x')).join('');
  if (!isRepoPath(probe)) return 'with its captures filled in, it is not a path in the repository';
  const source = parts
    .map((p) => (p.kind === 'literal' ? p.text.replaceAll(REGEXP_SPECIAL, '\\$&') : '(.+?)'))
    .join('');
  return { parts, test: new RegExp(`^${source}$`, 'su') };
}

// SPEC §9.7.2: lazy captures bind the first, then the second, as short as they can
export function matchTemplate(template: Template, path: string): Map<string, string> | null {
  const found = template.test.exec(path);
  if (found === null) return null;
  const names = template.parts.filter((p) => p.kind === 'capture').map((p) => p.name);
  return new Map(names.map((name, i) => [name, found[i + 1]!]));
}

// SPEC §9.7.1: the names a dependency String writes as placeholders
export function placeholdersOf(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].flatMap((m) => (m[1] === undefined ? [] : [m[1]]));
}

// SPEC §9.7.3
export function substitute(text: string, bindings: ReadonlyMap<string, string>): string {
  return text.replaceAll(PLACEHOLDER, (found, name?: string) =>
    name === undefined ? found : bindings.get(name)!.replaceAll(SUBSTITUTED, '\\$&'),
  );
}

// SPEC §9.7.4: the String with each placeholder filled in, to check it as a Pattern
export const probeOf = (text: string): string =>
  text.replaceAll(PLACEHOLDER, (found, name?: string) => (name === undefined ? found : 'x'));
