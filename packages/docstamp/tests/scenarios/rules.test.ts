import { expect } from 'vitest';
import { scenario, type Repo } from './harness/index.ts';

const NOTE = 'The English page changed; update this translation to match.';

const RULE =
  'version: 2\nfiles: {}\nrules:\n  "docs/de/{path}.md":\n' +
  '    dependencies:\n      - "docs/en/{path}.md"\n' +
  `    note: ${NOTE}\n`;

function site(repo: Repo): void {
  repo.write('docs/en/guide/install.md', 'Install\n');
  repo.write('docs/en/guide/upgrade.md', 'Upgrade\n');
  repo.write('docs/de/guide/install.md', 'Installation\n');
  repo.write('docs/de/guide/upgrade.md', 'Aktualisierung\n');
  repo.write('docstamp.yaml', RULE);
}

async function reviewed(repo: Repo): Promise<void> {
  site(repo);
  repo.commit('initial');
  await repo.run(['update', '--all'], { expectExit: 0 });
  repo.commit('review');
}

scenario(
  '§9.7.5 a translation goes stale when its source page changes, and says so',
  {},
  async (repo) => {
    await reviewed(repo);
    expect(await repo.run([])).toMatchObject({ exit: 0, stdout: '2 ok, 0 stale, 0 invalid\n' });
    repo.write('docs/en/guide/install.md', 'Install, revised\n');
    const stale = await repo.run([]);
    expect(stale.exit).toBe(1);
    expect(stale.stdout).toContain(
      'STALE    docs/de/guide/install.md  (content-changed)\n' +
        '  rule      docs/de/{path}.md\n' +
        `  note      ${NOTE}\n`,
    );
    expect(stale.stdout).toContain('modified  docs/en/guide/install.md');
    expect(stale.stdout).not.toContain('upgrade');
    expect(stale.stdout).toContain('1 ok, 1 stale, 0 invalid\n');
    await repo.run(['update', 'docs/de/guide/install.md'], { expectExit: 0 });
    expect(await repo.run([])).toMatchObject({ exit: 0, stdout: '2 ok, 0 stale, 0 invalid\n' });
  },
);

scenario('§9.7.5 the note is advisory: editing it changes no verdict', {}, async (repo) => {
  await reviewed(repo);
  repo.write('docstamp.yaml', RULE.replace(NOTE, 'Another note.'));
  expect(await repo.run([])).toMatchObject({ exit: 0, stdout: '2 ok, 0 stale, 0 invalid\n' });
  repo.write('docstamp.yaml', RULE.replace(`    note: ${NOTE}\n`, ''));
  expect(await repo.run([])).toMatchObject({ exit: 0, stdout: '2 ok, 0 stale, 0 invalid\n' });
});

scenario('§9.7.5 a rule without a note prints the rule line alone', {}, async (repo) => {
  await reviewed(repo);
  repo.write('docstamp.yaml', RULE.replace(`    note: ${NOTE}\n`, ''));
  repo.write('docs/en/guide/upgrade.md', 'Upgrade, revised\n');
  const stale = await repo.run([]);
  expect(stale.stdout).toContain(
    'STALE    docs/de/guide/upgrade.md  (content-changed)\n  rule      docs/de/{path}.md\n',
  );
  expect(stale.stdout).not.toContain('note');
});

scenario('§14.5 §14.6 list-dependencies and --json show what a rule made', {}, async (repo) => {
  site(repo);
  const text = await repo.run(['list-dependencies', 'docs/de/guide/install.md']);
  expect(text.stdout).toBe(
    'docs/de/guide/install.md\n' +
      '  rule      docs/de/{path}.md\n' +
      `  note      ${NOTE}\n` +
      '  depends   docs/en/guide/install.md\n' +
      '  resolved  docs/en/guide/install.md\n',
  );
  const listed = (
    await repo.run(['list-dependencies', '--json', 'docs/de/guide/install.md'])
  ).json();
  expect(listed.files).toEqual([
    {
      file: 'docs/de/guide/install.md',
      dependencies: ['docs/en/guide/install.md'],
      rule: 'docs/de/{path}.md',
      note: NOTE,
      resolvedFiles: ['docs/en/guide/install.md'],
      diagnostics: [],
    },
  ]);
  const checked = (await repo.run(['--json', 'docs/de/guide/install.md'])).json().files[0];
  expect(Object.keys(checked)).toEqual([
    'file',
    'state',
    'reasons',
    'dependencies',
    'rule',
    'note',
    'changes',
    'diagnostics',
  ]);
});

scenario('§13.8 list-dependents shows a made declaration like any other', {}, async (repo) => {
  site(repo);
  const text = await repo.run(['list-dependents', 'docs/en/guide/install.md']);
  expect(text.exit).toBe(0);
  expect(text.stdout).toContain('docs/de/guide/install.md');
  expect(text.stdout).toContain('docs/en/guide/install.md');
  expect(text.stdout).not.toContain('{path}');
  const json = (await repo.run(['list-dependents', '--json', 'docs/en/guide/install.md'])).json();
  expect(json.files[0].dependents).toEqual([
    { file: 'docs/de/guide/install.md', via: ['docs/en/guide/install.md'] },
  ]);
});

scenario(
  '§9.7.5 a translation without a source page is invalid; the others are unaffected',
  {},
  async (repo) => {
    await reviewed(repo);
    repo.write('docs/de/guide/neu.md', 'Neu\n');
    const result = await repo.run([], { expectExit: 2 });
    expect(result.stdout).toContain('INVALID  docs/de/guide/neu.md\n');
    expect(result.stdout).toContain('2 ok, 0 stale, 1 invalid');
    expect(result.stderr).toContain('E_EMPTY_PATTERN');
    expect(result.stderr).toContain('docs/en/guide/neu.md');
  },
);

scenario('§9.7.5 a rule that fits no file is a warning, and the run goes on', {}, async (repo) => {
  site(repo);
  repo.write(
    'docstamp.yaml',
    `${RULE}  "po/{lang}/messages.po":\n    dependencies:\n      - "pot/{lang}.pot"\n`,
  );
  const result = await repo.run([]);
  expect(result.exit).toBe(1);
  expect(result.stdout).toContain('0 ok, 2 stale, 0 invalid\n');
  expect(result.stderr).toBe(
    'warning: W_EMPTY_RULE: po/{lang}/messages.po: ' +
      'No file fits the rule yet, so it declares nothing: correct its key, or keep it.\n',
  );
  const json = (await repo.run(['--json'])).json();
  expect(json.exitCode).toBe(1);
  expect(json.diagnostics).toMatchObject([{ code: 'W_EMPTY_RULE', severity: 'warning' }]);
  const listed = await repo.run(['list-dependencies', 'docs/de/guide/install.md']);
  expect(listed.exit).toBe(0);
  expect(listed.stderr).toContain('W_EMPTY_RULE');
  const reverse = await repo.run(['list-dependents', 'docs/en/guide/install.md']);
  expect(reverse.exit).toBe(0);
  expect(reverse.stderr).toContain('W_EMPTY_RULE');
});

scenario('§9.7.5 a rule with no German page yet passes check', {}, async (repo) => {
  repo.write('docs/en/guide.md', 'Guide\n');
  repo.write('docstamp.yaml', RULE);
  const result = await repo.run([]);
  expect(result).toMatchObject({ exit: 0, stdout: '0 ok, 0 stale, 0 invalid\n' });
  expect(result.stderr).toContain('warning: W_EMPTY_RULE: docs/de/{path}.md');
});

scenario(
  '§9.7.5 a file declared by a rule and under files is E_DUPLICATE_DECLARATION',
  {},
  async (repo) => {
    site(repo);
    repo.write(
      'docstamp.yaml',
      `${RULE.replace('files: {}', 'files:\n  docs/de/guide/install.md:\n    dependencies:\n      - docs/en/guide/upgrade.md')}`,
    );
    const result = await repo.run([], { expectExit: 2 });
    expect(result.stdout).toContain('INVALID  docs/de/guide/install.md\n');
    expect(result.stdout).toContain('0 ok, 1 stale, 1 invalid\n');
    expect(result.stderr).toContain('E_DUPLICATE_DECLARATION');
    expect(result.stderr).toContain('docs/de/guide/install.md');
  },
);

scenario(
  '§9.7.5 a file declared by a rule and inline is E_DUPLICATE_DECLARATION',
  {},
  async (repo) => {
    site(repo);
    repo.write(
      'docs/de/guide/install.md',
      '---\ndocstamp:\n  dependencies:\n    - docs/en/guide/upgrade.md\n---\nInstallation\n',
    );
    const result = await repo.run([], { expectExit: 2 });
    expect(result.stdout).toContain('INVALID  docs/de/guide/install.md\n');
    expect(result.stderr).toContain('E_DUPLICATE_DECLARATION');
  },
);

scenario('§9.7.5 a file that two rules fit is E_DUPLICATE_DECLARATION', {}, async (repo) => {
  site(repo);
  repo.write(
    'docstamp.yaml',
    `${RULE}  "docs/{lang}/guide/install.md":\n    dependencies:\n      - "docs/en/guide/upgrade.md"\n`,
  );
  const result = await repo.run([], { expectExit: 2 });
  expect(result.stderr).toContain('E_DUPLICATE_DECLARATION');
  expect(result.stdout).toContain('INVALID  docs/de/guide/install.md\n');
  expect(result.stdout).toContain('STALE    docs/en/guide/install.md  (unrecorded)\n');
});

scenario('§9.7.3 a file name with pattern characters is matched literally', {}, async (repo) => {
  repo.write('docs/en/a*b!.md', 'x\n');
  repo.write('docs/en/aXb!.md', 'y\n');
  repo.write('docs/de/a*b!.md', 'x\n');
  repo.write('docstamp.yaml', RULE);
  const listed = await repo.run(['list-dependencies', 'docs/de/a*b!.md']);
  expect(listed.stdout).toContain('  resolved  docs/en/a*b!.md\n');
  expect(listed.stdout).not.toContain('aXb');
});

scenario('§9.7.4 a rule with a bad placeholder stops evaluation', {}, async (repo) => {
  site(repo);
  repo.write('docstamp.yaml', RULE.replace('docs/en/{path}.md', 'docs/en/{name}.md'));
  const result = await repo.run([], { expectExit: 2 });
  expect(result.stderr).toContain('E_CONFIG: rules.docs/de/{path}.md');
  expect(result.stderr).toContain('{name}');
});

const EXCEPT =
  'version: 2\nrules:\n  "docs/de/{path}.md":\n    except: ["docs/de/common/**"]\n' +
  '    dependencies: ["docs/en/{path}.md"]\n';

function germanOnly(repo: Repo): void {
  repo.write('docs/en/guide/install.md', 'Install\n');
  repo.write('docs/de/guide/install.md', 'Installation\n');
  repo.write('docs/de/common/translation-note.md', 'Nur auf Deutsch\n');
  repo.write('docs/de/common/glossary.md', 'Glossar\n');
}

scenario(
  '§9.7.5 a file the except list selects is left out of the rule, and check passes',
  {},
  async (repo) => {
    germanOnly(repo);
    repo.write('docstamp.yaml', `${EXCEPT}files: {}\n`);
    repo.commit('initial');
    const first = await repo.run([]);
    expect(first.exit).toBe(1);
    expect(first.stdout).toContain('0 ok, 1 stale, 0 invalid\n');
    await repo.run(['update', '--all'], { expectExit: 0 });
    expect(await repo.run([])).toMatchObject({ exit: 0, stdout: '1 ok, 0 stale, 0 invalid\n' });
  },
);

scenario('§9.7.5 a file the except list selects may be declared under files', {}, async (repo) => {
  germanOnly(repo);
  repo.write(
    'docstamp.yaml',
    `${EXCEPT}files:\n  docs/de/common/translation-note.md:\n    dependencies:\n` +
      '      - docs/de/common/glossary.md\n',
  );
  repo.commit('initial');
  await repo.run(['update', '--all'], { expectExit: 0 });
  const result = await repo.run([]);
  expect(result).toMatchObject({ exit: 0, stdout: '2 ok, 0 stale, 0 invalid\n' });
  expect(result.stderr).not.toContain('E_DUPLICATE_DECLARATION');
  const listed = await repo.run(['list-dependencies', 'docs/de/common/translation-note.md']);
  expect(listed.stdout).toContain('docs/de/common/glossary.md');
  expect(listed.stdout).not.toContain('rule ');
});

scenario('§9.7.5 an except pattern that spares no file is a warning', {}, async (repo) => {
  germanOnly(repo);
  repo.write(
    'docstamp.yaml',
    EXCEPT.replace('common/**"]', 'common/**", "docs/de/old/**"]') + 'files: {}\n',
  );
  repo.commit('initial');
  await repo.run(['update', '--all'], { expectExit: 0 });
  const result = await repo.run([]);
  expect(result.exit).toBe(0);
  expect(result.stderr).toContain('warning: W_EMPTY_EXCLUSION: docs/de/old/**');
  expect(result.stderr).not.toContain('docs/de/common/**');
});
