import { describe, expect, it } from 'vitest';
import { fileHash, storedHash } from '../../src/hash/hash.ts';
import { parseBatch, parseChain, parseEntries } from '../../src/host/git-output.ts';
import type { ChainCommit, TreeEntry } from '../../src/host/git.ts';
import { candidatesOf } from '../../src/history/reviewed.ts';
import { admits, computeUniverse } from '../../src/universe/walk.ts';
import { memoryHost } from '../helpers/memory-fs.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const entry = (object: string): TreeEntry => ({ mode: '100644', object });
const commit = (
  id: string,
  parent: string | null,
  ...changes: ChainCommit['changes']
): ChainCommit => ({ id, parent, changes });

describe('§12.3.1 ReviewedState: the git answers', () => {
  it('reads regular files and links of a tree, not submodules', () => {
    const rows = [`100644 blob ${A}\ta`, `120000 blob ${B}\tl`, `160000 commit ${A}\tsub`];
    expect([...parseEntries(`${rows.join('\0')}\0`)]).toEqual([
      ['a', entry(A)],
      ['l', { mode: '120000', object: B }],
    ]);
  });

  it('reads the chain: first parent, and what each path was before', () => {
    const zero = '0'.repeat(40);
    const output =
      `\u0001${A}\0${B} ${A}\0\n:100644 100644 ${B} ${A} M\0m\0` +
      `:000000 100644 ${zero} ${A} A\0n\0\u0001${B}\0\0`;
    expect(parseChain(output)).toEqual([
      commit(A, B, { path: 'm', before: entry(B) }, { path: 'n', before: null }),
      commit(B, null),
    ]);
    expect(parseChain('nonsense\0')).toBeNull();
  });

  it('reads the bytes of each object, line ends and NUL included', () => {
    const output = Buffer.from(`${A} blob 4\na\n\0b\n${B} blob 0\n\n`);
    expect([...parseBatch(output)]).toEqual([
      [A, Buffer.from('a\n\0b')],
      [B, Buffer.alloc(0)],
    ]);
    expect(() => parseBatch(Buffer.from(`${A} missing\n`))).toThrow();
  });
});

describe('§12.3.1 ReviewedState: the states below the review commit', () => {
  const top = new Map([
    ['src/a', entry(A)],
    ['other', entry(A)],
  ]);
  const isConsidered = (path: string) => path.startsWith('src/');

  it('undoes one commit at a time and skips those with no considered path or no parent', () => {
    const found = candidatesOf(
      top,
      [
        commit('c3', 'c2', { path: 'other', before: null }),
        commit(
          'c2',
          'c1',
          { path: 'src/a', before: entry(B) },
          { path: 'src/b', before: entry(B) },
        ),
        commit('c1', 'c0', { path: 'src/a', before: null }),
        commit('c0', null, { path: 'src/b', before: null }),
      ],
      isConsidered,
    );
    expect(found.map((c) => [c.commit, [...c.state]])).toEqual([
      [
        'c1',
        [
          ['src/a', entry(B)],
          ['src/b', entry(B)],
        ],
      ],
      ['c0', [['src/b', entry(B)]]],
    ]);
  });

  it('tries at most 100 commits', () => {
    const chain = Array.from({ length: 150 }, (_, i) =>
      commit(`c${i}`, `p${i}`, { path: 'src/a', before: entry(B) }),
    );
    expect(candidatesOf(top, chain, isConsidered)).toHaveLength(100);
  });
});

describe('§12.3.1 ReviewedState: the file Hash of a stored object', () => {
  it('is the file Hash of §10 for text, binary bytes and a link', () => {
    const tree = {
      'a.txt': 'a\r\nb\n',
      'b.bin': Buffer.from([0, 13, 10]),
      l: { link: 'a.txt' },
    };
    const host = memoryHost(tree);
    const universe = computeUniverse(host, host.root, { ignore: [], useGitignore: true });
    const now = (path: string) => fileHash(host, host.root, universe, path);
    expect(storedHash(Buffer.from(tree['a.txt']), false, undefined)).toBe(now('a.txt'));
    expect(storedHash(tree['b.bin'], false, undefined)).toBe(now('b.bin'));
    expect(storedHash(Buffer.from('a.txt'), true, undefined)).toBe(now('l'));
  });

  it('considers no configuration file, Lockfile or entry an ignore rule skips now', () => {
    const host = memoryHost({ '.gitignore': 'out/\n', 'out/x': 'x' });
    const universe = computeUniverse(host, host.root, { ignore: [], useGitignore: true });
    const considered = admits(universe);
    expect(['docstamp.yaml', 'docstamp-lock.yaml', 'out/x', 'out/gone'].filter(considered)).toEqual(
      [],
    );
    expect(considered('src/deleted-since')).toBe(true);
  });
});
