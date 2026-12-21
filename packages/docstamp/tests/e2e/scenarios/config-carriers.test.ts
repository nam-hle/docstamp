import { expect } from 'vitest';
import { scenario } from '../harness/index.ts';

const options = { fixture: 'ts-config', linkLib: true };

scenario('§9.5 a docstamp.config.ts carrier drives the whole workflow', options, async (repo) => {
  const first = await repo.run([], { show: ['docstamp.config.ts'] });
  expect(first.exit).toBe(1);
  expect(first.stdout).toContain('STALE    CLAUDE.md  (unrecorded)');
  expect(first.stderr).toBe('');

  expect((await repo.run(['update', 'CLAUDE.md'])).stdout).toBe('written  CLAUDE.md\n');
  expect(await repo.run([])).toMatchObject({ exit: 0, stdout: '1 ok, 0 stale, 0 invalid\n' });
  repo.append('src/a.ts', 'export const b = 2;\n');
  expect((await repo.run([], { cwd: 'src' })).exit).toBe(1);
  await repo.snapFile('docstamp-lock.yaml');
});

scenario('§9.1 every Carrier yields the same lock bytes', options, async (repo) => {
  const locks = new Map<string, string>();
  const names = [
    'docstamp.config.ts',
    'docstamp.config.mts',
    'docstamp.config.js',
    'docstamp.config.mjs',
  ];
  for (const name of names) {
    for (const other of names) repo.remove(other);
    repo.remove('docstamp.yaml');
    repo.write(
      name,
      name === 'docstamp.config.ts' ? repo.fixtureText(name) : repo.fixtureText(`variants/${name}`),
    );
    const update = await repo.run(['update', '--all'], { label: name });
    expect(update.exit, name).toBe(0);
    locks.set(name, repo.read('docstamp-lock.yaml'));
    repo.remove('docstamp-lock.yaml');
  }
  repo.write('docstamp.yaml', 'version: 2\nfiles:\n  CLAUDE.md:\n    dependencies: [src/**]\n');
  for (const name of names) repo.remove(name);
  await repo.run(['update', '--all'], { label: 'docstamp.yaml', expectExit: 0 });
  locks.set('docstamp.yaml', repo.read('docstamp-lock.yaml'));
  expect(new Set(locks.values()).size).toBe(1);
});

scenario('§9.3 two Carriers at one Root are ambiguous', options, async (repo) => {
  repo.write('docstamp.config.mjs', repo.fixtureText('variants/docstamp.config.mjs'));
  const result = await repo.run(['--json']);
  expect(result.exit).toBe(2);
  expect(result.json().diagnostics[0]).toMatchObject({
    code: 'E_CONFIG_AMBIGUOUS',
    subject: 'docstamp.config.ts, docstamp.config.mjs',
  });
});

scenario(
  '§9.5 a script that cannot produce a plain value is E_CONFIG',
  { fixture: 'ts-config' },
  async (repo) => {
    const cases: [string, string][] = [
      ['throws', "throw new Error('boom');\nexport default {};\n"],
      ['syntax error', 'export default {\n'],
      ['top-level await', 'await Promise.resolve();\nexport default { version: 2, files: {} };\n'],
      ['imports a missing module', "import 'nonexistent-module-xyz';\nexport default {};\n"],
      ['exports a function', 'export default () => ({ version: 2 });\n'],
      ['exports undefined', 'export const nothing = undefined;\n'],
      ['class instance', 'class C {}\nexport default new C();\n'],
      [
        'cyclic value',
        'const o: Record<string, unknown> = { version: 2 };\no.files = o;\nexport default o;\n',
      ],
      ['accessor', 'export default { get version() { return 2; }, files: {} };\n'],
      ['proxy', 'export default new Proxy({ version: 2, files: {} }, {});\n'],
      ['not finite', 'export default { version: 2, files: {}, ignore: [Infinity] };\n'],
      [
        'undefined member',
        "export default { version: 2, files: { 'CLAUDE.md': { dependencies: undefined } } };\n",
      ],
      ['enum is not erasable TypeScript', 'enum E { A }\nexport default { version: E.A };\n'],
    ];
    repo.remove('docstamp.config.ts');
    for (const [label, source] of cases) {
      repo.write('docstamp.config.ts', source);
      const result = await repo.run([], { label, show: ['docstamp.config.ts'] });
      expect(result.exit, label).toBe(2);
      expect(result.stderr, label).toContain('error: E_CONFIG');
      expect(result.stderr, label).not.toContain(repo.root);
      expect(result.stderr, label).not.toContain('node:internal');
    }
  },
);

scenario(
  '§9.5 step 1: a script that cannot load names the file and the cause',
  { fixture: 'ts-config' },
  async (repo) => {
    const cases: [string, string, string][] = [
      [
        'unresolved import',
        "import 'nonexistent-module-xyz';\nexport default {};\n",
        'it imports "nonexistent-module-xyz", which cannot be resolved',
      ],
      [
        'throws',
        "throw new TypeError('boom');\nexport default {};\n",
        'evaluation threw TypeError',
      ],
      ['syntax error', 'export default {\n', 'evaluation threw SyntaxError'],
      ['throws a value', "throw 'boom';\nexport default {};\n", 'evaluation threw a value'],
    ];
    for (const [label, source, cause] of cases) {
      repo.write('docstamp.config.ts', source);
      const result = await repo.run(['--json'], {
        label,
        show: ['docstamp.config.ts'],
        snapshot: label !== 'throws a value',
      });
      expect(result.exit, label).toBe(2);
      expect(result.json().diagnostics[0], label).toMatchObject({
        code: 'E_CONFIG',
        file: 'docstamp.config.ts',
        message: `The script cannot be loaded: ${cause}.`,
      });
    }
  },
);

scenario(
  '§9.5 an ES module with only named exports is E_CONFIG, CommonJS module.exports works',
  options,
  async (repo) => {
    repo.remove('docstamp.config.ts');
    repo.write(
      'docstamp.config.mjs',
      "export const version = 2;\nexport const files = { 'CLAUDE.md': { dependencies: ['src/**'] } };\n",
    );
    const named = await repo.run([], {
      label: 'named exports only',
      show: ['docstamp.config.mjs'],
    });
    expect(named.exit).toBe(2);
    expect(named.stderr).toContain('error: E_CONFIG');
    expect(named.stderr).toContain('export default');
    expect(named.stderr).toContain('module.exports');

    repo.remove('docstamp.config.mjs');
    repo.remove('package.json');
    repo.write(
      'docstamp.config.js',
      "module.exports = { version: 2, files: { 'CLAUDE.md': { dependencies: ['src/**'] } } };\n",
    );
    const commonJs = await repo.run([], {
      label: 'CommonJS module.exports',
      show: ['docstamp.config.js'],
    });
    expect(commonJs).toMatchObject({ exit: 1, stderr: '' });
  },
);

scenario(
  '§9.3 a symlinked configuration file is not a file',
  { fixture: 'no-git', git: false },
  async (repo) => {
    repo.rename('docstamp.yaml', 'real.yaml');
    repo.symlink('docstamp.yaml', 'real.yaml');
    const result = await repo.run([]);
    expect(result.exit).toBe(2);
    expect(result.stderr).toContain('error: E_CONFIG_MISSING');
    const json = await repo.run(['list-dependencies', '--json']);
    expect(json.json().diagnostics[0].code).toBe('E_CONFIG_MISSING');
  },
);

const SCRIPT = (list: string): string =>
  `import { defineConfig } from 'docstamp';\n\nexport default defineConfig({\n  version: 2,\n  files: { 'CLAUDE.md': { dependencies: [${list}] } },\n});\n`;

scenario(
  '§12.3 a script Carrier edited since the review is named, its list is not read',
  options,
  async (repo) => {
    repo.write('docstamp.config.ts', SCRIPT("'src/a.ts'"));
    repo.write('src/b.ts', 'export const b = 1;\n');
    repo.commit('add b');
    await repo.run(['update', 'CLAUDE.md']);
    repo.commit('stamp');
    repo.write('docstamp.config.ts', SCRIPT("'src/a.ts', 'src/b.ts'"));
    repo.commit('list b');
    const result = await repo.run([], { show: ['docstamp.config.ts'] });
    expect(result.exit).toBe(1);
    expect(result.stdout).toContain(
      '  edited    docstamp.config.ts  (configuration, may concern other files)\n',
    );
    expect(result.stdout).toContain('  review: git diff -M ');
    expect(result.stdout).not.toContain('(dependency list)');
    expect(result.stdout).not.toContain('(selection)');
    const json = (await repo.run(['--json'])).json() as { files: Record<string, unknown>[] };
    expect(json.files[0]).toMatchObject({ configurationEdited: true });
    expect(json.files[0]).not.toHaveProperty('dependenciesEdited');
  },
);

scenario(
  '§12.3 a script Carrier unchanged since the review is not named',
  options,
  async (repo) => {
    await repo.run(['update', 'CLAUDE.md']);
    repo.commit('stamp');
    repo.append('src/a.ts', 'export const b = 2;\n');
    const result = await repo.run([]);
    expect(result.stdout).toContain('  modified  src/a.ts\n');
    expect(result.stdout).not.toContain('(configuration)');
  },
);

scenario(
  '§12.3 a YAML Carrier names the list, never a script, and a script is a Carrier of its own',
  options,
  async (repo) => {
    repo.remove('docstamp.config.ts');
    const yaml = (list: string): string =>
      `version: 2\nfiles:\n  CLAUDE.md:\n    dependencies: [${list}]\n`;
    repo.write('docstamp.yaml', yaml("'src/a.ts'"));
    repo.write('src/b.ts', 'export const b = 1;\n');
    repo.commit('yaml');
    await repo.run(['update', 'CLAUDE.md']);
    repo.commit('stamp');
    repo.write('docstamp.yaml', yaml("'src/a.ts', 'src/b.ts'"));
    repo.commit('list b');
    const result = await repo.run([]);
    expect(result.stdout).toContain('(dependency list)');
    expect(result.stdout).not.toContain('(configuration');
    repo.write('docstamp.config.ts', SCRIPT("'src/a.ts'"));
    await repo.run([], { expectExit: 2, label: 'two Carriers' });
  },
);

scenario('§12.3 an inline doc never gets the configuration line', options, async (repo) => {
  repo.write(
    'docstamp.config.ts',
    "import { defineConfig } from 'docstamp';\n\nexport default defineConfig({ version: 2, files: {} });\n",
  );
  repo.write('docs/G.md', '---\ndocstamp:\n  dependencies:\n    - src/a.ts\n---\n\n# G\n');
  repo.commit('inline');
  await repo.run(['update', 'docs/G.md']);
  repo.commit('stamp');
  repo.write(
    'docstamp.config.ts',
    "import { defineConfig } from 'docstamp';\n\nexport default defineConfig({ version: 2, files: {}, ignore: ['x'] });\n",
  );
  repo.append('src/a.ts', 'export const c = 3;\n');
  const result = await repo.run([]);
  expect(result.stdout).toContain('  modified  src/a.ts\n');
  expect(result.stdout).not.toContain('(configuration');
});

scenario(
  '§9.7.5 a script Carrier declares a rule through the same object',
  options,
  async (repo) => {
    repo.write('docs/en/guide.md', 'Guide\n');
    repo.write('docs/de/guide.md', 'Anleitung\n');
    repo.write(
      'docstamp.config.ts',
      "import { defineConfig } from 'docstamp';\n\nexport default defineConfig({\n  version: 2,\n" +
        '  rules: {\n    "docs/de/{path}.md": {\n      dependencies: ["docs/en/{path}.md"],\n' +
        '      note: "The English page changed; update this translation.",\n    },\n  },\n' +
        "  files: { 'CLAUDE.md': { dependencies: ['src/**'] } },\n});\n",
    );
    await repo.run(['update', '--all'], { expectExit: 0 });
    const script = repo.read('docstamp-lock.yaml');
    repo.append('docs/en/guide.md', 'More\n');
    const stale = await repo.run([]);
    expect(stale.exit).toBe(1);
    expect(stale.stdout).toContain(
      'STALE    docs/de/guide.md  (content-changed)\n  rule      docs/de/{path}.md\n' +
        '  note      The English page changed; update this translation.\n',
    );
    repo.write(
      'docstamp.yaml',
      'version: 2\nrules:\n  "docs/de/{path}.md":\n    dependencies: ["docs/en/{path}.md"]\n' +
        'files:\n  CLAUDE.md:\n    dependencies: [src/**]\n',
    );
    repo.remove('docstamp.config.ts');
    repo.write('docs/en/guide.md', 'Guide\n');
    await repo.run(['update', '--all'], { expectExit: 0 });
    expect(repo.read('docstamp-lock.yaml')).toBe(script);
  },
);
