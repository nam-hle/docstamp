# docstamp-plugin-js

A [docstamp](https://github.com/nam-hle/docstamp#readme) plugin: depend on one **top-level
declaration** of a JavaScript or TypeScript file, by its name, so a doc goes stale only when that
declaration changes.

> Not published yet: the first release follows the first docstamp release that has the plugin API
> (0.6.0). Until then it is built and tested in the repository.

```sh
pnpm add -D docstamp docstamp-plugin-js
```

Plugins are registered in a script configuration (`docstamp.config.ts` or `.js`). A repository with
only a `docstamp.yaml` or frontmatter blocks needs one to use a plugin
([SPEC §9.5](https://github.com/nam-hle/docstamp/blob/main/packages/docstamp/docs/spec/09-configuration-file.md#95-script-carriers)):

```ts
import { defineConfig } from 'docstamp';
import js from 'docstamp-plugin-js';

export default defineConfig({
  version: 2,
  plugins: [js],
  files: {
    'CLAUDE.md': {
      dependencies: [{ path: 'api.ts', select: 'createUser' }],
    },
  },
});
```

`CLAUDE.md` now depends on `createUser` in `api.ts` and on nothing else. Real output:

```
$ docstamp
STALE    CLAUDE.md  (unrecorded)
  depends   "api.ts#\"createUser\""
0 ok, 1 stale, 0 invalid

$ docstamp update CLAUDE.md
written  CLAUDE.md
```

An edit to the body of `createUser`, or to any other declaration, leaves it `ok`. A new parameter
makes it stale:

```
$ docstamp
STALE    CLAUDE.md  (content-changed)
  fragment  "api.ts#\"createUser\""  (changed)  function createUser (shape) (lines 1-3)
  review: git diff -M <commit> -- api.ts
0 ok, 1 stale, 0 invalid
next: review each stale file against its dependencies, then run: docstamp update CLAUDE.md
```

The report names the declaration, its part and its lines because this plugin returns them with the part (`focus` and `lines`, [SPEC §8](SPEC.md#8-extract)).

## The selector

- `select: 'createUser'` names the declaration `createUser`, of any kind.
- `select: { name: 'User', kind: 'interface' }` names only an interface. Kinds: `function`,
  `class`, `interface`, `type`, `enum`, `variable`, `namespace`.
- `select: { name: 'createUser', part: 'source' }` hashes the whole source instead of the shape.
- Each fits in one string next to the path: `'api.ts:createUser'`, `'api.ts:name=User,kind=interface'`
  and `'api.ts:name=createUser,part=source'`. The keys are the fields above, in any order, and a
  pair list is the object form, not the bare name. Write `\,`, `\=` and `\\` for a comma, an
  equals sign and a backslash in a value ([SPEC §4.1](SPEC.md#41-parseselect)).
- `select: { name: 'en', member: 'toolbar.publish' }` names one member of the declaration (shorthand
  `'src/i18n/en.ts:name=en,member=toolbar.publish'`): a property of an object literal, a member of a
  class or of an interface, through nested object literals. A doc that quotes one UI string then
  goes stale for that entry only. A member is hashed as its own text (key and value, with
  function bodies left out unless `part: 'source'`), so `member: 'settings'` takes the whole nested
  object. A key that holds a dot is written `\.`; computed keys and spreads cannot be selected. A
  member that is not there is `E_SELECT_NOT_FOUND`, with the nearest member names
  ([SPEC §6.3](SPEC.md#63-members), [§8.3](SPEC.md#83-extractmember)).
- A name shared by two declarations (a function and an interface of the same name) is
  an `E_SELECT` whose message names both kinds and lines: add `kind`. A name that is not declared is `E_SELECT_NOT_FOUND`, with a warning naming the declarations that exist (another kind, or a near name).
- Overload signatures and their implementation are one declaration.
- An invalid selector, or a file that does not parse, is reported as `E_SELECT`, and the message
  names the accepted forms or the file; the forms above are the only valid ones.

## What is hashed

By default the **shape**: the declaration as written, with the bodies of functions, methods,
constructors, accessors and static blocks left out, and so are the bodies of arrow functions and
function expressions that initialize a variable. Parameters, types, modifiers, decorators and
comments inside the declaration count; the code that runs does not. With `part: 'source'` every
byte counts.

- Only top-level declarations can be selected, including `export` and `export default` forms.
  Without `member`, the members of a class or interface are part of their declaration.
- Line endings are normalized, so CRLF and LF hash the same.

The full contract is [SPEC.md](SPEC.md). The plugin parses with
[`@babel/parser`](https://babeljs.io/docs/babel-parser) only to find where declarations begin and
end.
