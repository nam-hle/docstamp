import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import plugin from '../../src/index.ts';
import { formatSelect } from '../../src/format-select.ts';
import { parseSelect } from '../../src/parse-select.ts';

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

const extract = (text: string, select: unknown): string[] =>
  (plugin.extract({ path: 'guide.md', text, select: select as never }).parts ?? []).map((part) =>
    sha(part.content),
  );

const DOC = '# One\nintro\n\n## Sub\nsub text\n\n# Two\ntwo text\n';

describe('§3 The Plugin', () => {
  it('registers for Markdown files', () => {
    expect(plugin.name).toBe('docstamp-plugin-markdown');
    expect(plugin.apiVersion).toBe(1);
    expect(plugin.files).toEqual(['**/*.md', '**/*.markdown']);
  });
});

describe('§4 Selector', () => {
  it('takes a string, or an object with heading and an optional level', () => {
    expect(extract(DOC, 'Sub')).toEqual([sha('## Sub\nsub text\n\n')]);
    expect(extract(DOC, { heading: 'Sub' })).toEqual([sha('## Sub\nsub text\n\n')]);
    expect(extract(DOC, { heading: 'Sub', level: 2 })).toEqual([sha('## Sub\nsub text\n\n')]);
  });

  it('removes leading and trailing blanks from the heading', () => {
    expect(extract(DOC, ' \tSub \t')).toEqual(extract(DOC, 'Sub'));
  });

  it('filters by level', () => {
    expect(extract(DOC, { heading: 'Sub', level: 1 })).toEqual([]);
  });

  it.each([
    ['a number', 42],
    ['null', null],
    ['a list', ['Sub']],
    ['an empty string', ''],
    ['blanks', ' \t '],
    ['an object without heading', {}],
    ['an empty heading', { heading: '' }],
    ['a heading that is not a string', { heading: 3 }],
    ['an unknown key', { heading: 'Sub', extra: 1 }],
    ['a level below 1', { heading: 'Sub', level: 0 }],
    ['a level above 6', { heading: 'Sub', level: 7 }],
    ['a level that is not an integer', { heading: 'Sub', level: 1.5 }],
    ['a level that is a string', { heading: 'Sub', level: '2' }],
  ])('reports an error for %s', (_, select) => {
    const result = plugin.extract({ path: 'guide.md', text: DOC, select: select as never });
    expect(result.parts).toBeUndefined();
    expect(result.diagnostics?.[0]?.severity).toBe('error');
  });
});

describe('§5.1 Body', () => {
  const frontmatter = (inner: string) => `---\n${inner}\n---\n${DOC}`;

  it('ignores the frontmatter: its lines are no headings and its edits change no section', () => {
    expect(extract(frontmatter('title: a\n# fake'), 'fake')).toEqual([]);
    expect(extract(frontmatter('title: a'), 'Two')).toEqual(
      extract(frontmatter('title: b\nother: 1'), 'Two'),
    );
    expect(extract(frontmatter('title: a'), 'One')).toEqual([
      sha('# One\nintro\n\n## Sub\nsub text\n\n'),
    ]);
  });

  it('closes the frontmatter with --- or ...', () => {
    expect(extract(`---\ntitle: a\n...\n${DOC}`, 'Two')).toEqual([sha('# Two\ntwo text\n')]);
  });

  it('reads an unterminated --- as text, not as frontmatter', () => {
    expect(extract(`---\n# kept\ntext\n`, 'kept')).toEqual([sha('# kept\ntext\n')]);
  });

  it('only a first line of exactly --- opens frontmatter', () => {
    expect(extract(`\n---\n# kept\n---\n`, 'kept')).toEqual([sha('# kept\n---\n')]);
  });
});

describe('§5.2 Headings', () => {
  it('ignores a # line in fenced code, tilde fences, indented code, comments and paragraphs', () => {
    const text = [
      '# Real',
      '```sh',
      '# fenced',
      '```',
      '~~~',
      '# tilde',
      '~~~~',
      '',
      '    # indented',
      '',
      '<!--',
      '# comment',
      '-->',
      '',
      '#hashtag',
      '',
    ].join('\n');
    for (const name of ['fenced', 'tilde', 'indented', 'comment', 'hashtag']) {
      expect(extract(text, name)).toEqual([]);
    }
    expect(extract(text, 'Real')).toEqual([sha(text)]);
  });

  it('finds setext headings', () => {
    const text = 'Title\n=====\nbody\n\nSub\n---\nmore\n';
    expect(extract(text, 'Title')).toEqual([sha(text)]);
    expect(extract(text, 'Sub')).toEqual([sha('Sub\n---\nmore\n')]);
  });

  it('drops the closing sequence and the surrounding spaces', () => {
    expect(extract('## Foo ##\nx\n', 'Foo')).toEqual([sha('## Foo ##\nx\n')]);
    expect(extract('##   Foo   \nx\n', 'Foo')).toEqual([sha('##   Foo   \nx\n')]);
  });

  it('takes headings that are not top-level out of the sections', () => {
    const text = '# Top\n\n> ## Quoted\n\n- ## Listed\n\n<div>\n## Html\n</div>\n\n## Next\nx\n';
    for (const name of ['Quoted', 'Listed', 'Html']) expect(extract(text, name)).toEqual([]);
    expect(extract(text, 'Top')).toEqual([
      sha('# Top\n\n> ## Quoted\n\n- ## Listed\n\n<div>\n## Html\n</div>\n\n## Next\nx\n'),
    ]);
  });

  it('matches the text as written: no entity or escape is decoded, no emphasis removed', () => {
    const text = '## *Fast* path\n\n## A &amp; B\n\n## Foo\\#\n';
    expect(extract(text, '*Fast* path')).toHaveLength(1);
    expect(extract(text, 'Fast path')).toEqual([]);
    expect(extract(text, 'A &amp; B')).toHaveLength(1);
    expect(extract(text, 'A & B')).toEqual([]);
    expect(extract(text, 'Foo\\#')).toHaveLength(1);
  });
});

describe('§5.3 Sections', () => {
  it('runs to the next heading of the same or a higher rank, subsections included', () => {
    expect(extract(DOC, 'One')).toEqual([sha('# One\nintro\n\n## Sub\nsub text\n\n')]);
    expect(extract('## A\na\n### Deep\nd\n## B\nb\n', 'A')).toEqual([
      sha('## A\na\n### Deep\nd\n'),
    ]);
    expect(extract('## A\na\n# B\nb\n', 'A')).toEqual([sha('## A\na\n')]);
  });

  it('runs to the end of the file for the last section, with or without a final newline', () => {
    expect(extract(DOC, 'Two')).toEqual([sha('# Two\ntwo text\n')]);
    expect(extract('# Only\nno newline', 'Only')).toEqual([sha('# Only\nno newline')]);
  });

  it('includes the blank lines before the next heading', () => {
    expect(extract('# A\na\n\n\n# B\n', 'A')).toEqual([sha('# A\na\n\n\n')]);
  });
});

describe('§6 Extract', () => {
  it('picks one of several by level', () => {
    const text = '# Install\nfirst\n\n## Install\nsecond\n';
    expect(extract(text, { heading: 'Install', level: 2 })).toEqual([sha('## Install\nsecond\n')]);
  });

  it('returns no part when nothing matches', () => {
    expect(extract(DOC, 'Missing')).toEqual([]);
    expect(extract('', 'Missing')).toEqual([]);
  });

  it('gives the same hashes for CR LF text as for LF text', () => {
    expect(extract(DOC.replaceAll('\n', '\r\n'), 'Sub')).toEqual(extract(DOC, 'Sub'));
  });

  it('returns lower-case hexadecimal SHA-256 digests', () => {
    expect(extract(DOC, 'One')[0]).toMatch(/^[0-9a-f]{64}$/u);
  });

  it('changes the hash for an edit inside the section, a reformat, or a blank line added', () => {
    const base = extract(DOC, 'Sub');
    expect(extract(DOC.replace('sub text', 'sub text!'), 'Sub')).not.toEqual(base);
    expect(extract(DOC.replace('sub text', 'sub  text'), 'Sub')).not.toEqual(base);
    expect(extract(DOC.replace('sub text\n\n', 'sub text\n\n\n'), 'Sub')).not.toEqual(base);
  });

  it('keeps the hash for an edit above the heading or in another section', () => {
    const base = extract(DOC, 'Two');
    expect(extract(DOC.replace('intro', 'a new intro'), 'Two')).toEqual(base);
    expect(extract(DOC.replace('sub text', 'other'), 'Two')).toEqual(base);
    expect(extract(`preamble\n\n${DOC}`, 'Two')).toEqual(base);
  });
});

describe('§6 Extract: focus and lines', () => {
  const part = (text: string, select: unknown) =>
    plugin.extract({ path: 'guide.md', text, select: select as never }).parts?.[0];

  it('names the section and gives its lines', () => {
    expect(part(DOC, 'Sub')).toMatchObject({
      focus: 'section "Sub" (level 2)',
      lines: { start: 4, end: 6 },
    });
    expect(part(DOC, 'One')?.lines).toEqual({ start: 1, end: 6 });
    expect(part(DOC, 'Two')?.lines).toEqual({ start: 7, end: 8 });
  });

  it('counts the lines of the whole text, frontmatter included', () => {
    const text = `---\ntitle: x\n---\n${DOC}`;
    expect(part(text, 'Sub')?.lines).toEqual({ start: 7, end: 9 });
    expect(part(text, 'Two')?.lines).toEqual({ start: 10, end: 11 });
  });

  it('ends a section on its last line when the file has no final newline', () => {
    expect(part('# A\ntext', 'A')?.lines).toEqual({ start: 1, end: 2 });
  });

  it('counts CR LF text the same', () => {
    expect(part(DOC.replaceAll('\n', '\r\n'), 'Sub')?.lines).toEqual({ start: 4, end: 6 });
  });

  it('keeps the focus on one line when the heading holds a control character', () => {
    expect(part('## a\tb\nx\n', 'a\tb')?.focus).toBe('section "a b" (level 2)');
  });

  it('returns no part and one warning when nothing matches', () => {
    const result = plugin.extract({ path: 'guide.md', text: DOC, select: 'Missing' });
    expect(result.parts).toBeUndefined();
    expect(result.diagnostics).toMatchObject([{ severity: 'warning', code: 'heading-not-found' }]);
  });
});

describe('§6.2 NotFound', () => {
  const hint = (text: string, select: unknown): string | undefined =>
    plugin.extract({ path: 'guide.md', text, select: select as never }).diagnostics?.[0]?.message;

  it('says the file has no headings', () => {
    expect(hint('text\n', 'Install')).toBe('No heading "Install"; the file has no headings.');
  });

  it('names the level of a heading that has the text', () => {
    expect(hint(DOC, { heading: 'Sub', level: 3 })).toBe(
      'No heading "Sub" at level 3; the text is at ## Sub (line 4); correct the level.',
    );
  });

  it('names the nearest headings, by distance then line', () => {
    expect(hint(DOC, 'Tw')).toBe('No heading "Tw"; nearest: # Two (line 7).');
    expect(hint('# Install\n\n## install\n', 'INSTALL')).toBe(
      'No heading "INSTALL"; nearest: # Install (line 1), ## install (line 3).',
    );
  });

  it('lists the first 10 headings when none is near, and counts the rest', () => {
    const text = Array.from({ length: 12 }, (_, i) => `# ${'h'.repeat(i + 10)}`).join('\n');
    const message = hint(text, 'q')!;
    expect(message).toContain('the file has: # hhhhhhhhhh (line 1)');
    expect(message).toMatch(/, and 2 more\.$/u);
  });

  it('counts lines in the whole text, frontmatter included, and holds no path', () => {
    expect(hint(`---\na: 1\n---\n${DOC}`, 'Tw')).toBe('No heading "Tw"; nearest: # Two (line 10).');
    expect(hint(DOC, 'nope')).not.toContain('guide.md');
  });
});

describe('§6 Extract: a selector that selects two headings', () => {
  const text = '## Install\nfirst\n\n## Other\nx\n\n## Install\nsecond\n';

  it('is an error naming the line of each heading', () => {
    const result = plugin.extract({ path: 'guide.md', text, select: 'Install' });
    expect(result.parts).toBeUndefined();
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics![0]).toMatchObject({ severity: 'error' });
    expect(result.diagnostics![0]!.message).toContain('lines 1, 7');
    expect(result.diagnostics![0]!.message).toContain('level');
  });

  it('is an error for two headings of the same level even with that level', () => {
    const result = plugin.extract({
      path: 'guide.md',
      text,
      select: { heading: 'Install', level: 2 },
    });
    expect(result.diagnostics?.[0]?.severity).toBe('error');
  });
});

describe('§4 Selector: errors', () => {
  it('names the accepted forms', () => {
    const result = plugin.extract({ path: 'guide.md', text: DOC, select: 7 as never });
    expect(result.parts).toBeUndefined();
    expect(result.diagnostics?.[0]?.message).toContain('{ heading: Install, level: 2 }');
  });
});

describe('§6.1 ValidateSelect and codes', () => {
  it.each(['Install', { heading: 'Install', level: 2 }])('accepts %j', (select) => {
    expect(plugin.validateSelect(select as never)).toEqual({});
  });

  it.each(['', 3, { heading: 'x', level: 7 }, { other: 1 }])('rejects %j', (select) => {
    const result = plugin.validateSelect(select as never);
    expect(result.diagnostics).toMatchObject([{ severity: 'error', code: 'invalid-selector' }]);
  });

  it('gives invalid-selector from Extract for the same selector', () => {
    const result = plugin.extract({ path: 'a.md', text: DOC, select: '' });
    expect(result.diagnostics?.[0]?.code).toBe('invalid-selector');
  });

  it('gives ambiguous-heading for two headings', () => {
    const result = plugin.extract({ path: 'a.md', text: '# A\n\n# A\n', select: 'A' });
    expect(result.diagnostics?.[0]?.code).toBe('ambiguous-heading');
  });
});

describe('§4 Selector: a long run of blanks', () => {
  const tabs = '\t'.repeat(200_000);

  it('is trimmed in linear time and rejected when it is all blanks', () => {
    expect(plugin.validateSelect(tabs as never).diagnostics).toHaveLength(1);
    expect(plugin.validateSelect(`${tabs}a${tabs}x${tabs}` as never)).toEqual({});
    expect(plugin.extract({ path: 'a.md', text: '# a\n', select: ` \t a \t ` }).parts).toHaveLength(
      1,
    );
  });
});

describe('§4.2 FormatSelect', () => {
  it.each([
    [{ heading: 'Install', level: 2 }, '## Install'],
    [{ heading: 'A, b = c', level: 1 }, '# A, b = c'],
    ['Install', 'Install'],
  ])('writes %j as %j, which ParseSelect reads back', (select, raw) => {
    expect(formatSelect(select)).toBe(raw);
    expect(parseSelect(raw)).toEqual({ select });
  });

  it.each([
    [{ heading: 'Install' }],
    [{ heading: 'Install', level: 7 }],
    [{ heading: 'Install', level: 2, extra: 1 }],
    [{ level: 2 }],
    [['Install']],
    [null],
    [3],
  ])('has no Shorthand for %j', (select) => {
    expect(formatSelect(select as never)).toBeUndefined();
  });

  it('is a member of the plugin', () => {
    expect(plugin.formatSelect).toBe(formatSelect);
  });
});

describe('§4.1 ParseSelect', () => {
  it.each([
    ['Install', 'Install'],
    ['Q&A, part 2 = 3', 'Q&A, part 2 = 3'],
    ['#tag', '#tag'],
    ['#', '#'],
    ['a # b', 'a # b'],
    ['## Install', { heading: 'Install', level: 2 }],
    ['#\tInstall', { heading: 'Install', level: 1 }],
    ['###### Six', { heading: 'Six', level: 6 }],
    ['##   Install  ', { heading: 'Install', level: 2 }],
    ['## # x', { heading: '# x', level: 2 }],
  ])('reads %j as %j', (raw, select) => {
    expect(parseSelect(raw)).toEqual({ select });
  });

  it.each([['####### Seven'], ['## '], ['#\t \t']])('refuses %j with a code', (raw) => {
    const [found, ...rest] = parseSelect(raw).diagnostics ?? [];
    expect(rest).toEqual([]);
    expect(found).toMatchObject({ severity: 'error', code: 'invalid-selector' });
    expect(found!.message).not.toMatch(/\p{Cc}/u);
  });

  it('reads a long run of # and of blanks in linear time', () => {
    expect(parseSelect('#'.repeat(200_000))).toEqual({ select: '#'.repeat(200_000) });
    expect(parseSelect(`# ${' '.repeat(200_000)}a`)).toMatchObject({ select: { level: 1 } });
  });

  it('gives the plugin a schema for the String and the object forms', () => {
    expect(plugin.meta.schema).toMatchObject({ type: ['string', 'object'] });
    expect(plugin.parseSelect).toBe(parseSelect);
  });
});
