import type { CoverageEntry, Result } from '../core/types.ts';
import { readKey } from '../core/part.ts';
import { parsePattern } from '../pattern/parse.ts';
import { select } from '../pattern/match.ts';

const toPatterns = (texts: readonly string[]) => texts.flatMap((text) => parsePattern(text) ?? []);

// SPEC §13.5: the files of `coverage` that no Declaration of the entry's `by` depends on
export function uncoveredPaths(
  coverage: readonly CoverageEntry[],
  paths: readonly string[],
  results: readonly Result[],
): string[] {
  const uncovered = new Set<string>();
  for (const entry of coverage) {
    const counted =
      entry.by === undefined
        ? results
        : results.filter((result) => {
            const document = readKey(result.file)?.part?.path ?? result.file;
            return select(toPatterns(entry.by!), [document]).length > 0;
          });
    const covered = new Set(counted.flatMap((result) => result.resolved));
    for (const path of select(toPatterns(entry.files), paths)) {
      if (!covered.has(path)) uncovered.add(path);
    }
  }
  return paths.filter((path) => uncovered.has(path));
}
