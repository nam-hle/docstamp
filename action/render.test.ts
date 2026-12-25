import { describe, expect, it } from 'vitest';

import { MARKER, renderComment, type Report } from './render.ts';

const base: Report = { version: 2, exitCode: 0, files: [], diagnostics: [] };

const stale = (overrides: Partial<Report['files'][number]> = {}): Report['files'][number] => ({
  file: 'CLAUDE.md',
  state: 'stale',
  reasons: ['content-changed'],
  dependencies: ['src/**'],
  changes: [{ status: 'modified', path: 'src/cli/run.ts', via: ['src/**'] }],
  diagnostics: [],
  ...overrides,
});

describe('action comment renderer', () => {
  it('starts with the marker', () => {
    expect(renderComment(base).startsWith(`${MARKER}\n`)).toBe(true);
  });

  it('says all clear on exit 0', () => {
    expect(renderComment({ ...base, summary: { ok: 3, stale: 0, invalid: 0 } })).toContain(
      'All 3 files are up to date',
    );
  });

  it('lists a stale file, its changes and the update command', () => {
    const body = renderComment({
      ...base,
      exitCode: 1,
      summary: { ok: 1, stale: 1, invalid: 0 },
      files: [stale()],
    });
    expect(body).toContain('1 file needs review');
    expect(body).toContain('`CLAUDE.md`');
    expect(body).toContain('modified `src/cli/run.ts` (via `src/**`)');
    expect(body).toContain('docstamp update CLAUDE.md');
    expect(body).toContain('never `--all`');
  });

  it('lists the patterns when changes are unknown', () => {
    const body = renderComment({
      ...base,
      exitCode: 1,
      summary: { ok: 0, stale: 1, invalid: 0 },
      files: [stale({ changes: null, dependencies: ['src/**', '!src/**/*.test.ts'] })],
    });
    expect(body).toContain('Git history is not available');
    expect(body).toContain('`src/**`');
    expect(body).toContain('`!src/**/*.test.ts`');
  });

  it('shows an invalid file with its diagnostics and the check command', () => {
    const body = renderComment({
      ...base,
      exitCode: 2,
      summary: { ok: 0, stale: 0, invalid: 1 },
      files: [
        {
          file: 'README.md',
          state: 'invalid',
          reasons: [],
          dependencies: [],
          changes: null,
          diagnostics: [
            {
              code: 'E_EMPTY_PATTERN',
              severity: 'error',
              file: 'README.md',
              subject: 'src/gone',
              message: 'The pattern matches no file.',
            },
          ],
        },
      ],
    });
    expect(body).toContain('E_EMPTY_PATTERN');
    expect(body).toContain('The pattern matches no file.');
    expect(body).toContain('docstamp check README.md');
    expect(body).not.toContain('docstamp update README.md');
  });

  it('appends the plugin code of a diagnostic in square brackets', () => {
    const body = renderComment({
      ...base,
      exitCode: 2,
      summary: { ok: 0, stale: 0, invalid: 1 },
      files: [
        {
          file: 'README.md',
          state: 'invalid',
          reasons: [],
          dependencies: [],
          changes: null,
          diagnostics: [
            {
              code: 'E_SELECT',
              severity: 'error',
              file: 'README.md',
              subject: 'a.md#"x"',
              message: 'Rename one.',
              pluginCode: 'ambiguous-heading',
            },
          ],
        },
      ],
    });
    expect(body).toContain('Rename one. [ambiguous-heading]');
  });

  it('shows global diagnostics when nothing was evaluated', () => {
    const body = renderComment({
      ...base,
      exitCode: 2,
      diagnostics: [
        {
          code: 'E_CONFIG',
          severity: 'error',
          file: null,
          subject: null,
          message: 'The configuration is not valid.',
        },
      ],
    });
    expect(body).toContain('E_CONFIG');
    expect(body).toContain('The configuration is not valid.');
    expect(body).not.toContain('up to date');
  });

  it('lists a paired rename once', () => {
    const body = renderComment({
      ...base,
      exitCode: 1,
      summary: { ok: 0, stale: 1, invalid: 0 },
      files: [
        stale({
          changes: [
            { status: 'added', path: 'src/b.ts', via: ['src/**'] },
            {
              status: 'deleted',
              path: 'src/a.ts',
              via: ['src/**'],
              pair: 'src/b.ts',
            },
          ],
        }),
      ],
    });
    expect(body).toContain('renamed `src/a.ts` -> `src/b.ts`');
    expect(body).not.toContain('added `src/b.ts`');
    expect(body).not.toContain('deleted `src/a.ts`');
  });

  it('does not claim missing git history for an unrecorded file', () => {
    const body = renderComment({
      ...base,
      exitCode: 1,
      summary: { ok: 0, stale: 1, invalid: 0 },
      files: [stale({ changes: null, reasons: ['unrecorded'] })],
    });
    expect(body).not.toContain('Git history is not available');
    expect(body).toContain('No lock entry yet');
    expect(body).toContain('`src/**`');
  });

  it('says the dependency list was edited and lists the selection changes', () => {
    const body = renderComment({
      ...base,
      exitCode: 1,
      summary: { ok: 0, stale: 1, invalid: 0 },
      files: [
        stale({
          changes: [],
          dependenciesEdited: true,
          selection: [{ status: 'added', path: 'src/new.ts' }],
        }),
      ],
    });
    expect(body).toContain('dependency list was edited');
    expect(body).toContain('added `src/new.ts` (selection)');
  });

  it('lists the selected parts whose fragment changed', () => {
    const body = renderComment({
      ...base,
      exitCode: 1,
      summary: { ok: 0, stale: 1, invalid: 0 },
      files: [
        stale({
          changes: [],
          fragments: [
            {
              path: 'package.json',
              select: 'scripts.build',
              status: 'changed',
            },
          ],
        }),
      ],
    });
    expect(body).toContain('- fragment `package.json#"scripts.build"` (changed)');
    expect(body).not.toContain('Git history is not available');
  });

  it('names a fragment as written when it has a written form', () => {
    const body = renderComment({
      ...base,
      exitCode: 1,
      summary: { ok: 0, stale: 1, invalid: 0 },
      files: [
        stale({
          changes: [],
          fragments: [
            {
              path: 'package.json',
              select: 'scripts.build',
              written: 'package.json:scripts.build',
              status: 'changed',
            },
          ],
        }),
      ],
    });
    expect(body).toContain('- fragment `package.json:scripts.build` (changed)');
    expect(body).not.toContain('#"');
  });

  it('names a diagnostic subject as written when it has a written form', () => {
    const body = renderComment({
      ...base,
      exitCode: 2,
      summary: { ok: 0, stale: 0, invalid: 1 },
      files: [
        {
          file: 'README.md',
          state: 'invalid',
          reasons: [],
          dependencies: [],
          changes: null,
          diagnostics: [
            {
              code: 'E_SELECT',
              severity: 'error',
              file: 'README.md',
              subject: 'a.md#"x"',
              written: 'a.md:x',
              message: 'Rename one.',
            },
          ],
        },
      ],
    });
    expect(body).toContain('`E_SELECT` `a.md:x`: Rename one.');
  });

  it('keeps the update command and the footer when the changes are capped', () => {
    const changes = Array.from({ length: 5000 }, (_, index) => ({
      status: 'modified',
      path: `src/generated/file-${index}.ts`,
      via: ['src/**'],
    }));
    const body = renderComment({
      ...base,
      exitCode: 1,
      summary: { ok: 0, stale: 2, invalid: 0 },
      files: [stale({ changes }), stale({ file: 'README.md' })],
    });
    expect(body).toContain('and 4950 more');
    expect(body).toContain('docstamp update CLAUDE.md');
    expect(body).toContain('docstamp update README.md');
    expect(body).toContain('never `--all`');
  });

  it('stays under the comment size limit and counts what it cut', () => {
    const changes = Array.from({ length: 5000 }, (_, index) => ({
      status: 'modified',
      path: `src/generated/file-${index}.ts`,
      via: ['src/**'],
    }));
    const body = renderComment({
      ...base,
      exitCode: 1,
      summary: { ok: 0, stale: 1, invalid: 0 },
      files: [stale({ changes })],
    });
    expect(body.length).toBeLessThan(65_000);
    expect(body).toMatch(/and \d+ more/);
  });
});

describe('action comment renderer: commands under a working directory', () => {
  const failing: Report = {
    ...base,
    exitCode: 1,
    summary: { ok: 0, stale: 1, invalid: 0 },
    files: [stale()],
  };

  it('names the file from the working directory and passes it as --cwd', () => {
    const body = renderComment(failing, 'docs/site');
    expect(body).toContain('`docstamp update CLAUDE.md --cwd docs/site`');
  });

  it('names a file from a working directory below the Root, as the next commands do', () => {
    const next = [{ state: 'stale', command: ['docstamp', 'update', '../CLAUDE.md'] }];
    const body = renderComment({ ...failing, next }, 'docs');
    expect(body).toContain('#### `CLAUDE.md` (stale)');
    expect(body).toContain('`docstamp update ../CLAUDE.md --cwd docs`');
  });

  it('keeps the plain command for the repository root', () => {
    for (const root of ['.', './', '']) {
      expect(renderComment(failing, root)).toContain('`docstamp update CLAUDE.md`');
    }
  });

  it('normalizes a leading ./ and a trailing / of the working directory', () => {
    expect(renderComment(failing, './docs/')).toContain('`docstamp update CLAUDE.md --cwd docs`');
  });

  it('quotes a path the shell would split', () => {
    const body = renderComment(failing, 'my docs');
    expect(body).toContain("`docstamp update CLAUDE.md --cwd 'my docs'`");
  });

  it('uses --cwd in the check command of an invalid file too', () => {
    const body = renderComment(
      {
        ...base,
        exitCode: 2,
        summary: { ok: 0, stale: 0, invalid: 1 },
        files: [{ ...stale(), state: 'invalid', changes: null }],
      },
      'docs',
    );
    expect(body).toContain('`docstamp check CLAUDE.md --cwd docs`');
  });
});

describe('action comment renderer: renames and silent failures', () => {
  it('shows a rename once, from its deleted side, and not its added side', () => {
    const body = renderComment({
      ...base,
      exitCode: 1,
      summary: { ok: 0, stale: 1, invalid: 0 },
      files: [
        stale({
          changes: [
            { status: 'deleted', path: 'src/old.ts', via: ['src/**'], pair: 'src/new.ts' },
            { status: 'added', path: 'src/new.ts', via: ['src/**'], pair: 'src/old.ts' },
          ],
        }),
      ],
    });
    expect(body).toContain('- renamed `src/old.ts` -> `src/new.ts`');
    expect(body).not.toContain('added `src/new.ts`');
    expect(body).not.toContain('deleted `src/old.ts`');
  });

  it('says so when it failed with no stale file, invalid file or error', () => {
    const body = renderComment({ ...base, exitCode: 2 });
    expect(body).toContain('docstamp exited with code 2');
    expect(body).toContain('job log');
  });
});

describe('action comment renderer: focus and lines of a fragment', () => {
  const withFragment = (fragment: object): string =>
    renderComment({
      ...base,
      exitCode: 1,
      summary: { ok: 0, stale: 1, invalid: 0 },
      files: [stale({ changes: [], fragments: [fragment as never] })],
    });

  it('adds the focus and the lines after the status', () => {
    const body = withFragment({
      path: 'docs/guide.md',
      select: 'Install',
      status: 'changed',
      parts: [{ focus: 'section "Install" (level 2)', lines: { start: 3, end: 6 } }],
    });
    expect(body).toContain(
      '- fragment `docs/guide.md#"Install"` (changed): section "Install" (level 2) (lines 3-6)',
    );
  });

  it('shows the lines alone when the plugin gave no focus', () => {
    const body = withFragment({
      path: 'a.md',
      select: 'x',
      status: 'new',
      parts: [{ lines: { start: 1, end: 2 } }],
    });
    expect(body).toContain('- fragment `a.md#"x"` (new): lines 1-2');
  });

  it('joins the parts with a semicolon and skips one with neither', () => {
    const body = withFragment({
      path: 'a.md',
      select: 'x',
      status: 'changed',
      parts: [{ focus: 'a', lines: { start: 1, end: 2 } }, {}, { focus: 'b' }],
    });
    expect(body).toContain('- fragment `a.md#"x"` (changed): a (lines 1-2); b');
  });
});
