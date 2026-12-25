import type { Command } from './args.ts';
import type { Example } from './help-format.ts';

export interface CommandPage {
  readonly synopsis: readonly string[];
  readonly summary: string;
  readonly description: string;
  readonly options: readonly (readonly [string, string])[];
  readonly reads: string;
  readonly writes: string;
  readonly examples: readonly Example[];
  readonly exit: readonly (readonly [string, string])[];
  readonly related: readonly string[];
}

const JSON_OPTION = [
  '--json',
  'Print one JSON document instead of text (docstamp help json).',
] as const;
const ROOT_OPTION = [
  '--cwd <dir>',
  'Act as if run from <dir>: the root is searched upward from it, and file arguments are ' +
    'resolved against it. With a root key, name the folder of the configuration file.',
] as const;
const ERROR_EXIT = ['2', 'an error diagnostic, or a usage error.'] as const;

// SPEC §13.1 to §13.11: one page per command of the command table
export const COMMAND_PAGES: Record<Command, CommandPage> = {
  check: {
    synopsis: [
      'docstamp [check] [--json] [--only-stale] [--quiet] [--undeclared] [--cwd <dir>] [<file>...]',
    ],
    summary: "Check that each file's dependencies are unchanged since its last review.",
    description: `
The default command: a bare docstamp is docstamp check. It evaluates every stamped file (or only
the named ones), prints a block for each file that is not ok, a summary line, and next: lines that
name the command to run. A first word that names no file and is one or two edits from a command
name is a mistyped command (E_USAGE: did you mean "update"?), not a file; write -- before such a
file name.

A stale block lists, when git history allows, the dependencies that changed since the last review
and a review: line with a read-only git command that shows the change; otherwise it lists the
file's patterns as depends lines, with a "changes   unknown" line when the history was read and
shows no difference (docstamp help states). That report is advisory: the verdict never reads git.

When the configuration file sets coverage (docstamp help config), a check of the whole repository
also fails (exit 1) for each file the coverage patterns select that no declaration depends on,
directly or through a selected part of it: it prints UNCOVERED <path> per file and "<n> uncovered".
A coverage element { files, by } counts only the declarations that by selects.
Naming files skips that check. With --json: uncovered, a list of paths.`,
    options: [
      JSON_OPTION,
      ['--only-stale', 'With --json, leave the ok files out of files; summary still counts them.'],
      ['--quiet', 'Print nothing on standard output when every selected file is ok.'],
      [
        '--undeclared',
        'Also fail (exit 1) when a selected file mentions a path of an existing file that none of ' +
          'its patterns covers. Directories, globs, tracked files (those with their own ' +
          'declaration) and undeclared.ignore paths are not judged. With --json: undeclared.',
      ],
      [
        '--limit <n>',
        'With --undeclared, print at most <n> UNDECLARED lines (default 10), then how many were ' +
          'left out; 0 prints all. The exit code and --json are not limited.',
      ],
      ROOT_OPTION,
      [
        '<file>...',
        'Check only these stamped files, or parts of a file named path:selector (quote it).',
      ],
    ],
    reads:
      'the configuration file, the docstamp blocks, every dependency, docstamp-lock.yaml; git ' +
      'history, read-only, for the changed-file report only.',
    writes: 'nothing.',
    examples: [
      {
        args: ['docs/guide.md'],
        exit: 1,
        out: `STALE    docs/guide.md  (unrecorded)
  depends   src
  depends   !src/**/*.test.ts
0 ok, 1 stale, 0 invalid
next: review each stale file against its dependencies, then run: docstamp update docs/guide.md
  run update only after the review, never --all just to pass; see docstamp help agents
`,
      },
      { args: ['--json', '--only-stale'] },
      { args: ['--undeclared'] },
    ],
    exit: [
      ['0', 'every selected file is ok.'],
      [
        '1',
        'a selected file is stale, or with --undeclared mentions an undeclared path, or with ' +
          'coverage a file is uncovered; none invalid.',
      ],
      ['2', 'a selected file is invalid, an error diagnostic, or a usage error.'],
    ],
    related: ['update', 'list-dependencies', 'states', 'agents'],
  },
  update: {
    synopsis: [
      'docstamp update [--json] [--dry-run] [--cwd <dir>] (--all [--reviewed] | <file>...)',
    ],
    summary: 'Record that you reviewed the named files against their dependencies.',
    description: `
Records the current dependency hash of each named file: in docstamp-lock.yaml for a file declared
in the configuration file, in the hash: line of its docstamp block for an inline file. It prints
written or unchanged for each file, and removed for a lock entry whose file is no longer declared.

Before it writes, it prints the review input: for each file with a recorded review, "changed since
last review:" and the dependencies that changed, as check lists them (when git history allows), or
a note when no dependency differs from the last review. Both are advice: they never change what is
written or the exit code. With --json the changes member of each file holds the same list.

A write asserts that a review happened, and docstamp cannot check that. Run it only after reading
the changed dependencies and fixing what the file no longer gets right. --all is for the first
adoption and for recovery from an unreadable lock, never for making a failing check pass: when a
file's dependencies changed since its last review it fails with E_UNREVIEWED and writes nothing,
unless --reviewed says each such file was reviewed. When a named file is invalid nothing is
written.

--dry-run prints what a write would do (would write, unchanged, would remove) and writes nothing,
so it records no review.`,
    options: [
      ['--all', 'Record every stamped file. Not with file arguments.'],
      ['--reviewed', 'With --all: each file with changed dependencies was reviewed; record it.'],
      ['--dry-run', 'Print what would be written, and write nothing.'],
      JSON_OPTION,
      ROOT_OPTION,
      ['<file>...', 'The stamped files, or parts named path:selector (quote it), you reviewed.'],
    ],
    reads: 'what check reads; git only for the changed-since-last-review list, never the verdict.',
    writes:
      'docstamp-lock.yaml (only when a file is declared in the configuration file, or the lock ' +
      'exists), and the hash: line of each named inline file.',
    examples: [
      { args: ['update', 'docs/guide.md'], out: 'written  docs/guide.md\n' },
      { args: ['check', 'docs/guide.md'], out: '1 ok, 0 stale, 0 invalid\n' },
    ],
    exit: [
      ['0', 'the hashes were written, or were already current.'],
      ['2', 'a named file is invalid (nothing written), an error diagnostic, or a usage error.'],
    ],
    related: ['check', 'agents', 'states'],
  },
  'list-dependencies': {
    synopsis: ['docstamp list-dependencies [--json] [--cwd <dir>] [<file>...]'],
    summary: 'List each file with its dependency patterns and the files they select.',
    description: `
For each stamped file (or the named ones): one depends line per pattern, in order, marked
(preset <name>) when it comes from a preset, then one resolved line per selected file. It does not
read the lock and does not hash, so it works before the first update.`,
    options: [JSON_OPTION, ROOT_OPTION, ['<file>...', 'List only these stamped files.']],
    reads: 'the configuration file, the docstamp blocks and the file tree; not the lock.',
    writes: 'nothing.',
    examples: [
      {
        args: ['list-dependencies', 'docs/guide.md'],
        out: `docs/guide.md
  depends   src
  depends   !src/**/*.test.ts
  resolved  src/cli.ts
  resolved  src/hash.ts
`,
      },
    ],
    exit: [
      ['0', 'the files were listed.'],
      ['2', 'a listed file is invalid, or an error.'],
    ],
    related: ['list-dependents', 'patterns', 'check'],
  },
  'list-dependents': {
    synopsis: ['docstamp list-dependents [--json] [--transitive] [--cwd <dir>] <file>...'],
    summary: 'List the files that depend on each named file, and the patterns that select it.',
    description: `
The reverse query: any file of the repository may be named. Run it before changing code to see
which docs the change affects. A path that is neither in the universe nor on disk prints
(no dependents) and the warning W_UNKNOWN_PATH; the exit code stays 0. Direct dependents only,
unless --transitive.`,
    options: [
      JSON_OPTION,
      [
        '--transitive',
        'Also list the dependents of each dependent, depth first; every direct dependent is ' +
          'shown in full at the first level, a file reached again is marked (listed above) ' +
          'or (listed below), a cycle (cycle).',
      ],
      ROOT_OPTION,
      ['<file>...', 'Any files, resolved against the working directory. At least one.'],
    ],
    reads: 'the configuration file, the docstamp blocks and the file tree; not the lock.',
    writes: 'nothing.',
    examples: [
      { args: ['list-dependents', 'src/hash.ts'], out: 'src/hash.ts\n  docs/guide.md   via src\n' },
    ],
    exit: [['0', 'the dependents were listed, even when there are none.'], ERROR_EXIT],
    related: ['list-dependencies', 'agents'],
  },
  stats: {
    synopsis: ['docstamp stats [--json] [--cwd <dir>] [--since <n>d | --from <rev>] [<file>...]'],
    summary: "Report how often each file's dependencies would have made it stale.",
    description: `
Replays the commits of a window against the files each stamped file selects today, and counts the
commits that would have made it stale. Use it to judge a list before committing to it: a list that
goes stale on most commits is a list people stop reading. It only reports: it writes nothing,
reads no lock, never changes the verdict of check, and exits 0 whatever the numbers are.

Columns: patterns, files they select, commits and distinct days that would make the file stale,
stale (those commits over all commits of the window) and sweep (the share of those commits that
touch over 200 paths). A selected dependency (path:selector) counts as a pattern, and a commit
touches it only when the selected part changed. Name files to also list, under each, its dependencies
with the commits that touch each (commits) and those that touch no other dependency of the file
(only): the dependency with the most only commits is the one to narrow. It needs the full git
history (fetch-depth: 0 in CI), else E_HISTORY.`,
    options: [
      JSON_OPTION,
      ROOT_OPTION,
      ['--since <n>d', 'The last <n> days, written like 30d (1d to 3650d). The default: 30d.'],
      ['--from <rev>', 'The commits of <rev>..HEAD, which does not move from day to day.'],
      ['<file>...', 'Measure only these stamped files, and break each down by dependency.'],
    ],
    reads: 'the configuration file, the docstamp blocks, the file tree and git history.',
    writes: 'nothing.',
    examples: [{ args: ['stats'] }, { args: ['stats', '--from', 'v1.0.0', 'docs/guide.md'] }],
    exit: [
      ['0', 'the statistics were listed.'],
      ['2', 'E_HISTORY, an invalid file, or an error.'],
    ],
    related: ['suggest', 'patterns'],
  },
  suggest: {
    synopsis: [
      'docstamp suggest [--json] [--max-files <n>] [--cwd <dir>]',
      '  (--all [--limit <n>] | [--write] <file>...)',
    ],
    summary: 'Propose dependencies from the paths each file mentions.',
    description: `
Reads each named file and proposes its dependencies from the repository paths it mentions (code
spans, links, paths in the prose; a plugin that claims the file and has a mentions function reads
it in its own syntax instead), with the number of files each pattern selects and its stale
rate over the last 30 days (n/a without git history). Generic files such as package.json and
ignored paths are not proposed. A glob that selects test files is followed by exclusions of them
(!<scope>/**/*.test.* and the like). For a file that already declares dependencies, a status column
says declared (the same pattern), covered (the declared patterns already select its files) or new,
and only declared lines list the declared patterns it no longer mentions.

With --all it reads every file that has a declaration, configured or inline, and prints only the
proposals with status new, grouped by file: the paths a doc mentions that no declaration covers. It
prints nothing when there are none, and never writes. The text shows the first 10 rows over all
files and says how many were left out: fix those, then run again (--limit changes the count).

A directory or glob that selects more than 50 files is not proposed: it would make the doc stale
on most commits. It is listed as a skipped line, and the files the doc mentions below it are still
proposed (--max-files changes the limit).

Read the proposal before keeping it: a mention can be an illustration. It is the quick way to enroll an existing doc: suggest --write, review, then update.`,
    options: [
      [
        '--all',
        'Propose for every file that has a declaration and print only the new proposals. Not with ' +
          'file arguments or --write.',
      ],
      [
        '--limit <n>',
        'With --all, print at most <n> rows over all files (default 10), then how many were left ' +
          'out; 0 prints all. --json is not limited.',
      ],
      [
        '--max-files <n>',
        'Skip a directory or glob that selects more than <n> files (default 50); 0 sets no ' +
          'limit. Skipped patterns are listed after the table, and --json has them in skipped.',
      ],
      JSON_OPTION,
      ROOT_OPTION,
      [
        '--write',
        'Write the proposal into the file as a docstamp block without hash, so the file stays ' +
          'unrecorded until reviewed. A block that already declares patterns keeps them, in ' +
          'order, and gains only new ones; an addition that would change what they select is ' +
          'left out. Refuses (E_USAGE) a block that has a hash, a file declared in the ' +
          'configuration file, and a block with use that cannot be extended line by line.',
      ],
      ['<file>...', 'The files to read. At least one, unless --all.'],
    ],
    reads: 'the configuration file, the named files, the file tree and git history (stale rate).',
    writes: 'with --write, the docstamp block of each named file that has a proposal.',
    examples: [
      {
        args: ['suggest', 'docs/notes.md'],
        out: `suggest docs/notes.md
  pattern      files   stale
  src/hash.ts      1  0.5000
`,
      },
      {
        args: ['suggest', 'docs/guide.md'],
        out: `suggest docs/guide.md
  pattern      files   stale  status
  src/cli.ts       1  1.0000  covered
  src/hash.ts      1  0.5000  covered
  only declared  src
  only declared  !src/**/*.test.ts
`,
      },
      { args: ['suggest', '--all'] },
      { args: ['suggest', '--write', 'docs/notes.md'] },
    ],
    exit: [['0', 'the proposal was listed, even when it is empty.'], ERROR_EXIT],
    related: ['start', 'inline', 'stats'],
  },
  help: {
    synopsis: [
      'docstamp help [<command> | <topic>]',
      'docstamp help diagnostics <code>',
      'docstamp <command> --help',
      'docstamp --help',
    ],
    summary: 'Print the index, a command page or a topic page.',
    description: `
Without a name: the index of commands and topics. With a command or topic: its page. With
diagnostics and a code: that code alone. With --json and no name, the index as JSON: the commands
and the topics, each with its summary. It reads no file. --help anywhere before -- prints the
page of the command word given, or the index when there is none. A mistyped command (a first word
one or two edits from a command name that names no file, such as updte) is E_USAGE with exit 2,
with or without --help.`,
    options: [
      ['--json', 'With no name: print the index as one JSON document (docstamp help json).'],
    ],
    reads: 'nothing.',
    writes: 'nothing.',
    examples: [
      { args: ['help', 'start'] },
      { args: ['update', '--help'] },
      { args: ['help', 'diagnostics', 'E_EMPTY_PATTERN'] },
    ],
    exit: [
      ['0', 'the page was printed.'],
      ['2', 'an unknown name (E_USAGE lists the names).'],
    ],
    related: ['start', 'concepts', 'agents'],
  },
  version: {
    synopsis: ['docstamp version', 'docstamp --version'],
    summary: 'Print the installed version.',
    description: 'Prints the version of the installed package. It reads no file.',
    options: [],
    reads: 'nothing.',
    writes: 'nothing.',
    examples: [{ args: ['version'] }],
    exit: [['0', 'always.']],
    related: ['help'],
  },
};
