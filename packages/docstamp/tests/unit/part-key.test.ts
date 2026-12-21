import { describe, expect, it } from 'vitest';
import { isLockKey, readKey } from '../../src/core/part.ts';

describe('§9.4.1 ReadKey', () => {
  it('reads a key without a colon as the file it names', () => {
    expect(readKey('docs/guide.md')).toEqual({ file: 'docs/guide.md' });
  });

  it('reads path:selector as a part, the selector verbatim', () => {
    expect(readKey('docs/guide.md:Insert an Element')).toEqual({
      file: 'docs/guide.md:Insert an Element',
      part: { path: 'docs/guide.md', raw: 'Insert an Element' },
    });
    expect(readKey('a.json:x:y')?.part).toEqual({ path: 'a.json', raw: 'x:y' });
  });

  it('reads \\: in the path as a colon of the file name', () => {
    expect(readKey('notes\\:2024.md')).toEqual({ file: 'notes:2024.md' });
    expect(readKey('notes\\:2024.md:Intro')).toEqual({
      file: 'notes:2024.md:Intro',
      part: { path: 'notes:2024.md', raw: 'Intro' },
    });
  });

  it('refuses a path that is no RepoPath, an empty or control selector, a non-NFC key', () => {
    expect(readKey('../a.md:x')).toBeNull();
    expect(readKey('/a.md:x')).toBeNull();
    expect(readKey('a.md:')).toBeNull();
    expect(readKey(':x')).toBeNull();
    expect(readKey('a.md:x\ty')).toBeNull();
    expect(readKey('a.md:e\u0301')).toBeNull();
  });
});

describe('§11.1 a Lockfile key', () => {
  it('is a RepoPath or the name of a Part Declaration', () => {
    expect(isLockKey('docs/guide.md')).toBe(true);
    expect(isLockKey('docs/guide.md:Insert an Element')).toBe(true);
    expect(isLockKey('docs/guide.md:Input/Output/')).toBe(true);
    expect(isLockKey('../guide.md:x')).toBe(false);
    expect(isLockKey('')).toBe(false);
  });
});
