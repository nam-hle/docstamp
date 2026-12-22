# docstamp-plugin-markdown Specification

The contract of the plugin: which part of a Markdown file a selector names, and what is hashed.
How docstamp calls a plugin, counts matches and reports errors is the contract of docstamp
([SPEC §8.7](../docstamp/docs/spec/08-patterns.md#87-selected-dependencies)); this document does not repeat it.

## 1 Scope

The plugin registers for Markdown files and lets a dependency name one *section* by its heading, so a
doc that rests on one section of a long guide goes stale only when that section changes. It parses
Markdown with `marked` (CommonMark with GitHub Flavored Markdown, default options) only to find where
sections begin and end; it hashes the source text of the section, never a rendering.

## 2 Terms

- *Body*: the text of the file without its YAML frontmatter (§5.1).
- *Heading*: a top-level ATX or setext heading of the Body (§5.2).
- *Section*: a Heading and the source text that follows it, up to the next Heading of the same or a
  higher rank (§5.3).
- *Selector*: the `select` value of a dependency (§4).

## 3 The Plugin

The default export is a docstamp plugin (SPEC §8.7) with `name` `docstamp-plugin-markdown`,
`apiVersion` 1 and `files` « `**/*.md`, `**/*.markdown` ». Its `extract` is `Extract` (§6), its `validateSelect` is `ValidateSelect` (§6.1), its `parseSelect` is `ParseSelect` (§4.1), its `formatSelect` is `FormatSelect` (§4.2) and its `meta.schema` (SPEC §8.7 Select Schema) is { `type`: « `string`, `object` », `minLength`: 1, `required`: « `heading` », `properties`: { `heading`: { `type`: `string`, `minLength`: 1 }, `level`: { `type`: `integer`, `minimum`: 1, `maximum`: 6 } }, `additionalProperties`: `false` }: it names the shape of §4 step 2 and the range of step 5, so docstamp refuses a Map with another key or a level outside 1 to 6 before `ValidateSelect` runs.

## 4 Selector

`ParseSelector(v)` returns { `[[Heading]]`: a String, `[[Level]]`: a Number or *none* }, or raises:

1. If *v* is a String, let *heading* be *v* and *level* be *none*.
2. Else if *v* is a Map whose keys are all `heading` or `level`, let *heading* be its `heading` and
   *level* its `level`, or *none* if absent.
3. Otherwise raise.
4. Remove from *heading* its leading and trailing U+0020 and U+0009. Raise if *heading* is not a
   String or is empty.
5. Raise unless *level* is *none* or an integer from 1 to 6.

### 4.1 ParseSelect

A dependency may be written as one String, `Path ":" Raw` (SPEC §8.7), whose *Raw* docstamp gives to
`ParseSelect(raw)`; what it returns is the `select`, so it is the only value hashed. It reads *raw*
in one linear pass:

1. Let *n* be the number of `#` at the start of *raw*. If *n* is 0, or the code point after them is
   not U+0020 or U+0009, return `{ select: raw }`: *raw* itself, a String, verbatim.
2. Otherwise *raw* is a level marker and a heading. If *n* is greater than 6, or *raw* after the
   blanks that follow the marker, with its trailing U+0020 and U+0009 removed, is empty, return
   `{ diagnostics: « d » }`, *d* an `error` with the code `invalid-selector`.
3. Otherwise return `{ select: { heading, level: n } }`, *heading* being that text.

`docs/guide.md:Install` is the String `Install`, and `docs/guide.md:## Install` is the Map
`{ heading: Install, level: 2 }`, with the hash of the same Map written out. `,` and `=` mean
nothing in *raw*, so a heading that holds them is written as it is. A heading that starts with `#`
and a blank is written as the Map, `{ heading: '# x' }`, or after a marker (`## # x`). The two forms
are different `select` values, as `Install` and `{ heading: Install }` are, so their hashes differ.

NOTE: A selector that raises is returned as `{ diagnostics: « d » }`, *d* an `error` whose message
says what is wrong and the two forms that are accepted (`Install` and `{ heading: Install, level: 2 }`);
docstamp reports it as `E_SELECT` (SPEC §8.7). A selector that is valid but matches nothing returns
a `warning` (§6.2), which docstamp reports with `E_SELECT_NOT_FOUND`.

### 4.2 FormatSelect

`FormatSelect(select)` is the inverse of `ParseSelect`, for display only (SPEC §8.7
`FormatSelector`); it is never hashed. It returns *select* when it is a String, `## Install` for
`{ heading: Install, level: 2 }`, that is `level` `#` (a level from 1 to 6), a space and *heading*,
and none for any other `select`. docstamp shows the result only when `ParseSelect` reads it back to
*select*, so a String that starts with `#` and a blank, or a heading with surrounding blanks, is
shown as its canonical form. A Map without `level` has no Shorthand either: `Install` is the String.

## 5 Body, Headings, Sections

### 5.1 Body

`Body(text)`: if the first line of *text* is exactly `---` and a later line is exactly `---` or `...`,
return *text* after the line terminator of the first such later line; otherwise return *text*.

NOTE: A frontmatter block is not Markdown. Without this rule its `# comment` lines would be
headings, and an edit to the frontmatter would change a section.

### 5.2 Headings

`Headings(body)` returns the List of Headings in source order, each { `[[Depth]]`: 1 to 6, `[[Text]]`,
`[[Start]]`: an offset into *body* }. A Heading is a top-level block of *body* that is an ATX or a
setext heading (CommonMark §4.2, §4.3); `[[Start]]` is the offset of the first code unit of the
block's source, and `[[Text]]` is the source of its content, without the leading `#`s, the closing
sequence and the surrounding spaces, exactly as written: no entity or escape is decoded and no
emphasis is removed.

NOTE: A heading inside a block quote, a list item or an HTML block is not top-level, so it is no
Heading. A `#` line inside a fenced or an indented code block, an HTML comment or a paragraph that
does not start with it is not a heading.

### 5.3 Sections

`SectionEnd(h, headings, body)` is the `[[Start]]` of the first Heading after *h* whose `[[Depth]]` is
not greater than that of *h*, or the length of *body* if there is none. The Section of *h* is `body`
from `h.[[Start]]` to `SectionEnd`, so it includes the Heading line, its subsections and the blank
lines that follow its content.

## 6 Extract

`Extract({ path, text, select })` returns { `parts`, `diagnostics` }:

1. Let *selector* be ? `ParseSelector(select)`; where it raises, return the `error` of §4 NOTE.
2. Let *body* be `Body(text)` with every CR LF replaced by LF, and *headings* be `Headings(body)`.
3. Let *matches* be the Headings *h* with `h.[[Text]]` equal to `selector.[[Heading]]` and, unless
   `selector.[[Level]]` is *none*, `h.[[Depth]]` equal to it.
4. If *matches* is empty, return `NotFound` (§6.2). If it has more than one Heading, return
   `{ diagnostics: « d » }`, *d* an `error` whose message names the line of each Heading and says
   to add a `level` or to rename one of them.
5. Otherwise return `{ parts: « p » }`, *p* the Part { `content`: the Section of the match,
   `focus`: `section "<Text>" (level <Depth>)` with each code point of *Text* below U+0020 or equal to
   U+007F replaced by U+0020 (SPEC §8.7 step 3 refuses a `focus` of more than one line),
   `lines`: { `start`, `end` } }, `start` the line
   of the Heading and `end` the line of the last character of the Section, counted in *text* (the
   argument, frontmatter included, CR LF read as LF).

NOTE: `focus` and `lines` are advisory: docstamp prints them in its changed-file report and never
hashes them, so they are not part of the compatibility of §7.

NOTE: Two Headings that the selector selects are an `error`, even when it has a `level` that both
have: this Plugin has no form that selects all of them.

NOTE: Every byte of a Section counts: a reformatted line, a changed list marker or a blank line added
before the next Heading is a change. docstamp already normalizes CR LF to LF; step 2 makes a caller
that does not get the same hashes.
Text above the Heading, other Sections and the frontmatter never change the hash.

### 6.1 ValidateSelect and codes

`ValidateSelect(select)` returns `{ }` if `ParseSelector(select)` (§4) does not raise, and otherwise
the `error` of §4 NOTE. docstamp calls it when the configuration loads (SPEC §8.7), so a selector that
is not valid is reported before any file is read; it never reads the file.

Every Diagnostic of this Plugin has a code (SPEC §8.7 step 3), stable across versions:

| Code | Severity | Where |
|---|---|---|
| `invalid-selector` | `error` | §4 NOTE, in `Extract` step 1 and in `ValidateSelect`; §4.1 step 2, in `ParseSelect` |
| `ambiguous-heading` | `error` | `Extract` step 4, more than one Heading selected |
| `heading-not-found` | `warning` | `NotFound`, no Heading selected |

### 6.2 NotFound

`NotFound(selector, headings)` returns `{ diagnostics: « d » }`, *d* a `warning` with the code
`heading-not-found` and no part, so docstamp raises `E_SELECT_NOT_FOUND` (SPEC §8.7 step 6) and
prints *d* with it. Its `message` is one line, names the selector as written (`"Install"`, with `at
level 3` when it has a `level`) and the first of these that applies, each Heading written `<#s> <Text>
(line <n>)`, in the order of the file, the line counted as in §6 step 5:

1. *headings* is empty: the file has no headings.
2. Some Heading has the text of the selector, so only the level is wrong: those Headings, at most 5,
   and an instruction to correct the level.
3. Some Heading has a text within an edit distance (Levenshtein, over code points) of the larger of 2
   and a third of the length of the text (rounded down) of it, or equal to it but for case: the
   nearest, at most 5, ordered by distance, then by line, as `nearest: ...`.
4. Otherwise the first 10 Headings, then `and <n> more` if there are others.

The message holds no path and no code point below U+0020 (each is replaced by U+0020), so the same
file gives the same message on every machine.

## 7 Compatibility

The hash of a Section is part of the Dependency Hash of every file that depends on it, so a change to
`Body`, `Headings` or `SectionEnd` that changes the hash of an existing Section is breaking, as is a
change to the selector forms accepted in §4, to `files` or `meta.schema` in §3, or to what §4.1 returns for a *raw*. Removing or renaming a code of §6.1
is breaking for those who act on it; adding one is not. A parser upgrade that changes where a
Heading starts or ends is such a change.
