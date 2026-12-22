import { expect } from 'vitest';
import { scenario } from '../harness/index.ts';

const options = { fixture: 'plugins', linkLib: true };

scenario(
  '§8.7 a plugin loaded by a script Carrier selects part of a file',
  options,
  async (repo) => {
    repo.commit('initial');
    const first = await repo.run([], { show: ['docstamp.config.ts'] });
    expect(first.exit).toBe(1);
    expect(first.stdout).toContain('STALE    CLAUDE.md  (unrecorded)');
    expect(first.stdout).toContain('depends   "docs/guide.md#\\"Install\\""');
    expect(await repo.run(['update', 'CLAUDE.md'])).toMatchObject({
      exit: 0,
      stdout: 'written  CLAUDE.md\n',
    });
    repo.commit('review');

    repo.write(
      'docs/guide.md',
      '# Guide\n\n## Install\n\nRun the installer.\n\n## Usage\n\nNew.\n',
    );
    expect((await repo.run([])).exit).toBe(0);

    repo.write(
      'docs/guide.md',
      '# Guide\n\n## Install\n\nRun it twice.\n\n## Usage\n\nRun the tool.\n',
    );
    const stale = await repo.run([]);
    expect(stale.exit).toBe(1);
    expect(stale.stdout).toContain(
      '  fragment  "docs/guide.md#\\"Install\\""  (changed)  section "Install" (level 2) (lines 3-6)\n',
    );
    const json = (await repo.run(['--json'])).json();
    expect(json.files[0].fragments).toEqual([
      {
        path: 'docs/guide.md',
        select: 'Install',
        status: 'changed',
        parts: [{ focus: 'section "Install" (level 2)', lines: { start: 3, end: 6 } }],
      },
    ]);
  },
);

const badPluginConfig =
  "import { defineConfig } from 'docstamp';\n" +
  "import headings from './tools/headings.ts';\n\n" +
  'export default defineConfig({ version: 2, bogus: 1, plugins: [{ ...headings, apiVersion: 2 }], ' +
  "files: { 'CLAUDE.md': { dependencies: ['src/**'] } } } as never);\n";

scenario('§9.3 step 5 a bad plugin of a script Carrier is reported', options, async (repo) => {
  repo.write('docstamp.config.ts', badPluginConfig);
  const result = await repo.run([], { show: ['docstamp.config.ts'] });
  expect(result.exit).toBe(2);
  expect(result.stderr).toContain('E_PLUGIN');
  expect(result.stderr).toContain('apiVersion');
  expect(result.stderr).toContain('E_UNKNOWN_KEY');
});

scenario(
  '§8.7 a script plugin reports a warning and an error of its own',
  options,
  async (repo) => {
    repo.write('docs/guide.md', '# Guide\n\n## Install\n\n## Usage\n\nRun the tool.\n');
    const warned = await repo.run([]);
    expect(warned.exit).toBe(1);
    expect(warned.stderr).toContain(
      'warning: W_SELECT: CLAUDE.md: "docs/guide.md#\\"Install\\"": The section "Install" is empty; write it. [empty-section]',
    );
    const json = (await repo.run(['--json'])).json();
    expect(json.files[0].diagnostics[0]).toMatchObject({
      code: 'W_SELECT',
      pluginCode: 'empty-section',
    });
    await repo.run(['update', 'CLAUDE.md'], { expectExit: 0 });
    const recorded = await repo.run([]);
    expect(recorded.exit).toBe(0);
    expect(recorded.stderr).toContain('W_SELECT');

    repo.write(
      'docs/guide.md',
      '# Guide\n\n## Install\n\nOne.\n\n## Usage\n\n### Install\n\nTwo.\n',
    );
    const refused = await repo.run([]);
    expect(refused.exit).toBe(2);
    expect(refused.stderr).toContain(
      'error: E_SELECT: CLAUDE.md: "docs/guide.md#\\"Install\\"": "Install" is a heading at lines 3, 9; rename one. [duplicate-heading]',
    );
  },
);

const validatingConfig =
  "import { defineConfig } from 'docstamp';\n" +
  "import headings from './tools/headings.ts';\n\n" +
  'const validating = { ...headings, validateSelect: (select: unknown) => ({\n' +
  "  diagnostics: typeof select === 'string' && select !== '' ? [] : [\n" +
  "    { severity: 'error', message: 'The selector must be a heading title.' }],\n" +
  '}) };\n' +
  'export default defineConfig({ version: 2, plugins: [validating as never], files: {\n' +
  "  'CLAUDE.md': { dependencies: [{ path: 'docs/guide.md', select: 3 }] } } });\n";

scenario(
  '§8.7 ValidateSelect reports a malformed selector before any file is read',
  options,
  async (repo) => {
    repo.write('docstamp.config.ts', validatingConfig);
    const result = await repo.run([], { show: ['docstamp.config.ts'], expectExit: 2 });
    expect(result.stderr).toContain(
      'error: E_SELECT: CLAUDE.md: docs/guide.md#3: The selector must be a heading title.',
    );
    const listed = await repo.run(['list-dependencies'], { expectExit: 2 });
    expect(listed.stderr).toContain('E_SELECT');
  },
);

scenario(
  '§12.2 step 5 ValidateSelect skips a Declaration that already raised',
  options,
  async (repo) => {
    repo.write(
      'docstamp.config.ts',
      validatingConfig.replace('dependencies: [', "dependencies: ['src/[', "),
    );
    const result = await repo.run([], { expectExit: 2 });
    expect(result.stderr).toContain('E_PATTERN');
    expect(result.stderr).not.toContain('E_SELECT');
  },
);

const parsing =
  'parseSelect: (raw: string) => raw.startsWith("## ")\n' +
  '  ? { select: raw.slice(3) }\n' +
  '  : { diagnostics: [{ severity: "error", message: "Write the title as ## Title.", code: "no-marker" }] }';

const shorthandConfig = (dependency: string, extra = '') =>
  "import { defineConfig } from 'docstamp';\n" +
  "import headings from './tools/headings.ts';\n\n" +
  `const declared = { ...headings, ${parsing}${extra} };\n` +
  'export default defineConfig({ version: 2, plugins: [declared], files: {\n' +
  `  'CLAUDE.md': { dependencies: [${dependency}] } } });\n`;

scenario(
  '§8.7 a shorthand parsed by the plugin has the hash of the written form',
  options,
  async (repo) => {
    repo.write(
      'docstamp.config.ts',
      shorthandConfig("{ path: 'docs/guide.md', select: 'Install' }"),
    );
    await repo.run(['update', 'CLAUDE.md'], { expectExit: 0 });
    const written = repo.read('docstamp-lock.yaml');
    repo.write('docstamp.config.ts', shorthandConfig("'docs/guide.md:## Install'"));
    expect(await repo.run([], { show: ['docstamp.config.ts'] })).toMatchObject({ exit: 0 });
    expect(repo.read('docstamp-lock.yaml')).toBe(written);
    repo.write(
      'docs/guide.md',
      '# Guide\n\n## Install\n\nRun it twice.\n\n## Usage\n\nRun the tool.\n',
    );
    expect((await repo.run([])).exit).toBe(1);
  },
);

scenario(
  '§8.7 FormatSelector shows a Map dependency as its Shorthand in text, never in JSON',
  options,
  async (repo) => {
    const formatting =
      ', formatSelect: (select: unknown) => typeof select === "string" ? `## ${select}` : undefined';
    repo.write(
      'docstamp.config.ts',
      shorthandConfig("{ path: 'docs/guide.md', select: 'Install' }", formatting),
    );
    await repo.run(['update', 'CLAUDE.md'], { expectExit: 0 });
    repo.write(
      'docs/guide.md',
      '# Guide\n\n## Install\n\nRun it twice.\n\n## Usage\n\nRun the tool.\n',
    );
    const text = await repo.run([], { expectExit: 1 });
    expect(text.stdout).toContain('depends   "docs/guide.md:## Install"');
    expect(text.stdout).not.toContain('#{');
    const json = await repo.run(['--json'], { expectExit: 1 });
    expect(json.stdout).not.toContain('"written"');
    expect(json.stdout).not.toContain('## Install');
  },
);

scenario(
  '§8.7 FormatSelector keeps the canonical form when the Shorthand reads back as another select',
  options,
  async (repo) => {
    const formatting = ', formatSelect: () => "## Other"';
    repo.write(
      'docstamp.config.ts',
      shorthandConfig("{ path: 'docs/guide.md', select: 'Install' }", formatting),
    );
    await repo.run(['update', 'CLAUDE.md'], { expectExit: 0 });
    repo.write(
      'docs/guide.md',
      '# Guide\n\n## Install\n\nRun it twice.\n\n## Usage\n\nRun the tool.\n',
    );
    const text = await repo.run([], { expectExit: 1 });
    expect(text.stdout).not.toContain('Other');
    expect(text.stdout).toContain('docs/guide.md#');
  },
);

scenario('§8.7 ResolveSelector reports what parseSelect refuses', options, async (repo) => {
  repo.write('docstamp.config.ts', shorthandConfig("'docs/guide.md:Install'"));
  const result = await repo.run([], { expectExit: 2 });
  expect(result.stderr).toContain('E_SELECT');
  expect(result.stderr).toContain('Write the title as ## Title.');
  expect(result.stderr).toContain('no-marker');
});

scenario('§8.7 meta.schema refuses a select before extract', options, async (repo) => {
  const schema = ", meta: { schema: { type: 'string', maxLength: 3 } }";
  repo.write('docstamp.config.ts', shorthandConfig("'docs/guide.md:## Install'", schema));
  const result = await repo.run([], { expectExit: 2 });
  expect(result.stderr).toContain('E_SELECT');
  expect(result.stderr).toContain('expects the selector of "docs/guide.md" to be at most 3');
});

scenario('§9.5 a meta.schema that is not valid is E_PLUGIN', options, async (repo) => {
  const schema = ", meta: { schema: { pattern: 'a' } }";
  repo.write('docstamp.config.ts', shorthandConfig("'docs/guide.md:## Install'", schema));
  const result = await repo.run([], { expectExit: 2 });
  expect(result.stderr).toContain('E_PLUGIN');
  expect(result.stderr).toContain('"pattern"');
});
