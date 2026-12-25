import { expect } from 'vitest';
import { scenario, type Repo } from './harness/index.ts';

const CONFIG = 'version: 2\nroot: ..\nfiles:\n  docs/guide.md:\n    dependencies: [src]\n';

function project(repo: Repo): void {
  repo.write('src/limit.ts', 'export const limit = 1;\n');
  repo.write('docs/guide.md', 'Guide\n');
  repo.write('docs/docstamp.yaml', CONFIG);
}

async function reviewed(repo: Repo): Promise<void> {
  project(repo);
  repo.commit('initial');
  await repo.run(['update', 'guide.md'], { cwd: 'docs', expectExit: 0 });
  repo.commit('review');
}

scenario(
  '§6 a configuration in docs/ depends on a file in src/, and the lock stays in docs/',
  {},
  async (repo) => {
    await reviewed(repo);
    expect(repo.read('docs/docstamp-lock.yaml')).toContain('"docs/guide.md": ');
    expect(await repo.run([], { cwd: 'docs' })).toMatchObject({
      exit: 0,
      stdout: '1 ok, 0 stale, 0 invalid\n',
    });
    repo.write('src/limit.ts', 'export const limit = 2;\n');
    const inside = await repo.run([], { cwd: 'docs' });
    expect(inside.exit).toBe(1);
    expect(inside.stdout).toContain('modified  src/limit.ts');
    expect(inside.stdout).toContain('review: git -C .. diff -M ');
    const outside = await repo.run(['--cwd', 'docs']);
    expect(outside.stdout).toContain('modified  src/limit.ts');
    expect(outside.stdout).toContain('review: git -C docs/.. diff -M ');
    expect(outside.stdout).toContain('docstamp update ../docs/guide.md --cwd docs\n');
    await repo.run(['update', '../docs/guide.md', '--cwd', 'docs'], { expectExit: 0 });
    expect((await repo.run(['--cwd', 'docs'])).exit).toBe(0);
  },
);

scenario('§12.3 the edited carrier is the configuration in docs/', {}, async (repo) => {
  await reviewed(repo);
  repo.write('lib/a.ts', 'a\n');
  repo.write('docs/docstamp.yaml', CONFIG.replace('[src]', '[src, lib]'));
  const stale = await repo.run(['--cwd', 'docs']);
  expect(stale.exit).toBe(1);
  expect(stale.stdout).toContain('edited    docs/docstamp.yaml  (dependency list)');
});

scenario('§13.7 the list and stats commands work below the Root', {}, async (repo) => {
  await reviewed(repo);
  const cwd = 'docs';
  const listed = await repo.run(['list-dependencies', 'guide.md'], { cwd });
  expect(listed.stdout).toContain('src/limit.ts');
  const dependents = await repo.run(['list-dependents', '../src/limit.ts'], { cwd });
  expect(dependents.stdout).toContain('docs/guide.md');
  expect((await repo.run(['stats', 'guide.md'], { cwd })).exit).toBe(0);
  expect((await repo.run(['--undeclared'], { cwd })).exit).toBe(0);
  const suggested = await repo.run(['suggest', 'guide.md'], { cwd });
  expect(suggested.stdout).toContain('suggest docs/guide.md');
});

scenario('§11.1 a broken lock is named by its path from the Root', {}, async (repo) => {
  await reviewed(repo);
  repo.write('docs/docstamp-lock.yaml', '<<<<<<<\n');
  const run = await repo.run(['--cwd', 'docs']);
  expect(run.exit).toBe(2);
  expect(run.stderr).toContain('E_LOCK: docs/docstamp-lock.yaml');
});

scenario('§6 from the Root the configuration in docs/ is not found', {}, async (repo) => {
  project(repo);
  const run = await repo.run([]);
  expect(run.exit).toBe(2);
  expect(run.stderr).toContain('E_CONFIG_MISSING');
});

scenario('§6 a Root with its own configuration refuses a second one', {}, async (repo) => {
  project(repo);
  repo.write('docstamp.yaml', 'version: 2\nfiles: {}\n');
  const run = await repo.run(['--cwd', 'docs']);
  expect(run.exit).toBe(2);
  expect(run.stderr).toContain('E_CONFIG_AMBIGUOUS: "docstamp.yaml, docs/docstamp.yaml"');
});

scenario('§15 E_PATTERN names the "root" key only without it', {}, async (repo) => {
  repo.write('src/limit.ts', 'export const limit = 1;\n');
  repo.write('docs/guide.md', 'Guide\n');
  const without = 'version: 2\nfiles:\n  guide.md:\n    dependencies: [../src/limit.ts, ./x]\n';
  repo.write('docs/docstamp.yaml', without);
  repo.write('docs/notes.md', '---\ndocstamp:\n  dependencies: [../src]\n---\nNotes\n');
  const first = await repo.run(['--cwd', 'docs']);
  expect(first.exit).toBe(2);
  expect(first.stderr).toContain(
    '../src/limit.ts: A pattern cannot contain a "." or ".." segment; patterns are relative ' +
      'to the root. To depend on a file above the directory of the configuration file',
  );
  expect(first.stderr).toContain(
    './x: A pattern cannot contain a "." or ".." segment; patterns are relative to the root.\n',
  );
  expect(first.stderr).toContain(
    'notes.md: ../src: A pattern cannot contain a "." or ".." segment; patterns are relative ' +
      'to the root. To depend on a file above',
  );
  repo.remove('docs/notes.md');
  repo.write('docs/docstamp.yaml', CONFIG.replace('[src]', '[../src]'));
  const second = await repo.run(['--cwd', 'docs']);
  expect(second.stderr).toContain('../src: A pattern cannot contain');
  expect(second.stderr).not.toContain('"root" key');
});
