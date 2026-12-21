import type { Result } from '../core/types.ts';
import { parsePattern } from '../pattern/parse.ts';
import { select } from '../pattern/match.ts';

// SPEC §13.5: the files of `coverage` that no Result depends on, in path order
export function uncoveredPaths(
  coverage: readonly string[],
  paths: readonly string[],
  results: readonly Result[],
): string[] {
  const covered = new Set(results.flatMap((result) => result.resolved));
  const patterns = coverage.flatMap((text) => parsePattern(text) ?? []);
  return select(patterns, paths).filter((path) => !covered.has(path));
}
