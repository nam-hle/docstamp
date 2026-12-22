# docstamp-plugin-js Specification

The contract of the plugin: which top-level declaration of a JavaScript or TypeScript file a
selector names, and what is hashed. How docstamp calls a plugin, counts matches and reports errors is
the contract of docstamp
([SPEC §8.7](../docstamp/docs/spec/08-patterns.md#87-selected-dependencies)); this document does not repeat it.

## 1 Scope

The plugin registers for JavaScript and TypeScript files and lets a dependency name one *declaration*
by its kind and name, so a doc that describes `createUser` goes stale when its public shape changes,
not when its body is refactored. It parses with `@babel/parser` only to find declarations, their
bodies and their boundaries; it hashes source text, never a rendering or a type-checked meaning.

Only declarations at the top level of the file are selectable. A selector that has a `member` goes one
step further and names a *member* of the declaration: a property of an object literal, a member of a
class or of an interface, at any depth through object literals and type literals (§6.3), so a doc that
quotes one UI string depends on that entry, not on the whole object. Without a `member`, the members of
a class or a namespace are part of the shape of the declaration that holds them (§7.2).

## 2 Terms

- *Statement*: a top-level statement of the program (§5).
- *Declaration*: a { `[[Kind]]`, `[[Name]]`, `[[Statement]]` } found in a Statement (§6).
- *Group*: the Declarations that are selected together: a function and its overloads (§6.2).
- *Member*: a { `[[Key]]`, `[[Node]]` } found in the object literal, class or interface of a
  Declaration, or in the object literal or type literal that a Member holds (§6.3).
- *Shape*: the source text of a Statement without the bodies of its functions (§7.2).
- *Selector*: the `select` value of a dependency (§4).

## 3 The Plugin

The default export is a docstamp plugin (SPEC §8.7) with `name` `docstamp-plugin-js`, `apiVersion` 1
and `files` « `**/*.js`, `**/*.mjs`, `**/*.cjs`, `**/*.jsx`, `**/*.ts`, `**/*.mts`, `**/*.cts`,
`**/*.tsx` ». Its `extract` is `Extract` (§8), its `validateSelect` is `ValidateSelect` (§8.1), its `parseSelect` is `ParseSelect` (§4.1), its `formatSelect` is `FormatSelect` (§4.2) and its `meta.schema` (SPEC §8.7 Select Schema) is { `type`: « `string`, `object` », `minLength`: 1, `required`: « `name` », `properties`: { `name`: { `type`: `string`, `minLength`: 1 }, `kind`: { `enum`: « `function`, `class`, `interface`, `type`, `enum`, `variable`, `namespace` » }, `part`: { `enum`: « `shape`, `source` » }, `member`: { `type`: `string`, `minLength`: 1 } }, `additionalProperties`: `false` }: it names the shape of §4 step 2 and the values of step 5, so docstamp refuses another key, a kind or a part that is not listed before `ValidateSelect` runs.

## 4 Selector

`ParseSelector(v)` returns { `[[Name]]`: a String, `[[Kind]]`: a Kind or *none*, `[[Part]]`: `shape` or
`source`, `[[Member]]`: a List of Strings or *none* }, or raises:

1. If *v* is a String, let *name* be *v*, *kind* *none*, *part* `shape` and *member* *none*.
2. Else if *v* is a Map whose keys are all `name`, `kind`, `part` or `member`, let *name*, *kind*,
   *part* and *member* be its values, *kind* and *member* being *none* and *part* being `shape` when
   absent.
3. Otherwise raise.
4. Remove from *name* its leading and trailing U+0020 and U+0009. Raise if *name* is not a String or
   is empty.
5. Raise unless *kind* is *none* or one of `function`, `class`, `interface`, `type`, `enum`,
   `variable`, `namespace`, and *part* is `shape` or `source`.
6. If *member* is not *none*, raise if it is not a String. Split it into *segments* at each `.` that
   is not escaped, an escape being a `\` before `.` or `\`, which stands for that character (any other
   `\` is literal), and raise if there is an empty segment. `[[Member]]` is *segments*; the blanks of a
   segment are kept, because a key may hold them.

A *member path* is *segments* read as `a.b.c`: the key `a` of the Declaration, then the key `b` of
that Member, and so on. A key that holds a `.` is written `\.` (`"a.b"` is `a\.b`), and one that holds a
`\` is written `\\`.

### 4.1 ParseSelect

A dependency may be written as one String, `Path ":" Raw` (SPEC §8.7), whose *Raw* docstamp gives to
`ParseSelect(raw)`; what it returns is the `select`, so it is the only value hashed. It reads *raw*
in one linear pass:

1. Split *raw* into *items* at each `,` that is not escaped, and each item into a key and a value at
   its first `=` that is not escaped, if it has one. An escape is a `\` before `,`, `=` or `\`, and
   stands for that character; any other `\` is literal.
2. If there is one item and it has no `=`, return `{ select: text }`, *text* being the item with its
   escapes resolved, a String, unless it is empty.
3. Otherwise return `{ select: m }`, *m* the Map of the pairs, each value a String, or
   `{ diagnostics: « d » }`, *d* an `error` with the code `invalid-selector`, for an empty *raw*, an
   item without `=` among several, a key that is not `name`, `kind`, `part` or `member`, or a key written
   twice.

`src/api.ts:createUser` is the String `createUser`, `src/api.ts:kind=interface,name=User` is the Map
`{ kind: interface, name: User }`, `src/api.ts:name=createUser,part=source` is
`{ name: createUser, part: source }` and `src/i18n/en.ts:name=en,member=toolbar.publish` is
`{ name: en, member: toolbar.publish }`; the keys are the fields of §4, in any order. Step 1 resolves
only `\,`, `\=` and `\\`, so `\.` of a member path (§4 step 6) reaches `ParseSelector` as written, and
a literal `\` in a key is `\\\\` in the shorthand. A value that is not
valid for its key (`kind=method`) is not judged here: `meta.schema` refuses it (§3). The String and a
one-pair Map are different `select` values, as `createUser` and `{ name: createUser }` are, so their
hashes differ.

NOTE: A selector that raises, and a file that does not parse, are returned as `{ diagnostics: « d » }`,
*d* an `error` whose message says what is wrong; docstamp reports it as `E_SELECT` (SPEC §8.7). A
valid selector that matches nothing returns a `warning` (§8.2), which docstamp reports with `E_SELECT_NOT_FOUND`;
one that matches more than one Group is an `error` as well (§8).

### 4.2 FormatSelect

`FormatSelect(select)` is the inverse of `ParseSelect`, for display only (SPEC §8.7
`FormatSelector`); it is never hashed. For a non-empty String it returns the String with each `,`,
`=` and `\` written as an escape (§4.1 step 1). For a Map whose keys are all among `name`, `kind`,
`part` and `member`, each value a String, it returns the pairs as `key=value`, the value escaped the
same way, joined by `,`, in the order `name`, `kind`, `part`, `member`:
`{ member: toolbar.publish, name: en }` is `name=en,member=toolbar.publish`. It returns none for any
other `select`. docstamp shows the result only when `ParseSelect` reads it back to *select*.

## 5 Parsing

`Parse(path, text)` returns the top-level Statements of *text*, or raises:

1. Let *source* be *text* with every CR LF replaced by LF.
2. Let *extension* be the last extension of *path* in lower case. Parse *source* with `@babel/parser`,
   `sourceType` `unambiguous`, error recovery off, the plugins `decorators` and `jsx`, and the plugin
   `typescript` too for `.ts`, `.mts`, `.cts` and `.tsx`, but without `jsx` for `.ts`, `.mts` and
   `.cts` (where `<T>x` is a type assertion).
3. If the parser reports a syntax error, raise. Return the `body` of the program, each Statement with
   the offsets `[[Start]]` and `[[End]]` of its source in *source*.

NOTE: A file that does not parse cannot be hashed, so it is `E_SELECT`; the plugin never hashes a
partial parse.

## 6 Declarations

### 6.1 Finding them

`Declarations(statements)` returns the List of Declarations in source order. A Statement is *unwrapped*
to its `declaration` if it is an `export` or `export default` of one; the unwrapped node *d* gives:

| Node | Kind | Name |
|---|---|---|
| function declaration, or a function signature without a body | `function` | its identifier, or `default` |
| class declaration | `class` | its identifier, or `default` |
| interface declaration | `interface` | its identifier |
| type alias | `type` | its identifier |
| enum declaration | `enum` | its identifier |
| variable declaration | `variable` | one Declaration per declarator that binds a single identifier |
| `namespace` or `module` declaration | `namespace` | its identifier (the first one of `A.B`, which declares `A`), or its string literal |

A Statement that is not one of these, an `export { a, b }` list and a re-export give no Declaration.
`[[Statement]]` is the whole Statement, including its `export` keyword and its decorators.

NOTE: A constant arrow function is a `variable`, not a `function`.

### 6.2 Groups

A *Group* is a maximal run of adjacent Statements whose Declarations are `function` Declarations of the
same name, every one a function signature without a body except possibly the last. Every other
Declaration is a Group of its own. The Group's `[[Statements]]` are those of its Declarations.

NOTE: This makes the overload signatures and the implementation of a function one match, so a
documented overloaded function is one dependency.

### 6.3 Members

`Members(declaration)` returns the List of Members of a Declaration in source order, and
`Members(member)` those of a Member. The *container* gives them:

| Holder | Container | Members |
|---|---|---|
| `variable` Declaration | the initializer, once `as`, `satisfies`, `!`, `<T>` and parentheses are peeled, if it is an object literal | its properties and methods |
| `class` Declaration | its body | its properties, methods, accessors and its constructor |
| `interface` Declaration | its body | its property and method signatures |
| property of an object literal or of a class | its value, peeled the same way, if it is an object literal | its properties and methods |
| property signature | its type annotation, if it is a type literal | its property and method signatures |

Any other holder has no Members. A Member has the `[[Key]]` of its key: the name of an identifier, the
value of a string literal or the text of a number literal (`1` for `1`). A computed key, a private
name, a spread, an index signature, a call signature and a static block give no Member.

NOTE: A computed key and a spread cannot be selected, because their key is a run-time value, so a
member that comes from a spread is not found; a `"key"` and a `key` are the same Member.

## 7 Parts

### 7.1 Source

`Source(group)` is the text of *source* from the `[[Start]]` of the first Statement of the Group to the
`[[End]]` of the last.

### 7.2 Shape

`Shape(group)` is the List of `ShapeOf(statement)` joined with LF. `ShapeOf(statement)` is the text of
the Statement with *elided* ranges removed, where the elided ranges are, in the unwrapped
declaration:

- the body of a function declaration, of a class method, constructor, accessor or private method, and
  of a class static block;
- for a variable declaration, the body (block or expression) of every declarator whose initializer is
  an arrow function or a function expression.

Nothing else is elided: a type, an enum, an interface or a namespace is its own shape, and so are the
initializer of a constant that is not a function and the initializer of a class property.

NOTE: The text keeps its comments, white space and punctuation: a changed parameter name, type,
modifier, decorator or `export` is a change; a changed body is not.

### 7.3 Member parts

`MemberSource(member)` is the text of *source* of the Member's node as the parser bounds it: from its
decorators, modifiers and key to the end of its value, without the `,` that follows a property of an
object literal; a class property keeps its own `;`.
`MemberShape(member)` is the same text with the *elided* range removed, which is: the body of a method,
constructor or accessor; for a property of an object literal, the body (block or expression) of its
value if that is an arrow function or a function expression. Nothing else is elided: the value of a
string, of a nested object literal and of a class property is its own shape, as in §7.2.

NOTE: `part` has the meaning it has for a declaration. For a string or a number the two parts are the
same text.

## 8 Extract

`Extract({ path, text, select })` returns { `parts`, `diagnostics` }:

1. Let *selector* be ? `ParseSelector(select)` and *statements* be ? `Parse(path, text)`; where
   either raises, return the `error` of §4 NOTE.
2. Let *groups* be the Groups of `Declarations(statements)` (§6).
3. Let *matches* be the Groups whose Declarations have `[[Name]]` equal to `selector.[[Name]]` and,
   unless `selector.[[Kind]]` is *none*, `[[Kind]]` equal to it.
4. If *matches* is empty, return `NotFound` (§8.2). If it has more than one Group, return
   `{ diagnostics: « d » }`, *d* an `error` whose message names the kind and the line of each Group
   and says to add a `kind` or to rename one of them.
5. If `selector.[[Member]]` is not *none*, let *group* be the one match and return `ExtractMember`
   (§8.3).
6. Otherwise return `{ parts: « p » }`, *p* the Part { `content`: `Source` (when `selector.[[Part]]`
   is `source`) or `Shape` (when it is `shape`) of the match, `focus`: `<kind> <name> (<part>)`
   (`function createUser (shape)`), `lines`: { `start`, `end` } }, `start` the line where the
   first Statement of the Group starts and `end` the line where its last Statement ends, counted in
   *text* (CR LF read as LF).

NOTE: `focus` and `lines` are advisory: docstamp prints them in its changed-file report and never
hashes them, so they are not part of the compatibility of §9.

NOTE: A `const k = 1, l = 2` statement has two Declarations (`k`, `l`) in one Statement; each is its own
Group and both give the same text.

### 8.1 ValidateSelect and codes

`ValidateSelect(select)` returns `{ }` if `ParseSelector(select)` (§4) does not raise, and otherwise
the selector `error` of §4 NOTE. docstamp calls it when the configuration loads (SPEC §8.7), so a
selector that is not valid is reported before any file is read; it never reads or parses the file.

Every Diagnostic of this Plugin has a code (SPEC §8.7 step 3), stable across versions:

| Code | Severity | Where |
|---|---|---|
| `invalid-selector` | `error` | §4 NOTE, in `Extract` step 1 and in `ValidateSelect`; §4.1 step 3, in `ParseSelect` |
| `unparsable-file` | `error` | §4 NOTE, in `Extract` step 1 when `Parse` raises |
| `ambiguous-name` | `error` | `Extract` step 4, more than one Group selected |
| `declaration-not-found` | `warning` | `NotFound`, no Group selected |
| `member-not-found` | `warning` | `NotFoundMember`, no Member selected |

### 8.2 NotFound

`NotFound(selector, groups)` returns `{ diagnostics: « d » }`, *d* a `warning` with the code
`declaration-not-found` and no part, so docstamp raises `E_SELECT_NOT_FOUND` (SPEC §8.7 step 6) and
prints *d* with it. Its `message` is one line, names the selector as written (`No declaration named "bar"`, or
`No class named "bar"` with a `kind`) and the first of these that applies, each Group written `<kind> <name>
(line <n>)`, in the order of the file:

1. *groups* is empty: the file has no declarations.
2. Some Group has the name of the selector, so only the kind is wrong: those Groups, at most 5, and
   an instruction to correct the kind.
3. Some Group has a name within an edit distance (Levenshtein, over code points) of the larger of 2
   and a third of the length of the name (rounded down) of it, or equal to it but for case: the
   nearest, at most 5, ordered by distance, then by line, as `nearest: ...`.
4. Otherwise the first 10 Groups, then `and <n> more` if there are others.

The message holds no path and no code point below U+0020 (each is replaced by U+0020), so the same
file gives the same message on every machine.

### 8.3 ExtractMember

`ExtractMember(selector, group)` walks the member path from the Declaration of *group* (the one
Declaration of its Statement that `Declarations` found; a function Group has none):

1. Let *level* be `Members(declaration)` (§6.3), and *walked* the empty List.
2. For each *key* of `selector.[[Member]]`, in order: let *found* be the Members of *level* whose
   `[[Key]]` is *key*. If *found* is empty, return `NotFoundMember` (§8.4) with *walked*, *level* and
   *key*. If it has more than one Member (two properties of one key, a method and its overloads, a
   getter and a setter), return `{ diagnostics: « d » }`, *d* an `error` with the code `ambiguous-name`
   whose message names the path and the line of each and says to rename one of them. Otherwise append
   *key* to *walked*, let *member* be the one Member and, unless *key* is the last, let *level* be
   `Members(member)`.
3. Return `{ parts: « p » }`, *p* the Part { `content`: `MemberSource` (when `selector.[[Part]]` is
   `source`) or `MemberShape` (when it is `shape`) of *member*, `focus`: `<kind> <name> <path>
   (<part>)` (`variable en toolbar.publish (shape)`), `lines`: { `start`, `end` } } the lines of the
   Member's node.

NOTE: The `kind` of a selector filters the Declaration, as for a selector without a `member`, and a
`part` of `shape` is the default. The Part holds the Member alone: a change elsewhere in the object,
the declaration's `export`, and a sibling's value leave its hash as it was.

### 8.4 NotFoundMember

`NotFoundMember(selector, walked, level, key)`, *key* being the one that `level` lacks, returns `{ diagnostics: « d » }`, *d* a `warning` with the
code `member-not-found` and no part, so docstamp raises `E_SELECT_NOT_FOUND`. Its `message` is one
line and names the whole `selector.[[Member]]` as written (`No member named "toolbar.publsh" in variable en`) and the
first of these that applies, each Member written `<path> (line <n>)`, its path being *walked* and its
key, in the order of the holder:

1. *level* is empty: the holder, `"<walked>"` or the declaration, has no selectable members.
2. Some Member of *level* has a key within the edit distance of §8.2 rule 3 of *key*, or equal to it but
   for case: the nearest, at most 5, as `nearest: ...`.
3. Otherwise the first 10 Members of *level*, then `and <n> more` if there are others.

The message holds no path of the file and no code point below U+0020, as §8.2 says.

## 9 Compatibility

The hash of a declaration is part of the Dependency Hash of every file that depends on it, so a change
to what `Shape` or `Source` contain, to which Declarations exist or are grouped, to the selector forms of
§4, to `files` or `meta.schema` in §3, or to what §4.1 returns for a *raw* is breaking. Adding the
optional `member` key is not: a selector without it is read, selects and hashes as before, because
`ParseSelect` returns the same `select` and `Extract` the same Part for it, and a `member` is a new
`select` value that no earlier lock holds. So is a parser upgrade that changes where a Statement or a body
starts or ends. Removing or renaming a code of §8.1 is breaking for those who act on it; adding one
is not.
