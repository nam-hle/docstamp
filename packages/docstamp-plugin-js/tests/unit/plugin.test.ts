import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { formatSelect } from '../../src/format-select.ts';
import { parseSelect } from '../../src/parse-select.ts';
import plugin from '../../src/index.ts';

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

const extract = (text: string, select: unknown, path = 'file.ts'): string[] =>
  (plugin.extract({ path, text, select: select as never }).parts ?? []).map((part) =>
    sha(part.content),
  );

// the message of the first error the plugin reports, if any
const errorOf = (text: string, select: unknown, path = 'file.ts'): string | undefined => {
  const [first] = plugin.extract({ path, text, select: select as never }).diagnostics ?? [];
  return first?.severity === 'error' ? first.message : undefined;
};

// how many declarations a selector matches: one part, or the count an ambiguity error names
const matches = (text: string, select: unknown): number => {
  if (extract(text, select).length === 1) return 1;
  return Number(/matches (\d+) declarations/u.exec(errorOf(text, select) ?? '')?.[1] ?? 0);
};

// The expected Shape: the statement text with the given bodies removed, written out by hand.
const without = (text: string, ...bodies: string[]): string =>
  bodies.reduce((rest, body) => rest.replace(body, ''), text);

const FN = 'export function abc(a: string): number {\n  return a.length;\n}';
const FN_BODY = '{\n  return a.length;\n}';

describe('§3 The Plugin', () => {
  it('registers for JavaScript and TypeScript files', () => {
    expect(plugin.name).toBe('docstamp-plugin-js');
    expect(plugin.apiVersion).toBe(1);
    expect(plugin.files).toEqual([
      '**/*.js',
      '**/*.mjs',
      '**/*.cjs',
      '**/*.jsx',
      '**/*.ts',
      '**/*.mts',
      '**/*.cts',
      '**/*.tsx',
    ]);
  });
});

describe('§4 Selector', () => {
  it('takes a name, or an object with name and an optional kind and part', () => {
    const expected = [sha(without(FN, FN_BODY))];
    expect(extract(FN, 'abc')).toEqual(expected);
    expect(extract(FN, { name: 'abc' })).toEqual(expected);
    expect(extract(FN, { name: 'abc', kind: 'function' })).toEqual(expected);
    expect(extract(FN, { name: 'abc', part: 'shape' })).toEqual(expected);
  });

  it('removes leading and trailing blanks from the name', () => {
    expect(extract(FN, ' \tabc \t')).toEqual(extract(FN, 'abc'));
  });

  it('filters by kind', () => {
    expect(extract(FN, { name: 'abc', kind: 'class' })).toEqual([]);
  });

  it.each([
    ['a number', 42],
    ['null', null],
    ['a list', ['abc']],
    ['an empty string', ''],
    ['blanks', ' \t '],
    ['an object without name', {}],
    ['an empty name', { name: '' }],
    ['a name that is not a string', { name: 3 }],
    ['an unknown key', { name: 'abc', extra: 1 }],
    ['an unknown kind', { name: 'abc', kind: 'method' }],
    ['a kind that is not a string', { name: 'abc', kind: 1 }],
    ['an unknown part', { name: 'abc', part: 'body' }],
  ])('raises for %s', (_, select) => {
    expect(errorOf(FN, select)).toBeDefined();
  });
});

describe('§5 Parsing', () => {
  it('reads TypeScript in .ts, .mts, .cts and .tsx files', () => {
    for (const path of ['a.ts', 'a.mts', 'a.cts', 'a.tsx']) {
      expect(extract('export interface I { x: number }', 'I', path)).toHaveLength(1);
    }
  });

  it('reads JSX in .js, .jsx and .tsx files, but not in .ts files', () => {
    const jsx = 'export const A = () => <div />;';
    for (const path of ['a.js', 'a.jsx', 'a.tsx']) expect(extract(jsx, 'A', path)).toHaveLength(1);
    expect(errorOf(jsx, 'A', 'a.ts')).toBeDefined();
  });

  it('reads an angle-bracket type assertion in a .ts file', () => {
    expect(extract('export const a = <string>b;', 'a', 'a.ts')).toHaveLength(1);
  });

  it('does not read TypeScript in a .js file', () => {
    expect(errorOf('export interface I { x: number }', 'I', 'a.js')).toBeDefined();
  });

  it('reads CommonJS and ES modules alike', () => {
    expect(extract('const a = 1;\nmodule.exports = { a };\n', 'a', 'a.cjs')).toHaveLength(1);
    expect(extract('export const a = 1;\n', 'a', 'a.mjs')).toHaveLength(1);
  });

  it('reads a hashbang line and decorators', () => {
    expect(extract('#!/usr/bin/env node\nexport const a = 1;\n', 'a', 'a.js')).toHaveLength(1);
    expect(extract('@dec() export class A {}', 'A')).toHaveLength(1);
  });

  it('reads a file that starts with a byte order mark', () => {
    expect(extract(`﻿${FN}`, 'abc')).toEqual(extract(FN, 'abc'));
  });

  it('finds an ambient variable and a qualified namespace', () => {
    expect(extract('declare const x: number;', 'x')).toEqual([sha('declare const x: number;')]);
    expect(extract('namespace A.B { export const c = 1; }', 'A')).toHaveLength(1);
    expect(extract('namespace A.B { export const c = 1; }', 'A.B')).toEqual([]);
  });

  it('finds no declaration in an export default of an expression', () => {
    expect(extract('const a = 1;\nexport default a;\n', 'default')).toEqual([]);
    expect(extract('export default 42;\n', 'default')).toEqual([]);
  });

  it('raises for a file that does not parse', () => {
    expect(errorOf('export function (', 'a')).toBeDefined();
  });

  it('gives the same hashes for CR LF text as for LF text', () => {
    expect(extract(FN.replaceAll('\n', '\r\n'), 'abc')).toEqual(extract(FN, 'abc'));
  });
});

describe('§6.1 Declarations', () => {
  const TEXT = [
    'export function fn(a: string): void {}',
    'class Cls {}',
    'interface Iface { x: number }',
    'type Alias<T> = { a: T };',
    'enum Color { Red, Green }',
    'const value = 1;',
    'namespace Space { export const z = 1; }',
    "declare module 'external' { export const q: number; }",
  ].join('\n');

  it.each([
    ['fn', 'function'],
    ['Cls', 'class'],
    ['Iface', 'interface'],
    ['Alias', 'type'],
    ['Color', 'enum'],
    ['value', 'variable'],
    ['Space', 'namespace'],
    ['external', 'namespace'],
  ])('finds %s as a %s', (name, kind) => {
    expect(extract(TEXT, { name, kind })).toHaveLength(1);
    expect(extract(TEXT, name)).toHaveLength(1);
  });

  it('finds an exported declaration, with its export keyword in the statement', () => {
    expect(extract('export const a = 1;', 'a')).toEqual([sha('export const a = 1;')]);
    expect(extract('const a = 1;', 'a')).toEqual([sha('const a = 1;')]);
  });

  it('names an anonymous default export default, and a named one by its identifier', () => {
    expect(extract('export default function () {}', 'default')).toHaveLength(1);
    expect(extract('export default class {}', 'default')).toHaveLength(1);
    expect(extract('export default function named() {}', 'named')).toHaveLength(1);
    expect(extract('export default function named() {}', 'default')).toEqual([]);
  });

  it('gives a declaration per declarator, and none for a destructuring pattern', () => {
    const text = 'export const k = 1, l = 2;';
    expect(extract(text, 'k')).toEqual([sha(text)]);
    expect(extract(text, 'l')).toEqual([sha(text)]);
    expect(extract('const { a, b } = obj;', 'a')).toEqual([]);
  });

  it('finds no declaration in an export list, a re-export or an expression', () => {
    const text = "const a = 1;\nexport { a as b };\nexport * from './x';\ncall();\n";
    expect(extract(text, 'b')).toEqual([]);
    expect(extract(text, 'call')).toEqual([]);
  });

  it('takes a constant arrow function for a variable, not a function', () => {
    const text = 'export const f = (a: number): string => String(a);';
    expect(extract(text, { name: 'f', kind: 'function' })).toEqual([]);
    expect(extract(text, { name: 'f', kind: 'variable' })).toHaveLength(1);
  });

  it('does not select a declaration that is not at the top level', () => {
    expect(extract('function outer() { function inner() {} }', 'inner')).toEqual([]);
    expect(extract('if (x) { var y = 1; }', 'y')).toEqual([]);
  });

  it('returns one match per kind when a name is shared, so a kind picks one', () => {
    const text = 'function abc() {}\ninterface abc { x: number }\n';
    expect(matches(text, 'abc')).toBe(2);
    expect(extract(text, { name: 'abc', kind: 'function' })).toEqual([sha('function abc() ')]);
    expect(extract(text, { name: 'abc', kind: 'interface' })).toEqual([
      sha('interface abc { x: number }'),
    ]);
  });
});

describe('§6.2 Groups', () => {
  const OVERLOADED = [
    'export function abc(a: string): void;',
    'export function abc(a: number): void;',
    'export function abc(a: unknown) {',
    '  return a;',
    '}',
  ].join('\n');

  it('takes the overload signatures and the implementation for one match', () => {
    expect(extract(OVERLOADED, 'abc')).toHaveLength(1);
  });

  it('keeps functions of one name that are not adjacent as separate matches', () => {
    const text = 'function a(): void;\nconst x = 1;\nfunction a() {}\n';
    expect(matches(text, 'a')).toBe(2);
    // a statement that declares nothing between them still separates them
    const between = 'function a(): void;\ncall();\nfunction a() {}\n';
    expect(matches(between, 'a')).toBe(2);
  });

  it('keeps two implementations as separate matches', () => {
    expect(matches('function a() {}\nfunction a() {}\n', 'a')).toBe(2);
  });

  it('keeps merged interfaces as separate matches', () => {
    expect(matches('interface A { x: 1 }\ninterface A { y: 2 }\n', 'A')).toBe(2);
  });

  it('groups ambient overloads', () => {
    expect(
      extract('declare function d(a: string): void;\ndeclare function d(a: number): void;\n', 'd'),
    ).toHaveLength(1);
  });
});

describe('§7.2 Shape', () => {
  it('removes the body of a function', () => {
    expect(extract(FN, 'abc')).toEqual([sha(without(FN, FN_BODY))]);
  });

  it('keeps the hash for a changed body, and changes it for a changed signature', () => {
    const base = extract(FN, 'abc');
    expect(extract(FN.replace('return a.length;', 'return 0;'), 'abc')).toEqual(base);
    expect(extract(FN.replace('a: string', 'a: number'), 'abc')).not.toEqual(base);
    expect(extract(FN.replace('): number', '): bigint'), 'abc')).not.toEqual(base);
    expect(extract(FN.replace('(a:', '(b:'), 'abc')).not.toEqual(base);
    expect(extract(FN.replace('export ', ''), 'abc')).not.toEqual(base);
    expect(extract(FN.replace('function', 'async function'), 'abc')).not.toEqual(base);
  });

  it('shapes every signature of an overloaded function and its implementation', () => {
    const text =
      'function a(x: string): void;\nfunction a(x: number): void;\nfunction a(x: any) { body(); }';
    expect(extract(text, 'a')).toEqual([
      sha('function a(x: string): void;\nfunction a(x: number): void;\nfunction a(x: any) '),
    ]);
  });

  describe('a class', () => {
    const CLASS = [
      'export class Foo<T> extends Bar implements Baz {',
      '  private x: number = 1;',
      '  static s = 2;',
      '  constructor(public y: string) {',
      '    super();',
      '  }',
      '  get v(): number {',
      '    return 1;',
      '  }',
      '  m(a: string): number {',
      '    return 2;',
      '  }',
      '  static { init(); }',
      '}',
    ].join('\n');
    const BODIES = [
      '{\n    super();\n  }',
      '{\n    return 1;\n  }',
      '{\n    return 2;\n  }',
      '{ init(); }',
    ];

    it('removes the bodies of its constructor, accessors, methods and static blocks', () => {
      expect(extract(CLASS, 'Foo')).toEqual([sha(without(CLASS, ...BODIES))]);
    });

    it('keeps the hash for a changed method body', () => {
      expect(extract(CLASS.replace('return 2;', 'return 3;'), 'Foo')).toEqual(
        extract(CLASS, 'Foo'),
      );
    });

    it.each([
      ['a method signature', 'm(a: string): number', 'm(a: number): number'],
      ['a property type', 'x: number = 1', 'x: string = 1'],
      ['a property initializer', 'static s = 2', 'static s = 3'],
      ['a modifier', 'private x', 'protected x'],
      ['a parameter property', 'public y', 'private y'],
      ['the heritage', 'extends Bar', 'extends Qux'],
      ['a type parameter', 'Foo<T>', 'Foo<T, U>'],
    ])('changes the hash for %s', (_, from, to) => {
      expect(extract(CLASS.replace(from, to), 'Foo')).not.toEqual(extract(CLASS, 'Foo'));
    });

    it('changes the hash for an added member and a decorator', () => {
      const base = extract(CLASS, 'Foo');
      expect(
        extract(CLASS.replace('  static s = 2;', '  static s = 2;\n  extra = 1;'), 'Foo'),
      ).not.toEqual(base);
      expect(extract(`@dec() ${CLASS}`, 'Foo')).not.toEqual(base);
    });
  });

  describe('a variable', () => {
    it('removes the body of an arrow function, block or expression', () => {
      const expression = 'export const f = (a: number): string => String(a);';
      expect(extract(expression, 'f')).toEqual([sha(without(expression, 'String(a)'))]);
      const block = 'export const g = async (a: number) => {\n  return a;\n};';
      expect(extract(block, 'g')).toEqual([sha(without(block, '{\n  return a;\n}'))]);
    });

    it('removes the body of a function expression', () => {
      const text = 'export const g = function (a: number) {\n  return a;\n};';
      expect(extract(text, 'g')).toEqual([sha(without(text, '{\n  return a;\n}'))]);
    });

    it('keeps the hash for a changed function body and changes it for a changed signature', () => {
      const text = 'export const f = (a: number): string => String(a);';
      const base = extract(text, 'f');
      expect(extract(text.replace('String(a)', 'a.toFixed()'), 'f')).toEqual(base);
      expect(extract(text.replace('a: number', 'a: string'), 'f')).not.toEqual(base);
    });

    it('keeps the initializer of a constant that is not a function', () => {
      const text = 'export const VERSION = "1.0";';
      expect(extract(text, 'VERSION')).toEqual([sha(text)]);
      expect(extract(text.replace('1.0', '2.0'), 'VERSION')).not.toEqual(extract(text, 'VERSION'));
    });

    it('keeps a function nested in another expression', () => {
      const text = 'export const x = wrap(() => 1);';
      expect(extract(text, 'x')).toEqual([sha(text)]);
    });
  });

  it('is the whole text of an interface, a type, an enum and a namespace', () => {
    for (const text of [
      'export interface I { x: number; y(): void }',
      'export type T = { a: string } | null;',
      'export enum E { A = 1, B = "b" }',
      'export namespace N { export function f() { return 1; } }',
    ]) {
      const name = /(?:interface|type|enum|namespace) (\w+)/u.exec(text)![1]!;
      expect(extract(text, name)).toEqual([sha(text)]);
    }
  });

  it('leaves out the comments above and after the statement, and keeps those inside it', () => {
    const base = extract(FN, 'abc');
    expect(extract(`/** about */\n${FN}\n// after\n`, 'abc')).toEqual(base);
    expect(extract(FN.replace('(a: string)', '(a: string /* in */)'), 'abc')).not.toEqual(base);
  });
});

describe('§7.1 Source', () => {
  const source = (text: string, name = 'abc') => extract(text, { name, part: 'source' });

  it('is the text of the statement, body included', () => {
    expect(source(FN)).toEqual([sha(FN)]);
  });

  it('changes for a changed body', () => {
    expect(source(FN.replace('return a.length;', 'return 0;'))).not.toEqual(source(FN));
  });

  it('spans from the first overload to the implementation', () => {
    const text = 'function a(x: string): void;\n// between\nfunction a(x: any) { body(); }';
    expect(source(text, 'a')).toEqual([sha(text)]);
  });

  it('leaves out the comment above the statement', () => {
    expect(source(`/** about */\n${FN}`)).toEqual([sha(FN)]);
  });
});

describe('§8 Extract', () => {
  it('returns no part when nothing matches', () => {
    expect(extract(FN, 'missing')).toEqual([]);
    expect(extract('', 'abc')).toEqual([]);
  });

  it('returns lower-case hexadecimal SHA-256 digests', () => {
    expect(extract(FN, 'abc')[0]).toMatch(/^[0-9a-f]{64}$/u);
  });

  it('keeps the hash for an edit elsewhere in the file', () => {
    const base = extract(FN, 'abc');
    expect(extract(`const other = 1;\n${FN}\nexport class Z {}\n`, 'abc')).toEqual(base);
  });
});

describe('§8 Extract: focus and lines', () => {
  const part = (text: string, select: unknown) =>
    plugin.extract({ path: 'file.ts', text, select: select as never }).parts?.[0];
  const TEXT =
    'import x from "y";\n\nexport function abc(a: string): number {\n  return a.length;\n}\n\n' +
    'export interface Box {\n  size: number;\n}\n';

  it('names the declaration and its part, and gives its lines', () => {
    expect(part(TEXT, 'abc')).toMatchObject({
      focus: 'function abc (shape)',
      lines: { start: 3, end: 5 },
    });
    expect(part(TEXT, 'Box')).toMatchObject({
      focus: 'interface Box (shape)',
      lines: { start: 7, end: 9 },
    });
  });

  it('says source when the part is source', () => {
    expect(part(TEXT, { name: 'abc', part: 'source' })?.focus).toBe('function abc (source)');
  });

  it('gives one range from the first overload to the end of the implementation', () => {
    const text =
      'export function f(a: string): string;\nexport function f(a: number): number;\n' +
      'export function f(a: any): any {\n  return a;\n}\n';
    expect(part(text, 'f')).toMatchObject({
      focus: 'function f (shape)',
      lines: { start: 1, end: 5 },
    });
  });

  it('counts the same lines for CR LF text', () => {
    expect(part(TEXT.replaceAll('\n', '\r\n'), 'Box')?.lines).toEqual({ start: 7, end: 9 });
  });

  it('returns no part and one warning when nothing matches', () => {
    const result = plugin.extract({ path: 'file.ts', text: TEXT, select: 'Missing' });
    expect(result.parts).toBeUndefined();
    expect(result.diagnostics).toMatchObject([
      { severity: 'warning', code: 'declaration-not-found' },
    ]);
  });
});

describe('§8.2 NotFound', () => {
  const hint = (text: string, select: unknown): string | undefined =>
    plugin.extract({ path: 'a.ts', text, select: select as never }).diagnostics?.[0]?.message;
  const FUNCTIONS = 'function foo() {}\nfunction bar() {}\n';

  it('says the file has no declarations', () => {
    expect(hint('const { a } = b;\n', 'x')).toBe(
      'No declaration named "x"; the file has no declarations.',
    );
  });

  it('names the declarations of the same name when only the kind is wrong', () => {
    expect(hint(FUNCTIONS, { name: 'bar', kind: 'class' })).toBe(
      'No class named "bar"; the file declares function bar (line 2); correct the kind.',
    );
  });

  it('names the nearest names, by distance then line', () => {
    expect(hint(`${FUNCTIONS}class baz {}\n`, 'Bar')).toBe(
      'No declaration named "Bar"; nearest: function bar (line 2), class baz (line 3).',
    );
  });

  it('lists the first 10 declarations when none is near, and counts the rest', () => {
    const text = Array.from(
      { length: 12 },
      (_, i) => `function name${'x'.repeat(i + 8)}() {}`,
    ).join('\n');
    const message = hint(text, 'q')!;
    expect(message).toContain('the file declares: function namexxxxxxxx (line 1)');
    expect(message).toMatch(/, and 2 more\.$/u);
  });

  it('holds no path and one line', () => {
    expect(hint(FUNCTIONS, 'nope')).not.toContain('a.ts');
    expect(hint(FUNCTIONS, 'nope')).not.toMatch(/\p{Cc}/u);
  });
});

describe('§8 Extract: a selector that selects two groups', () => {
  const both = 'class A {}\nfunction abc() {}\ninterface abc { x: 1 }\n';

  it('is an error naming the kind and the line of each, and says to add a kind', () => {
    const message = errorOf(both, 'abc');
    expect(message).toContain('function at line 2, interface at line 3');
    expect(message).toContain('kind');
  });

  it('is not an error once a kind picks one', () => {
    expect(errorOf(both, { name: 'abc', kind: 'function' })).toBeUndefined();
  });
});

describe('§4 Selector: errors and a file that does not parse', () => {
  it('names the accepted forms for a selector that is not valid', () => {
    expect(errorOf(FN, 3)).toContain('{ name, kind, part }');
  });

  it('names the file, not the parser, for a file that does not parse', () => {
    const message = errorOf('export function (', 'a', 'broken.ts');
    expect(message).toContain('broken.ts');
    expect(message).toContain('could not be parsed');
  });
});

describe('§8.1 ValidateSelect and codes', () => {
  it.each(['abc', { name: 'abc', kind: 'function', part: 'source' }])('accepts %j', (select) => {
    expect(plugin.validateSelect(select as never)).toEqual({});
  });

  it.each(['', 3, { name: 'a', kind: 'nope' }, { name: 'a', part: 'x' }])(
    'rejects %j',
    (select) => {
      const result = plugin.validateSelect(select as never);
      expect(result.diagnostics).toMatchObject([{ severity: 'error', code: 'invalid-selector' }]);
    },
  );

  const codeOf = (text: string, select: unknown): string | undefined =>
    plugin.extract({ path: 'a.ts', text, select: select as never }).diagnostics?.[0]?.code;

  it('gives a code to each error of Extract', () => {
    expect(codeOf('export const a = 1;', '')).toBe('invalid-selector');
    expect(codeOf('export const = ;;{', 'a')).toBe('unparsable-file');
    expect(codeOf('function abc() {}\ninterface abc { x: 1 }\n', 'abc')).toBe('ambiguous-name');
  });
});

describe('§4 Selector: a long run of blanks', () => {
  const tabs = '\t'.repeat(200_000);

  it('is trimmed in linear time and rejected when it is all blanks', () => {
    expect(plugin.validateSelect(tabs as never).diagnostics).toHaveLength(1);
    expect(plugin.validateSelect(`${tabs}a${tabs}x${tabs}` as never)).toEqual({});
    expect(plugin.validateSelect(`${tabs}!` as never)).toEqual({});
  });
});

describe('§4.2 FormatSelect', () => {
  it.each([
    [{ member: 'toolbar.publish', name: 'en' }, 'name=en,member=toolbar.publish'],
    [{ part: 'source', kind: 'interface', name: 'User' }, 'name=User,kind=interface,part=source'],
    [{ name: 'a,b=c\\d' }, 'name=a\\,b\\=c\\\\d'],
    ['createUser', 'createUser'],
    ['a,b=c\\d', 'a\\,b\\=c\\\\d'],
  ])('writes %j as %j, which ParseSelect reads back', (select, raw) => {
    expect(formatSelect(select)).toBe(raw);
    expect(parseSelect(raw)).toEqual({ select });
  });

  it.each([[''], [{}], [{ name: 'a', other: 'b' }], [{ name: 1 }], [['a']], [null], [true]])(
    'has no Shorthand for %j',
    (select) => {
      expect(formatSelect(select as never)).toBeUndefined();
    },
  );

  it('is a member of the plugin', () => {
    expect(plugin.formatSelect).toBe(formatSelect);
  });
});

describe('§4.1 ParseSelect', () => {
  it.each([
    ['createUser', 'createUser'],
    ['a\\,b', 'a,b'],
    ['a\\=b', 'a=b'],
    ['a\\\\b', 'a\\b'],
    ['a\\b', 'a\\b'],
    ['name=createUser', { name: 'createUser' }],
    ['kind=interface,name=User', { kind: 'interface', name: 'User' }],
    [
      'name=createUser,part=source,kind=function',
      {
        name: 'createUser',
        part: 'source',
        kind: 'function',
      },
    ],
    ['name=a\\,b\\=c\\\\', { name: 'a,b=c\\' }],
    ['name=a=b', { name: 'a=b' }],
    ['kind=nonsense,name=x', { kind: 'nonsense', name: 'x' }],
  ])('reads %j as %j', (raw, select) => {
    expect(parseSelect(raw)).toEqual({ select });
  });

  it.each([
    [''],
    ['a,b'],
    ['name=a,b'],
    ['name=a,,kind=class'],
    ['title=a'],
    ['name=a,name=b'],
    ['=a'],
  ])('refuses %j with the code invalid-selector', (raw) => {
    const [found, ...rest] = parseSelect(raw).diagnostics ?? [];
    expect(rest).toEqual([]);
    expect(found).toMatchObject({ severity: 'error', code: 'invalid-selector' });
    expect(found!.message).not.toMatch(/\p{Cc}/u);
  });

  it('reads a long selector in linear time', () => {
    const raw = `name=${'a\\,'.repeat(100_000)}`;
    expect(parseSelect(raw)).toEqual({
      select: { name: 'a,'.repeat(100_000) },
    });
  });

  it('gives the plugin a schema that holds the kinds and parts', () => {
    expect(plugin.meta.schema.properties!.kind!.enum).toContain('interface');
    expect(plugin.meta.schema.properties!.part!.enum).toEqual(['shape', 'source']);
    expect(plugin.parseSelect).toBe(parseSelect);
  });
});

describe('§4 Selector: member', () => {
  it('reads a member path, with \\. and \\\\ escaped, and refuses an empty key', () => {
    const text = 'export const o = { "a.b": { "c\\\\d": 1 } };';
    expect(extract(text, { name: 'o', member: 'a\\.b.c\\\\d' })).toHaveLength(1);
    for (const member of ['', 'a..b', '.a', 'a.', 3]) {
      expect(plugin.validateSelect({ name: 'o', member } as never).diagnostics).toMatchObject([
        { severity: 'error', code: 'invalid-selector' },
      ]);
    }
  });

  it('is a key of the shorthand, and \\. reaches the selector as written', () => {
    expect(parseSelect('name=en,member=toolbar.publish')).toEqual({
      select: { name: 'en', member: 'toolbar.publish' },
    });
    expect(parseSelect('name=o,member=a\\.b')).toEqual({ select: { name: 'o', member: 'a\\.b' } });
    expect(plugin.meta.schema.properties!.member).toEqual({ type: 'string', minLength: 1 });
  });
});

const EN = [
  'export const en = {',
  '  toolbar: {',
  '    save: "Save draft",',
  '    publish: "Publish",',
  '  },',
  '  settings: {',
  '    alignment: "Alignment",',
  '  },',
  '} as const;',
  '',
].join('\n');

const member = (text: string, path: string, part?: string, kind?: string) =>
  plugin.extract({
    path: 'en.ts',
    text,
    select: { name: 'en', member: path, ...(part && { part }), ...(kind && { kind }) } as never,
  });

describe('§9 Compatibility: a selector without a member', () => {
  it('keeps the hash of every earlier form', () => {
    expect(extract(FN, 'abc')).toEqual([
      '2b16cb02474fff10c6e4fabf0fab7ecc53d2138215d89d256abaf4b85130a1e6',
    ]);
    expect(extract(FN, { name: 'abc', kind: 'function', part: 'source' })).toEqual([sha(FN)]);
    expect(parseSelect('abc')).toEqual({ select: 'abc' });
    expect(parseSelect('kind=function,name=abc')).toEqual({
      select: { kind: 'function', name: 'abc' },
    });
  });
});

describe('§6.3 Members and §8.3 ExtractMember', () => {
  it('hashes the property of a nested key, key and value, and nothing else', () => {
    const content = (text: string, path: string) => member(text, path).parts![0]!.content;
    expect(content(EN, 'toolbar.publish')).toBe('publish: "Publish"');
    expect(content(EN.replace('Save draft', 'Save'), 'toolbar.publish')).toBe('publish: "Publish"');
    expect(content(EN.replace('Alignment', 'Align'), 'toolbar.publish')).toBe('publish: "Publish"');
    expect(content(EN, 'toolbar.publish')).not.toBe(
      content(EN.replace('"Publish"', '"Send"'), 'toolbar.publish'),
    );
  });

  it('selects a nested object as a whole', () => {
    expect(member(EN, 'settings').parts![0]!.content).toBe(
      'settings: {\n    alignment: "Alignment",\n  }',
    );
  });

  it('reports the declaration, the path and the lines of the member', () => {
    expect(member(EN, 'toolbar.publish').parts![0]).toMatchObject({
      focus: 'variable en toolbar.publish (shape)',
      lines: { start: 4, end: 4 },
    });
  });

  it('peels as, satisfies and parentheses, and takes a quoted key as its text', () => {
    const quoted = 'export const en = ({ "a b": 1, 2: 3 } satisfies object);';
    expect(member(quoted, 'a b').parts![0]!.content).toBe('"a b": 1');
    expect(member(quoted, '2').parts![0]!.content).toBe('2: 3');
  });

  it('takes a dot in a quoted key with an escape', () => {
    const text = 'export const en = { "a.b": { c: 1 } };';
    expect(member(text, 'a\\.b.c').parts![0]!.content).toBe('c: 1');
    expect(member(text, 'a.b').diagnostics![0]!.code).toBe('member-not-found');
  });

  it('does not select a computed key, a spread or a member that comes from one', () => {
    const text = 'const k = "x";\nexport const en = { ...rest, [k]: 1, y: 2 };';
    expect(member(text, 'x').diagnostics![0]!.message).toContain('nearest: y (line 2)');
    expect(member(text, 'y').parts).toHaveLength(1);
  });

  it('elides a function body in the shape, and keeps it in the source', () => {
    const text =
      'export const en = { go(a: string) { return a; }, run: (b) => b + 1, n: { f() {} } };';
    expect(member(text, 'go').parts![0]!.content).toBe('go(a: string) ');
    expect(member(text, 'go', 'source').parts![0]!.content).toBe('go(a: string) { return a; }');
    expect(member(text, 'run').parts![0]!.content).toBe('run: (b) => ');
    expect(member(text, 'n').parts![0]!.content).toBe('n: { f() {} }');
  });

  it('selects the members of a class and of an interface', () => {
    const cls =
      'export class en {\n  title = "T";\n  get size() { return 1; }\n  static { init(); }\n}';
    expect(member(cls, 'title').parts![0]!.content).toBe('title = "T";');
    expect(member(cls, 'size').parts![0]!.content).toBe('get size() ');
    const iface = 'export interface en { a: { b: string }; c(): void }';
    expect(member(iface, 'a.b').parts![0]!.content).toBe('b: string');
    expect(member(iface, 'c').parts![0]!.content).toBe('c(): void');
  });

  it('names the nearest members of a mistyped one, and every level of the path', () => {
    expect(member(EN, 'toolbar.publsh').diagnostics).toEqual([
      {
        severity: 'warning',
        code: 'member-not-found',
        message:
          'No member named "toolbar.publsh" in variable en; nearest: toolbar.publish (line 4).',
      },
    ]);
    expect(member(EN, 'toolbr.publish').diagnostics![0]!.message).toBe(
      'No member named "toolbr.publish" in variable en; nearest: toolbar (line 2).',
    );
  });

  it('lists the first members when none is near, and says when there are none', () => {
    expect(member(EN, 'zzzzzzzz').diagnostics![0]!.message).toBe(
      'No member named "zzzzzzzz" in variable en; the declaration has: toolbar (line 2), settings (line 6).',
    );
    expect(member(EN, 'toolbar.publish.x').diagnostics![0]!.message).toBe(
      'No member named "toolbar.publish.x" in variable en; "toolbar.publish" has no selectable members.',
    );
    expect(
      plugin.extract({
        path: 'a.ts',
        text: 'function en() {}',
        select: { name: 'en', member: 'a' },
      }).diagnostics![0]!.message,
    ).toContain('the declaration has no selectable members');
  });

  it('is an error for a key written twice, and a missing declaration stays NotFound', () => {
    expect(errorOf('export const en = { a: 1, a: 2 };', { name: 'en', member: 'a' })).toContain(
      'line 1, line 1',
    );
    expect(
      plugin.extract({ path: 'a.ts', text: EN, select: { name: 'nope', member: 'a' } })
        .diagnostics![0]!.code,
    ).toBe('declaration-not-found');
  });
});
