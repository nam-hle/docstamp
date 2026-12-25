import { expect } from 'vitest';
import { config, scenario, type Repo } from './harness/index.ts';

const fixture = 'docs-site';
const GUIDE = { 'docs/guide.md': ['src/**'] };
const UNKNOWN =
  '  changes   unknown: no dependency differs from the review commit ' +
  '(rebase, squash or cherry-pick? preset or ignore rule edited?)\n';

interface History {
  readonly base: string;
  readonly review: string;
}

// The shape a rebase leaves in a straight line: the review is recorded on `base`, an upstream edit
// is committed, and only then the commit that records the review.
async function replayedReview(
  repo: Repo,
  upstream: () => void,
  files: Record<string, string[]> = GUIDE,
): Promise<History> {
  repo.write('docstamp.yaml', config(files));
  repo.remove('README.md');
  repo.remove('CLAUDE.md');
  repo.write('src/limit.ts', 'export const limit = 10;\n');
  const base = repo.commit('base');
  await repo.run(['update', '--all'], { expectExit: 0, snapshot: false });
  const lock = repo.read('docstamp-lock.yaml');
  repo.remove('docstamp-lock.yaml');
  upstream();
  repo.commit('upstream');
  repo.write('docstamp-lock.yaml', lock);
  return { base, review: repo.commit('review') };
}

const raiseLimit = (repo: Repo) => () => repo.write('src/limit.ts', 'export const limit = 20;\n');

scenario(
  '§12.3.1 ReviewedState finds the reviewed state below a replayed review commit',
  { fixture },
  async (repo) => {
    const { base } = await replayedReview(repo, raiseLimit(repo));
    const text = await repo.run([]);
    expect(text.stdout).toContain(
      'STALE    docs/guide.md  (content-changed)\n' +
        '  modified  src/limit.ts\n' +
        `  review: git diff -M ${base} -- src/limit.ts\n`,
    );
    const [file] = (await repo.run(['--json'])).json().files;
    expect(file.changes).toEqual([{ status: 'modified', path: 'src/limit.ts', via: ['src/**'] }]);
    expect('changesUnknown' in file).toBe(false);
    const update = await repo.run(['update', 'docs/guide.md']);
    expect(update.stdout).toContain(
      'changed since last review: docs/guide.md\n  modified  src/limit.ts\n',
    );
  },
);

scenario(
  '§12.3.1 the reviewed state holds added, deleted, renamed, CRLF, binary and linked files',
  { fixture },
  async (repo) => {
    repo.write('src/crlf.txt', 'a\r\nb\r\n');
    repo.write('src/binary.bin', new Uint8Array([0, 13, 10, 1]));
    repo.write('src/gone.ts', 'gone\n');
    repo.write('src/old-name.ts', 'same\n');
    repo.symlink('src/link', 'limit.ts');
    const { base } = await replayedReview(repo, () => {
      repo.remove('src/gone.ts');
      repo.rename('src/old-name.ts', 'src/new-name.ts');
      repo.write('src/added.ts', 'added\n');
    });
    const text = await repo.run([]);
    expect(text.stdout).toContain(
      '  added     src/added.ts\n' +
        '  deleted   src/gone.ts\n' +
        '  renamed   src/old-name.ts -> src/new-name.ts\n' +
        `  review: git diff -M ${base} -- `,
    );
  },
);

scenario(
  '§12.3.1 the newest of the commits with the reviewed state is the base',
  { fixture },
  async (repo) => {
    repo.write('docstamp.yaml', config(GUIDE));
    repo.write('src/limit.ts', '1\n');
    repo.commit('first');
    repo.write('other.txt', 'x\n');
    const newest = repo.commit('unrelated');
    await repo.run(['update', 'docs/guide.md'], { expectExit: 0, snapshot: false });
    const lock = repo.read('docstamp-lock.yaml');
    repo.remove('docstamp-lock.yaml');
    repo.write('src/limit.ts', '2\n');
    repo.commit('upstream');
    repo.write('src/limit.ts', '3\n');
    repo.commit('more upstream');
    repo.write('docstamp-lock.yaml', lock);
    repo.commit('review');
    const text = await repo.run([], { snapshot: false });
    expect(text.stdout).toContain(`  review: git diff -M ${newest} -- src/limit.ts\n`);
  },
);

scenario(
  '§12.3.1 the hash line of an inline dependency is not part of the reviewed state',
  { fixture: 'inline-docs' },
  async (repo) => {
    const block = (patterns: string) => `---\ndocstamp:\n  dependencies: [${patterns}]\n---\n`;
    repo.write('notes/a.md', `${block('notes/b.md')}# A\n`);
    repo.write('notes/b.md', `${block('notes/c.txt')}# B\n`);
    repo.write('notes/c.txt', 'c\n');
    repo.commit('base');
    await repo.run(['update', 'notes/b.md'], { expectExit: 0, snapshot: false });
    await repo.run(['update', 'notes/a.md'], { expectExit: 0, snapshot: false });
    const reviewed = repo.read('notes/a.md');
    repo.write('notes/a.md', `${block('notes/b.md')}# A\n`);
    const base = repo.commit('b is reviewed');
    repo.append('notes/b.md', 'upstream\n');
    repo.commit('upstream');
    repo.write('notes/a.md', reviewed);
    repo.commit('review');
    const text = await repo.run(['notes/a.md']);
    expect(text.stdout).toContain(
      `  modified  notes/b.md\n  review: git diff -M ${base} -- notes/b.md\n`,
    );
  },
);

scenario(
  '§12.3 step 5 a reviewed state the history does not hold is reported as unknown',
  { fixture },
  async (repo) => {
    repo.write('docstamp.yaml', config(GUIDE));
    repo.write('src/limit.ts', '1\n');
    repo.commit('base');
    // reviewed with an edit that is only committed squashed with an upstream one
    repo.write('src/limit.ts', '2\n');
    await repo.run(['update', 'docs/guide.md'], { expectExit: 0, snapshot: false });
    repo.write('src/limit.ts', '3\n');
    repo.commit('squashed');
    const text = await repo.run([]);
    expect(text.stdout).toContain(`  depends   src/**\n${UNKNOWN}`);
    expect(text.stdout).not.toContain('review: git');
    const [file] = (await repo.run(['--json'])).json().files;
    expect(file.changes).toBeNull();
    expect(file.changesUnknown).toBe('no-difference');
    const update = await repo.run(['update', 'docs/guide.md', '--dry-run']);
    expect(update.stdout).toContain(`changed since last review: docs/guide.md\n${UNKNOWN}`);
  },
);

scenario(
  '§12.3 step 5 a Selected Dependency is not searched and the report says why',
  { fixture },
  async (repo) => {
    repo.write('data.json', '{"a":1,"b":1}\n');
    await replayedReview(repo, () => repo.write('data.json', '{"a":2,"b":1}\n'), {
      'docs/guide.md': ['src/**', 'data.json:a'],
    });
    const [file] = (await repo.run(['--json'])).json().files;
    expect(file.changes).toBeNull();
    expect(file.changesUnknown).toBe('no-difference');
  },
);

scenario(
  '§12.3 step 5 no review commit, no reason: a Write that is not committed',
  { fixture },
  async (repo) => {
    repo.write('docstamp.yaml', config(GUIDE));
    repo.write('src/limit.ts', '1\n');
    repo.commit('base');
    await repo.run(['update', 'docs/guide.md'], { expectExit: 0, snapshot: false });
    repo.write('src/limit.ts', '2\n');
    const [file] = (await repo.run(['--json'], { snapshot: false })).json().files;
    expect(file.changes).toBeNull();
    expect('changesUnknown' in file).toBe(false);
  },
);
