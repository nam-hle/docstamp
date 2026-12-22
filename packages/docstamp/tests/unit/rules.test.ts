import { describe, expect, it } from 'vitest';
import { readConfig } from '../../src/config/read-config.ts';
import { Raised } from '../../src/core/diagnostics.ts';
import { expandRules } from '../../src/engine/rules.ts';
import {
  matchTemplate,
  parseTemplate,
  placeholdersOf,
  substitute,
  type Template,
} from '../../src/pattern/rule.ts';
import { inMemory } from '../helpers/memory-fs.ts';

const template = (key: string): Template => {
  const parsed = parseTemplate(key);
  if (typeof parsed === 'string') throw new Error(parsed);
  return parsed;
};

const bindingsOf = (key: string, path: string) => {
  const found = matchTemplate(template(key), path);
  return found === null ? null : Object.fromEntries(found);
};

const diagnosticsOf = (yaml: string) => {
  try {
    readConfig(...inMemory({ 'docstamp.yaml': yaml }));
  } catch (e) {
    if (e instanceof Raised) return e.diagnostics.map((d) => [d.code, d.subject]);
    throw e;
  }
  return [];
};

describe('§9.7.1 Syntax', () => {
  it('accepts literals and captures', () => {
    expect(typeof parseTemplate('docs/de/{path}.md')).toBe('object');
    expect(typeof parseTemplate('src/{dir}/{name}.test.ts')).toBe('object');
    expect(typeof parseTemplate('{a}/x/{b}')).toBe('object');
  });

  it.each([
    ['docs/de/guide.md', 'no capture'],
    ['docs/{a}{b}.md', 'adjacent captures'],
    ['docs/{a}/{a}.md', 'a repeated name'],
    ['docs/{Path}.md', 'an upper case name'],
    ['docs/{}.md', 'an empty name'],
    ['docs/{path.md', 'an unclosed capture'],
    ['docs/*/{path}.md', 'a glob star'],
    ['docs/{a,b}/{path}.md', 'an alternation'],
    ['docs/[x]/{path}.md', 'a class'],
    ['/docs/{path}', 'a leading slash'],
    ['docs/{path}/', 'a trailing slash'],
    ['docs//{path}', 'an empty segment'],
    ['../{path}', 'a dot dot segment'],
    ['docs/{path}\\', 'a trailing backslash'],
  ])('refuses %s (%s)', (key) => {
    expect(typeof parseTemplate(key)).toBe('string');
  });

  it('writes a literal brace or star with a backslash', () => {
    expect(bindingsOf('a\\{b\\}/{x}', 'a{b}/c')).toEqual({ x: 'c' });
    expect(bindingsOf('a\\*/{x}', 'a*/c')).toEqual({ x: 'c' });
  });

  it('reads a placeholder only where a name is in braces and no escape precedes it', () => {
    expect(placeholdersOf('docs/en/{path}.md')).toEqual(['path']);
    expect(placeholdersOf('{a}/{b}/{a}')).toEqual(['a', 'b', 'a']);
    expect(placeholdersOf('docs/\\{path\\}.md')).toEqual([]);
    expect(placeholdersOf('src/{a,b}/x')).toEqual([]);
  });
});

describe('§9.7.2 Matching', () => {
  it('a capture spans slashes', () => {
    expect(bindingsOf('docs/de/{path}.md', 'docs/de/guide/install.md')).toEqual({
      path: 'guide/install',
    });
  });

  it('is anchored at both ends and case-sensitive, with no directory semantics', () => {
    expect(bindingsOf('docs/de/{path}.md', 'docs/de/guide.md.bak')).toBeNull();
    expect(bindingsOf('docs/de/{path}.md', 'x/docs/de/guide.md')).toBeNull();
    expect(bindingsOf('docs/de/{path}.md', 'docs/DE/guide.md')).toBeNull();
    expect(bindingsOf('docs/de/{path}', 'docs/de')).toBeNull();
  });

  it('a capture is not empty', () => {
    expect(bindingsOf('docs/de/{path}.md', 'docs/de/.md')).toBeNull();
  });

  it('binds the first capture shortest, then the next', () => {
    expect(bindingsOf('{a}-{b}', 'x-y-z')).toEqual({ a: 'x', b: 'y-z' });
    expect(bindingsOf('{dir}/{name}.md', 'a/b/c.md')).toEqual({ dir: 'a', name: 'b/c' });
  });

  it('treats the regular expression characters of a literal as themselves', () => {
    expect(bindingsOf('a.b+c(d)/{x}', 'a.b+c(d)/z')).toEqual({ x: 'z' });
    expect(bindingsOf('a.b/{x}', 'axb/z')).toBeNull();
  });
});

describe('§9.7.3 Substitution', () => {
  const bindings = new Map([['path', 'guide/install']]);

  it('replaces each placeholder', () => {
    expect(substitute('docs/en/{path}.md', bindings)).toBe('docs/en/guide/install.md');
    expect(substitute('{path}/{path}', bindings)).toBe('guide/install/guide/install');
  });

  it('keeps an escape of the text as it is', () => {
    expect(substitute('a\\{path\\}/{path}', bindings)).toBe('a\\{path\\}/guide/install');
  });

  it('escapes what a pattern or a shorthand would read in the bound text', () => {
    const odd = new Map([['path', '!a*b?[c]{d,e}:f\\g']]);
    expect(substitute('{path}', odd)).toBe('\\!a\\*b\\?\\[c\\]\\{d\\,e\\}\\:f\\\\g');
  });
});

describe('§9.7.4 Reading', () => {
  const head = 'version: 2\nfiles: {}\nrules:\n';

  it('reads a rule, with use and note', () => {
    const { config } = readConfig(
      ...inMemory({
        'docstamp.yaml':
          'version: 2\npresets:\n  p: [a.md]\nfiles: {}\nrules:\n' +
          '  "docs/de/{path}.md":\n    dependencies: ["docs/en/{path}.md"]\n    use: [p]\n' +
          '    except: ["docs/de/common/**"]\n' +
          '    note: Update the translation.\n',
      }),
    );
    expect(config.rules).toEqual([
      {
        key: 'docs/de/{path}.md',
        dependencies: ['docs/en/{path}.md'],
        except: ['docs/de/common/**'],
        use: ['p'],
        note: 'Update the translation.',
      },
    ]);
  });

  it('sorts the rules by the path order of their templates', () => {
    const yaml = `${head}  "b/{x}":\n    dependencies: ["a/{x}"]\n  "a/{x}":\n    dependencies: ["c/{x}"]\n`;
    const { config } = readConfig(...inMemory({ 'docstamp.yaml': yaml }));
    expect(config.rules.map((r) => r.key)).toEqual(['a/{x}', 'b/{x}']);
  });

  it.each([
    ['rules: [a]', [['E_CONFIG', 'rules']]],
    ['rules:\n  "docs/de/x.md":\n    dependencies: [a]', [['E_CONFIG', 'rules.docs/de/x.md']]],
    ['rules:\n  "d/{p}":\n    dependencies: []', [['E_CONFIG', 'rules.d/{p}']]],
    ['rules:\n  "d/{p}": [a]', [['E_CONFIG', 'rules.d/{p}']]],
    ['rules:\n  "d/{p}":\n    dependencies: ["a/{q}"]', [['E_CONFIG', 'rules.d/{p}']]],
    ['rules:\n  "d/{p}":\n    dependencies: ["a/{p}.md:x"]', [['E_CONFIG', 'rules.d/{p}']]],
    ['rules:\n  "d/{p}":\n    dependencies: ["a/[{p}"]', [['E_PATTERN', 'a/[{p}']]],
    ['rules:\n  "d/{p}":\n    dependencies: [a]\n    use: []', [['E_CONFIG', 'rules.d/{p}']]],
    ['rules:\n  "d/{p}":\n    dependencies: [a]\n    note: ""', [['E_CONFIG', 'rules.d/{p}']]],
    ['rules:\n  "d/{p}":\n    dependencies: [a]\n    note: "a\\nb"', [['E_CONFIG', 'rules.d/{p}']]],
    ['rules:\n  "d/{p}":\n    dependencies: [a]\n    except: x', [['E_CONFIG', 'rules.d/{p}']]],
    [
      'rules:\n  "d/{p}":\n    dependencies: [a]\n    except: ["!d/x"]',
      [['E_CONFIG', 'rules.d/{p}']],
    ],
    [
      'rules:\n  "d/{p}":\n    dependencies: [a]\n    except: ["d/x.md:y"]',
      [['E_CONFIG', 'rules.d/{p}']],
    ],
    ['rules:\n  "d/{p}":\n    dependencies: [a]\n    except: ["d/[x"]', [['E_PATTERN', 'd/[x']]],
    ['rules:\n  "d/{p}":\n    dependencies: [a]\n    except: ["d/{p}"]', [['E_PATTERN', 'd/{p}']]],
    [
      'rules:\n  "d/{p}":\n    dependencies: [a]\n    nots: x',
      [['E_UNKNOWN_KEY', 'rules.d/{p}.nots']],
    ],
  ])('refuses %s', (rules, expected) => {
    expect(diagnosticsOf(`version: 2\nfiles: {}\n${rules}\n`)).toEqual(expected);
  });

  it('an empty use is accepted where default presets exist', () => {
    const yaml =
      'version: 2\npresets:\n  p: [a.md]\ndefault-presets: [p]\nfiles: {}\n' +
      'rules:\n  "d/{p}":\n    dependencies: [a]\n    use: []\n';
    expect(diagnosticsOf(yaml)).toEqual([]);
  });

  it('is an unknown key of a Configuration file that mistypes it', () => {
    expect(diagnosticsOf('version: 2\nfiles: {}\nrule: {}\n')).toEqual([['E_UNKNOWN_KEY', 'rule']]);
  });
});

describe('§9.7.5 Expansion', () => {
  const rules = [
    { key: 'docs/de/{path}.md', dependencies: ['docs/en/{path}.md'], except: [], note: 'n' },
  ];

  it('makes a Declaration for each file that fits, in path order, with the substitution', () => {
    const paths = ['docs/de/b/c.md', 'docs/de/a.md', 'docs/en/a.md', 'other.md'].sort();
    expect(expandRules(rules, paths).declarations).toEqual([
      {
        file: 'docs/de/a.md',
        dependencies: ['docs/en/a.md'],
        rule: 'docs/de/{path}.md',
        note: 'n',
      },
      {
        file: 'docs/de/b/c.md',
        dependencies: ['docs/en/b/c.md'],
        rule: 'docs/de/{path}.md',
        note: 'n',
      },
    ]);
  });

  it('carries use and leaves out an absent note', () => {
    const { declarations: made } = expandRules(
      [{ key: 'a/{x}', dependencies: ['b/{x}'], except: [], use: ['p'] }],
      ['a/1'],
    );
    expect(made).toEqual([{ file: 'a/1', dependencies: ['b/1'], use: ['p'], rule: 'a/{x}' }]);
  });

  it('skips the files an except pattern selects, and does not read their dependencies', () => {
    const { declarations, warnings } = expandRules(
      [{ key: 'de/{p}.md', dependencies: ['en/{p}.md'], except: ['de/common/**', 'de/a.md'] }],
      ['de/a.md', 'de/b.md', 'de/common/n.md'],
    );
    expect(declarations.map((d) => d.file)).toEqual(['de/b.md']);
    expect(warnings).toEqual([]);
  });

  it('warns W_EMPTY_EXCLUSION, globally, for an except that spares no file the rule fits', () => {
    const { declarations, warnings } = expandRules(
      [{ key: 'de/{p}.md', dependencies: ['en/{p}.md'], except: ['de/common/**', 'x/**'] }],
      ['de/a.md', 'x/b.md'],
    );
    expect(declarations.map((d) => d.file)).toEqual(['de/a.md']);
    expect(warnings.map((w) => [w.code, w.file, w.subject])).toEqual([
      ['W_EMPTY_EXCLUSION', '', 'de/common/**'],
      ['W_EMPTY_EXCLUSION', '', 'x/**'],
    ]);
  });

  it('raises no except warning for a rule that fits no file, only W_EMPTY_RULE', () => {
    const { warnings } = expandRules(
      [{ key: 'de/{p}.md', dependencies: ['en/{p}.md'], except: ['de/common/**'] }],
      ['en/a.md'],
    );
    expect(warnings.map((w) => w.code)).toEqual(['W_EMPTY_RULE']);
  });

  it('warns W_EMPTY_RULE for each rule that fits no file, and declares nothing for it', () => {
    const none = [
      { key: 'x/{a}', dependencies: ['y/{a}'], except: [] },
      { key: 'docs/de/{path}.md', dependencies: ['d'], except: [] },
      { key: 'z/{a}', dependencies: ['y/{a}'], except: [] },
    ];
    const { declarations, warnings } = expandRules(none, ['docs/de/a.md']);
    expect(declarations.map((d) => d.file)).toEqual(['docs/de/a.md']);
    expect(warnings.map((d) => [d.code, d.severity, d.file, d.subject])).toEqual([
      ['W_EMPTY_RULE', 'warning', '', 'x/{a}'],
      ['W_EMPTY_RULE', 'warning', '', 'z/{a}'],
    ]);
  });
});
