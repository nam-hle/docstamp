import { expect } from 'vitest';
import { scenario, type Repo } from './harness/index.ts';

const CONFIG =
  'version: 2\ncoverage:\n  - src/elements/*\n  - "!src/elements/internal"\nfiles:\n' +
  '  docs/button.md:\n    dependencies:\n      - src/elements/button/**\n';

async function library(repo: Repo, config = CONFIG): Promise<void> {
  repo.write('docstamp.yaml', config);
  repo.write('src/elements/button/button.tsx', 'export const Button = 1;\n');
  repo.write('src/elements/button/button.settings.ts', 'export const settings = {};\n');
  repo.write('src/elements/slider/slider.tsx', 'export const Slider = 1;\n');
  repo.write('src/elements/internal/helper.ts', 'export const helper = 1;\n');
  repo.write('docs/button.md', '# Button\n');
  repo.commit('init');
  await repo.run(['update', '--all'], { expectExit: 0, snapshot: false });
}

scenario('§13.5 coverage lists each file no declaration depends on', async (repo) => {
  await library(repo);
  const result = await repo.run(['check']);
  expect(result.exit).toBe(1);
  expect(result.stdout).toBe(
    '1 ok, 0 stale, 0 invalid\n' +
      'UNCOVERED  src/elements/slider/slider.tsx\n' +
      '1 uncovered\n' +
      'next: make a declaration depend on each uncovered file, or narrow coverage in the ' +
      'configuration file\n',
  );
  expect(result.stderr).toBe('');
});

scenario('§13.5 coverage passes once a declaration depends on the new files', async (repo) => {
  await library(repo);
  repo.write('docs/slider.md', '# Slider\n');
  repo.write(
    'docstamp.yaml',
    CONFIG + '  docs/slider.md:\n    dependencies:\n      - src/elements/slider\n',
  );
  await repo.run(['update', '--all', '--reviewed'], { expectExit: 0, snapshot: false });
  const result = await repo.run(['check', '--quiet']);
  expect(result.exit).toBe(0);
  expect(result.stdout).toBe('');
});

scenario('§13.5 a selected dependency covers the whole file', async (repo) => {
  await library(repo);
  repo.write('src/elements/slider/slider.json', '{"scripts":{"build":"tsc"}}\n');
  repo.write('docs/slider.md', '# Slider\n');
  repo.write(
    'docstamp.yaml',
    CONFIG +
      '  docs/slider.md:\n    dependencies:\n' +
      '      - path: src/elements/slider/slider.json\n        select: scripts.build\n',
  );
  const json = await repo.run(['check', '--json'], { snapshot: false });
  expect(json.json().uncovered).toEqual(['src/elements/slider/slider.tsx']);
});

scenario('§13.5 coverage is judged on a whole check only', async (repo) => {
  await library(repo);
  const named = await repo.run(['check', 'docs/button.md', '--json']);
  expect(named.exit).toBe(0);
  expect('uncovered' in named.json()).toBe(false);
});

scenario('§13.5 without coverage, or with an empty one, check is as it was', async (repo) => {
  await library(repo, CONFIG.replace(/coverage:\n(  .*\n)+files/u, 'files'));
  const none = await repo.run(['check', '--json']);
  expect(none.exit).toBe(0);
  expect('uncovered' in none.json()).toBe(false);
  repo.write('docstamp.yaml', CONFIG.replace(/coverage:\n(  .*\n)+files/u, 'coverage: []\nfiles'));
  const empty = await repo.run(['check', '--json']);
  expect(empty.exit).toBe(0);
  expect('uncovered' in empty.json()).toBe(false);
});

scenario('§14.5 uncovered is a list of paths in path order', async (repo) => {
  await library(repo);
  repo.write('src/elements/avatar/avatar.tsx', 'export const Avatar = 1;\n');
  const result = await repo.run(['check', '--json']);
  expect(result.exit).toBe(1);
  expect(result.json().uncovered).toEqual([
    'src/elements/avatar/avatar.tsx',
    'src/elements/slider/slider.tsx',
  ]);
});

scenario('§14.3 --quiet does not hide an uncovered file', async (repo) => {
  await library(repo);
  const result = await repo.run(['check', '--quiet']);
  expect(result.exit).toBe(1);
  expect(result.stdout.startsWith('UNCOVERED  src/elements/slider/slider.tsx\n')).toBe(true);
});

scenario('§16 a stale file and an uncovered one exit 1, an invalid one 2', async (repo) => {
  await library(repo);
  repo.write('src/elements/button/button.tsx', 'export const Button = 2;\n');
  const stale = await repo.run(['check']);
  expect(stale.exit).toBe(1);
  repo.write(
    'docstamp.yaml',
    CONFIG + '  docs/bad.md:\n    dependencies:\n      - missing/file.ts\n',
  );
  repo.write('docs/bad.md', '# Bad\n');
  const invalid = await repo.run(['check']);
  expect(invalid.exit).toBe(2);
});

scenario('§9.3 a coverage pattern that is not valid is E_PATTERN', async (repo) => {
  repo.write('docstamp.yaml', 'version: 2\ncoverage:\n  - /abs\nfiles: {}\n');
  const result = await repo.run(['check']);
  expect(result.exit).toBe(2);
  expect(result.stderr).toContain('E_PATTERN');
});

const COMPONENTS =
  'version: 2\ncoverage:\n  - files: src/components/*/*.module.ts\n    by: docs/components/*.md\n' +
  'files:\n  docs/components/button.md:\n    dependencies: [src/components/button/**]\n' +
  '  docs/placement-rules.md:\n    dependencies: [src/components/**]\n';

async function components(repo: Repo, config = COMPONENTS): Promise<void> {
  repo.write('docstamp.yaml', config);
  repo.write('src/components/button/button.module.ts', 'export const b = 1;\n');
  repo.write('src/components/slider/slider.module.ts', 'export const s = 1;\n');
  repo.write('docs/components/button.md', '# Button\n');
  repo.write('docs/placement-rules.md', '# Placement\n');
  repo.commit('init');
  await repo.run(['update', '--all'], { expectExit: 0, snapshot: false });
}

scenario(
  '§13.5 by: an overview doc does not cover a file with no page of its own',
  async (repo) => {
    await components(repo);
    const result = await repo.run(['check']);
    expect(result.exit).toBe(1);
    expect(result.stdout).toContain(
      'UNCOVERED  src/components/slider/slider.module.ts\n1 uncovered\n',
    );
    const json = await repo.run(['check', '--json'], { snapshot: false });
    expect(json.json().uncovered).toEqual(['src/components/slider/slider.module.ts']);
  },
);

scenario('§13.5 by: a page selected by by covers the file', async (repo) => {
  await components(repo);
  repo.write('docs/components/slider.md', '# Slider\n');
  repo.write(
    'docstamp.yaml',
    COMPONENTS + '  docs/components/slider.md:\n    dependencies: [src/components/slider/**]\n',
  );
  await repo.run(['update', '--all', '--reviewed'], { expectExit: 0, snapshot: false });
  const result = await repo.run(['check', '--quiet']);
  expect(result.exit).toBe(0);
});

scenario(
  '§13.5 by: a Part Key counts by its path, a rule-made Declaration like any other',
  async (repo) => {
    repo.write('docs/components/slider.json', '{"a":1}\n');
    repo.write('docs/components/button.json', '{"a":1}\n');
    await components(
      repo,
      'version: 2\ncoverage:\n  - files: src/components/*/*.module.ts\n    by: docs/components/*\n' +
        'rules:\n  "docs/components/{name}.json":\n' +
        '    dependencies: ["src/components/{name}/**"]\nfiles:\n' +
        '  "docs/components/button.json:a": { dependencies: [src/components/button/**] }\n',
    );
    const json = await repo.run(['check', '--json'], { snapshot: false });
    expect(json.json().uncovered).toEqual([]);
  },
);

scenario('§13.5 by: strings and entries mix, each entry judged alone', async (repo) => {
  await components(
    repo,
    COMPONENTS.replace('coverage:\n', 'coverage:\n  - src/components/button/*.ts\n'),
  );
  const json = await repo.run(['check', '--json'], { snapshot: false });
  expect(json.json().uncovered).toEqual(['src/components/slider/slider.module.ts']);
});
