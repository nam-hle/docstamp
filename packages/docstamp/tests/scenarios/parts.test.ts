import { expect } from 'vitest';
import { scenario } from './harness/index.ts';

const options = { fixture: 'structured' };

const GUIDE = '{"insert":"Insert text.","move":"Move text.","preview":"Preview text."}\n';
const CONFIG =
  'version: 2\nfiles:\n' +
  '  guide.json:insert:\n    dependencies: [src/insert.ts]\n' +
  '  guide.json:preview:\n    dependencies: [src/preview.ts]\n';

const seed = (repo: {
  write: (path: string, text: string) => void;
  commit: (message: string) => unknown;
}) => {
  repo.write('guide.json', GUIDE);
  repo.write('src/insert.ts', 'export const insert = 1;\n');
  repo.write('src/preview.ts', 'export const preview = 1;\n');
  repo.write('docstamp.yaml', CONFIG);
  repo.commit('initial');
};

scenario(
  '§9.4.1 a Part Key gives one section its own Declaration and LockEntry',
  options,
  async (repo) => {
    seed(repo);
    const first = await repo.run([], { expectExit: 1 });
    expect(first.stdout).toContain('STALE    guide.json:insert  (unrecorded)');
    expect(first.stdout).toContain('STALE    guide.json:preview  (unrecorded)');
    await repo.run(['update', '--all'], { expectExit: 0 });
    await repo.snapFile('docstamp-lock.yaml');
    expect(repo.read('docstamp-lock.yaml')).toMatch(
      /^version: 4\nfiles:\n {2}"guide\.json:insert": [0-9a-f]{64}\n {2}"guide\.json:preview": [0-9a-f]{64}\n$/u,
    );
    expect((await repo.run([])).exit).toBe(0);
  },
);

scenario('§9.4.1 a change stales only the section that depends on it', options, async (repo) => {
  seed(repo);
  await repo.run(['update', '--all'], { expectExit: 0 });
  repo.write('src/preview.ts', 'export const preview = 2;\n');
  const stale = await repo.run([], { expectExit: 1 });
  expect(stale.stdout).toContain('STALE    guide.json:preview  (content-changed)');
  expect(stale.stdout).not.toContain('guide.json:insert');
  expect(stale.stdout).toContain('docstamp update guide.json:preview\n');
  await repo.run(['update', 'guide.json:preview'], { expectExit: 0 });
  expect((await repo.run([])).exit).toBe(0);
});

scenario('§9.4.1 update <key> records only that part', options, async (repo) => {
  seed(repo);
  await repo.run(['update', 'guide.json:insert'], { expectExit: 0 });
  expect(repo.read('docstamp-lock.yaml')).toMatch(
    /^version: 4\nfiles:\n {2}"guide\.json:insert": [0-9a-f]{64}\n$/u,
  );
  const checked = await repo.run(['check', 'guide.json:insert', '--json'], { expectExit: 0 });
  expect(checked.json().files.map((f: { file: string }) => f.file)).toEqual(['guide.json:insert']);
});

scenario(
  '§9.4.1 editing the section text is no review and stales nothing',
  options,
  async (repo) => {
    seed(repo);
    await repo.run(['update', '--all'], { expectExit: 0 });
    repo.write('guide.json', GUIDE.replace('Preview text.', 'Preview text, rewritten.'));
    expect((await repo.run([])).exit).toBe(0);
  },
);

scenario(
  '§9.4.1 a whole-file Declaration and a part of the doc are independent',
  options,
  async (repo) => {
    seed(repo);
    repo.write(
      'docstamp.yaml',
      `${CONFIG}  guide.json:\n    dependencies: [src/preview.ts, src/insert.ts]\n`,
    );
    await repo.run(['update', 'guide.json:insert'], { expectExit: 0 });
    const result = await repo.run([], { expectExit: 1 });
    expect(result.stdout).toContain('STALE    guide.json  (unrecorded)');
    expect(result.stdout).toContain('STALE    guide.json:preview  (unrecorded)');
    expect(result.stdout).not.toContain('STALE    guide.json:insert');
  },
);

scenario('§9.4.1 a renamed or removed section is E_SELECT_NOT_FOUND', options, async (repo) => {
  seed(repo);
  await repo.run(['update', '--all'], { expectExit: 0 });
  repo.write('guide.json', '{"insert":"Insert text.","preview-2":"Preview text."}\n');
  const result = await repo.run([], { expectExit: 2 });
  expect(result.stdout).toContain('INVALID  guide.json:preview');
  expect(result.stderr).toContain('E_SELECT_NOT_FOUND');
  expect(result.stderr).toContain('guide.json:preview');
});

scenario('§9.4.1 a missing document is E_FILE_MISSING on the part', options, async (repo) => {
  seed(repo);
  repo.remove('guide.json');
  const result = await repo.run([], { expectExit: 2 });
  expect(result.stderr).toContain('E_FILE_MISSING');
  expect(result.stderr).toContain('guide.json:insert');
});

scenario('§9.4.1 a key whose path is not a RepoPath is E_CONFIG', options, async (repo) => {
  seed(repo);
  repo.write(
    'docstamp.yaml',
    'version: 2\nfiles:\n  "../guide.json:insert":\n    dependencies: [src]\n',
  );
  const result = await repo.run([], { expectExit: 2 });
  expect(result.stderr).toContain('E_CONFIG');
});

scenario('§9.4.1 the document is never a dependency of its parts', options, async (repo) => {
  seed(repo);
  repo.write(
    'docstamp.yaml',
    'version: 2\nfiles:\n  guide.json:insert:\n    dependencies: [guide.json]\n',
  );
  const result = await repo.run([], { expectExit: 2 });
  expect(result.stderr).toContain('E_EMPTY_PATTERN');
});

scenario('§9.4.1 a document named instead of a part lists its parts', options, async (repo) => {
  seed(repo);
  const result = await repo.run(['check', 'guide.json'], { expectExit: 2 });
  expect(result.stderr).toContain('E_UNKNOWN_FILE');
  expect(result.stderr).toContain('guide.json has parts: guide.json:insert, guide.json:preview');
});

// Windows forbids `:` in file names, so a file named with a colon cannot exist there.
const onWindows = process.platform === 'win32';

scenario(
  '§9.4.1 a bare colon in a key makes a part; \\: names a file with a colon',
  { ...options, skipIf: onWindows },
  async (repo) => {
    repo.write('a:b.json', '{"x":1}\n');
    repo.write('src/x.ts', 'export {};\n');
    repo.write(
      'docstamp.yaml',
      'version: 2\nfiles:\n  a\\:b.json:\n    dependencies: [src/x.ts]\n',
    );
    repo.commit('initial');
    const stale = await repo.run([], { expectExit: 1 });
    expect(stale.stdout).toContain('STALE    a:b.json  (unrecorded)');
    await repo.run(['update', 'a:b.json'], { expectExit: 0 });
    expect(repo.read('docstamp-lock.yaml')).toContain('"a:b.json": ');
  },
);

scenario('§9.4.1 two keys with one name are E_DUPLICATE_DECLARATION', options, async (repo) => {
  repo.write('a:b.json', '{"x":1}\n');
  repo.write('a', '{"b":1}\n');
  repo.write('src/x.ts', 'export {};\n');
  repo.write('docstamp.yaml', 'version: 2\nfiles:\n  a\\:b.json:\n    dependencies: [src/x.ts]\n');
  repo.write(
    'docstamp.yaml',
    'version: 2\nfiles:\n  a\\:b:\n    dependencies: [src/x.ts]\n  a:b:\n    dependencies: [src/x.ts]\n',
  );
  const result = await repo.run([], { expectExit: 2 });
  expect(result.stderr).toContain('E_DUPLICATE_DECLARATION');
});

scenario(
  '§11.1 a Lockfile with only RepoPath keys stays valid beside part keys',
  options,
  async (repo) => {
    seed(repo);
    repo.write(
      'docstamp.yaml',
      'version: 2\nfiles:\n  src/insert.ts:\n    dependencies: [src/preview.ts]\n',
    );
    await repo.run(['update', '--all'], { expectExit: 0 });
    repo.write('docstamp.yaml', CONFIG + '  src/insert.ts:\n    dependencies: [src/preview.ts]\n');
    const result = await repo.run([]);
    expect(result.stdout).toContain('STALE    guide.json:insert  (unrecorded)');
    expect(result.stdout).not.toContain('STALE    src/insert.ts');
  },
);

scenario('§13.8 list-dependents lists a part under its name', options, async (repo) => {
  seed(repo);
  const result = await repo.run(['list-dependents', 'src/preview.ts'], { expectExit: 0 });
  expect(result.stdout).toContain('guide.json:preview');
});

scenario('§14.2 a part name with a space is quoted as a file name is', options, async (repo) => {
  repo.write('guide.json', '{"my section":"text"}\n');
  repo.write('src/a.ts', 'export {};\n');
  repo.write(
    'docstamp.yaml',
    'version: 2\nfiles:\n  guide.json:my section:\n    dependencies: [src/a.ts]\n',
  );
  const result = await repo.run([], { expectExit: 1 });
  expect(result.stdout).toContain('STALE    "guide.json:my section"  (unrecorded)');
  expect(result.stdout).toContain('docstamp update "guide.json:my section"\n');
  const argument = await repo.run(['update', 'guide.json:my section'], { expectExit: 0 });
  expect(argument.stdout).toBe('written  "guide.json:my section"\n');
});

scenario('§12.3 the report names an edited dependency list of a part', options, async (repo) => {
  seed(repo);
  await repo.run(['update', '--all'], { expectExit: 0 });
  repo.commit('review');
  repo.write(
    'docstamp.yaml',
    CONFIG.replace('[src/preview.ts]', '[src/preview.ts, src/insert.ts]'),
  );
  repo.write('src/insert.ts', 'export const insert = 2;\n');
  const result = await repo.run([], { expectExit: 1 });
  expect(result.stdout).toContain('STALE    guide.json:insert  (content-changed)');
  expect(result.stdout).toContain(
    'STALE    guide.json:preview  (content-changed)\n  edited    docstamp.yaml  (dependency list)',
  );
  expect(result.stdout).toContain(
    'guide.json:insert  (content-changed)\n  modified  src/insert.ts',
  );
});

scenario(
  '§13.7 list-dependencies reads a part without calling its plugin',
  options,
  async (repo) => {
    seed(repo);
    const result = await repo.run(['list-dependencies', 'guide.json:preview'], { expectExit: 0 });
    expect(result.stdout).toContain('guide.json:preview');
    expect(result.stdout).toContain('resolved  src/preview.ts');
  },
);

scenario(
  '§9.4.1 a rule-made Declaration and a Part Key of one doc are independent',
  options,
  async (repo) => {
    seed(repo);
    repo.write(
      'docstamp.yaml',
      `${CONFIG}rules:\n  "{name}.json":\n    dependencies: [src/preview.ts]\n`,
    );
    await repo.run(['update', 'guide.json:insert'], { expectExit: 0 });
    const result = await repo.run([], { expectExit: 1 });
    expect(result.stdout).toContain('STALE    guide.json  (unrecorded)');
    expect(result.stdout).toContain('STALE    guide.json:preview  (unrecorded)');
    expect(result.stdout).not.toContain('E_DUPLICATE_DECLARATION');
  },
);
