import type { Declaration, ReverseDependent, Diagnostic } from '../core/types.ts';
import { patternMatches, select } from '../pattern/match.ts';
import { parsePattern, type ParsedPattern } from '../pattern/parse.ts';
import { canonicalForm } from '../core/diagnostics.ts';
import { documentOf } from '../core/part.ts';

// SPEC §13.8 step 3.2
export function dependentsOf(
  path: string,
  declarations: readonly Declaration[],
  universe: ReadonlySet<string>,
  attached: readonly Diagnostic[],
): ReverseDependent[] {
  if (!universe.has(path)) return [];
  const found: ReverseDependent[] = [];
  for (const declaration of declarations) {
    if (documentOf(declaration) === path) continue;
    if (attached.some((d) => d.file === declaration.file)) continue;
    const patterns = declaration.dependencies.map(
      (source) => parsePattern(source) as ParsedPattern,
    );
    const selectedEntries = (declaration.selected ?? []).filter((entry) => entry.path === path);
    const selectedVia = selectedEntries.map(canonicalForm);
    const written = new Map(
      selectedEntries.flatMap((entry): [string, string][] =>
        entry.written === undefined ? [] : [[canonicalForm(entry), entry.written]],
      ),
    );
    const display = new Map(
      selectedEntries.flatMap((entry): [string, string][] =>
        entry.display === undefined ? [] : [[canonicalForm(entry), entry.display]],
      ),
    );
    if (select(patterns, [path]).length === 0 && selectedVia.length === 0) continue;
    const patternVia = declaration.dependencies.filter(
      (_, i) => !patterns[i]!.negated && patternMatches(patterns[i]!, path),
    );
    found.push({
      file: declaration.file,
      via: [...patternVia, ...selectedVia],
      ...(written.size === 0 ? {} : { written }),
      ...(display.size === 0 ? {} : { display }),
    });
  }
  return found;
}

// SPEC §13.8 DependentTree, and DirectFirstTree when directFirst is true
export function dependentTree(
  path: string,
  declarations: readonly Declaration[],
  universe: ReadonlySet<string>,
  attached: readonly Diagnostic[],
  directFirst = false,
): ReverseDependent[] {
  const direct = dependentsOf(path, declarations, universe, attached);
  const reserved = new Set(directFirst ? direct.map((d) => d.file) : []);
  const built = new Set<string>();
  const documents = new Map(declarations.map((d) => [d.file, documentOf(d)]));
  const expanded = new Set(reserved);
  const node = (d: ReverseDependent, chain: readonly string[], top: boolean): ReverseDependent => {
    if (chain.includes(d.file)) return { ...d, dependents: [], cycle: true, repeated: false };
    if (!top && expanded.has(d.file)) {
      const later = reserved.has(d.file) && !built.has(d.file);
      return { ...d, dependents: [], cycle: false, repeated: true, ...(later && { below: true }) };
    }
    expanded.add(d.file);
    built.add(d.file);
    // SPEC §13.8 NOTE: what depends on a part's document depends on it
    const document = documents.get(d.file) ?? d.file;
    const dependents = dependentsOf(document, declarations, universe, attached).map((child) =>
      node(child, [...chain, d.file], false),
    );
    return { ...d, dependents, cycle: false, repeated: false };
  };
  return direct.map((d) => node(d, [path], directFirst));
}
