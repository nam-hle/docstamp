import { describe, expect, test } from 'vitest';

import { compileGlob, patternMatches } from '../../src/pattern/match.ts';
import { parsePattern } from '../../src/pattern/parse.ts';

const PATTERNS = [
  'src',
  'src/cli',
  'src/cli/run.ts',
  'src/*',
  'src/**',
  'src/**/*.ts',
  'src/*/run.ts',
  'src/cl?',
  'src/{cli,core}',
  'src/{cli,core}/**',
  'src/[a-c]*',
  '**',
  '**/run.ts',
  '**/cli/**',
  '*',
  '*.ts',
  's*c/cli',
  'src/cli/**/x',
  '!src/cli',
  '\\*',
  'a/\\*/b',
];

const PATHS = [
  'src',
  'srcx',
  'src/cli',
  'src/client.ts',
  'src/cli/run.ts',
  'src/cli/run.ts/deep',
  'src/cli/a/b/x',
  'src/core/types.ts',
  'src/dir/run.ts',
  'lib/src/cli/run.ts',
  'run.ts',
  'a/run.ts',
  '*',
  'a/*/b',
  'a/*/b/c',
  'x',
  'x/y/z',
];

// SPEC §8.3 as written: the glob matches the path, or a prefix of it that ends before a "/"
function matchesBySpec(source: string, path: string): boolean {
  const glob = compileGlob(parsePattern(source)!.segments);
  const prefixes = path
    .split('/')
    .map((_, i, parts) => parts.slice(0, i).join('/'))
    .slice(1);
  return [path, ...prefixes].some((candidate) => glob.test(candidate));
}

describe('§8.3 PatternMatches equals the steps of the spec', () => {
  test.each(PATTERNS)('%s', (source) => {
    const pattern = parsePattern(source)!;
    for (const path of PATHS) {
      expect(patternMatches(pattern, path), `${source} on ${path}`).toBe(
        matchesBySpec(source, path),
      );
    }
  });
});
