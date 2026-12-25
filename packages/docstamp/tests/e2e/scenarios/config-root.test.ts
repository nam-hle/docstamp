import { expect } from 'vitest';
import { scenario } from '../harness/index.js';

const SCRIPT = [
  "export default { version: 2, root: '..', files: {",
  "  'docs/guide.md': { dependencies: ['src'] },",
  '} };',
  '',
].join('\n');

scenario(
  '§6 a script Carrier with "root", in a Root below the top of the git work tree',
  {},
  async (repo) => {
    repo.write('pkg/src/limit.ts', 'export const limit = 1;\n');
    repo.write('pkg/docs/guide.md', 'Guide\n');
    repo.write('pkg/docs/docstamp.config.mjs', SCRIPT);
    repo.commit('initial');
    await repo.run(['update', 'guide.md'], { cwd: 'pkg/docs', expectExit: 0 });
    repo.commit('review');
    repo.write('pkg/src/limit.ts', 'export const limit = 2;\n');
    repo.write('pkg/docs/docstamp.config.mjs', `// edited\n${SCRIPT}`);
    const stale = await repo.run(['--cwd', 'pkg/docs'], { expectExit: 1 });
    expect(stale.stdout).toContain('modified  src/limit.ts');
    expect(stale.stdout).toContain('edited    docs/docstamp.config.mjs  (configuration');
    expect(stale.stdout).toContain('review: git -C pkg/docs/.. diff -M ');
  },
);

scenario(
  '§12.3.1 with "root", a rebase onto an edit of a dependency still names it from docs/',
  {},
  async (repo) => {
    // docs/ is a dependency too: the reviewed state is found only if the lock there is left out
    repo.write(
      'docs/docstamp.yaml',
      'version: 2\nroot: ..\nfiles:\n  docs/guide.md:\n    dependencies: [src, docs]\n',
    );
    repo.write('docs/guide.md', 'Guide\n');
    repo.write('docs/notes.md', 'Notes\n');
    repo.write('src/limit.ts', 'export const limit = 1;\n');
    const base = repo.commit('initial');
    repo.git('checkout', '-q', '-b', 'feature');
    await repo.run(['update', 'guide.md'], { cwd: 'docs', expectExit: 0 });
    repo.commit('review');
    repo.git('checkout', '-q', 'main');
    repo.write('src/limit.ts', 'export const limit = 2;\n');
    repo.commit('main raises the limit');
    repo.git('checkout', '-q', 'feature');
    repo.git('rebase', '-q', 'main');
    const rebased = await repo.run([], { cwd: 'docs', expectExit: 1 });
    expect(rebased.stdout).toContain(
      '  modified  src/limit.ts\n' + `  review: git -C .. diff -M ${base.trim()} -- src/limit.ts\n`,
    );
  },
);
