import { canonicalForm, sortDiagnostics } from '../core/diagnostics.ts';
import { comparePaths, sortPaths } from '../core/order.ts';
import { needsQuoting, quote, shellQuote } from '../core/quote.ts';
import type {
  Change,
  Diagnostic,
  FragmentChange,
  Result,
  ReverseDependent,
  ReverseEntry,
} from '../core/types.ts';
import type { FileStats } from '../engine/stats.ts';
import type { NextCommand, StatsWindow } from './json.ts';

// SPEC §14.2
export function shown(s: string): string {
  return needsQuoting(s) || /[ ()]/u.test(s) ? quote(s) : s;
}

// SPEC §14.3: a Diagnostic subject as written; a "\" alone does not quote it
function shownSubject(s: string): string {
  const rest = s.replaceAll('\\', '');
  return shown(rest) === rest ? s : shown(s);
}

const LABEL = { ok: 'OK', stale: 'STALE', invalid: 'INVALID' } as const;
const GROUP_MIN = 5;
const NEXT_MAX = 10;
const REVIEW_PATH_MAX = 10;
const LITERAL_NEEDED = /^:|[*?[\\]/u;

export interface CheckTextOptions {
  cwd?: string;
  next?: boolean;
  quiet?: boolean;
  rootFromCwd?: string;
  // SPEC §14.3.3: the files whose Declaration is inline
  inline?: ReadonlySet<string>;
  // SPEC §14.3: the mentioned paths nothing declares, when --undeclared is given
  undeclared?: readonly { readonly file: string; readonly path: string }[];
  // SPEC §14.3: the files of `coverage` no Declaration depends on
  uncovered?: readonly string[];
  // SPEC §13.5: the undeclared lines printed; 0 prints all
  limit?: number;
}

export interface Chunk {
  readonly stream: 'stdout' | 'stderr';
  readonly text: string;
}

const directoryOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1);

interface Entry {
  readonly status: Change['status'] | 'renamed';
  readonly path: string;
  readonly to?: string;
  readonly whitespaceOnly: boolean;
}

// SPEC §14.3.1: a pair is one renamed entry at its deleted path
function entriesOf(changes: readonly Change[]): Entry[] {
  return changes
    .filter((c) => c.pair === undefined || c.status === 'deleted')
    .map((c) => (c.pair === undefined ? c : { ...c, status: 'renamed', to: c.pair }));
}

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const RANK = { modified: 0, added: 0, deleted: 1, renamed: 2 } as const;

// SPEC §14.3.1: the run of an entry, or null when it is in none
function runOf(e: Entry): { key: string; head: string } | null {
  const dir = directoryOf(e.path);
  if (e.status === 'modified' || dir === '') return null;
  if (e.status !== 'renamed') return { key: `${e.status}\0${dir}`, head: shown(dir) };
  const to = directoryOf(e.to!);
  if (to === '' || to === dir || nameOf(e.to!) !== nameOf(e.path)) return null;
  return { key: `renamed\0${dir}\0${to}`, head: `${shown(dir)} -> ${shown(to)}` };
}

// SPEC §14.3.1
export function changeLines(changes: readonly Change[]): string[] {
  const entries = entriesOf(changes);
  const sizes = new Map<string, number>();
  for (const e of entries) {
    const run = runOf(e);
    if (run !== null) sizes.set(run.key, (sizes.get(run.key) ?? 0) + 1);
  }
  const lines: Array<{ sort: string; rank: number; line: string }> = [];
  const grouped = new Set<string>();
  for (const e of entries) {
    const run = runOf(e);
    const size = run === null ? 0 : (sizes.get(run.key) ?? 0);
    const status = e.status.padEnd(8);
    if (run === null || size < GROUP_MIN) {
      const marker = e.whitespaceOnly ? ' (whitespace only)' : '';
      const target = e.to === undefined ? '' : ` -> ${shown(e.to)}`;
      const line = `  ${status}  ${shown(e.path)}${target}${marker}\n`;
      lines.push({ sort: e.path, rank: 0, line });
    } else if (!grouped.has(run.key)) {
      grouped.add(run.key);
      const line = `  ${status}  ${run.head}  (${size} files)\n`;
      lines.push({ sort: directoryOf(e.path), rank: RANK[e.status], line });
    }
  }
  lines.sort((a, b) => comparePaths(a.sort, b.sort) || a.rank - b.rank);
  return lines.map((entry) => entry.line);
}

// SPEC §14.3.1: rename lines shown in full by an earlier block become one same line
function withoutRepeatedRenames(
  lines: readonly string[],
  r: Result,
  shownBy: Map<string, string>,
): string[] {
  const renames = lines.filter((line) => line.startsWith('  renamed   '));
  if (renames.length < 2) return [...lines];
  const key = renames.join('');
  const first = shownBy.get(key);
  if (first === undefined) {
    shownBy.set(key, r.file);
    return [...lines];
  }
  const n = entriesOf(r.changes ?? []).filter((e) => e.status === 'renamed').length;
  const same = `  renamed   (same ${n} renames as ${shown(first)})\n`;
  const at = lines.indexOf(renames[0]!);
  return [...lines.slice(0, at), same, ...lines.filter((l, i) => i > at && !renames.includes(l))];
}

// SPEC §14.3: the Focus and Lines of each part that has them, in words
function partsOf(f: FragmentChange): string {
  const parts = (f.parts ?? []).flatMap(({ focus, lines }) => {
    const range = lines === undefined ? '' : `lines ${lines.start}-${lines.end}`;
    if (focus === undefined) return range === '' ? [] : [range];
    return [range === '' ? focus : `${focus} (${range})`];
  });
  return parts.length === 0 ? '' : `  ${parts.join('; ')}`;
}

// SPEC §14.3: one line per FragmentChange, after the change lines
function fragmentLines(r: Result): string {
  return (r.fragments ?? [])
    .map((f) => {
      const subject = shown(f.written ?? f.display ?? canonicalForm(f));
      return `  fragment  ${subject}  (${f.status})${partsOf(f)}\n`;
    })
    .join('');
}

// SPEC §14.3.4
function pathspecsOf(dependencies: readonly string[]): string[] | null {
  if (dependencies.some((pattern) => pattern.includes('{'))) return null;
  return dependencies.flatMap((pattern) => {
    const negated = pattern.startsWith('!');
    const glob = negated ? pattern.slice(1) : pattern;
    const magic = negated ? ':(exclude,glob)' : ':(glob)';
    const wildcard = /[*?[]/u.test(glob) && !glob.endsWith('**');
    return wildcard ? [`${magic}${glob}`, `${magic}${glob}/**`] : [`${magic}${glob}`];
  });
}

const pathArg = (path: string): string => (LITERAL_NEEDED.test(path) ? `:(literal)${path}` : path);

// SPEC §14.3: the edited line, the selection lines and the summary line
function headLines(r: Result): string {
  const changes = r.changes ?? [];
  const edited =
    (r.edited === undefined ? '' : `  edited    ${shown(r.edited)}  (dependency list)\n`) +
    (r.configEdited === undefined
      ? ''
      : `  edited    ${shown(r.configEdited)}  (configuration, may concern other files)\n`) +
    (r.selection ?? [])
      .map((s) => `  ${s.status.padEnd(8)}  ${shown(s.path)}  (selection)\n`)
      .join('');
  const entries = entriesOf(changes);
  const counts = (['modified', 'added', 'deleted', 'renamed'] as const)
    .map((status) => ({ status, n: entries.filter((e) => e.status === status).length }))
    .filter(({ n }) => n > 0)
    .map(({ status, n }) => `${n} ${status}`);
  return changes.length < GROUP_MIN ? edited : `${edited}  changed   ${counts.join(', ')}\n`;
}

// SPEC §14.3: why the changed files are not listed
const unknownLine = (r: Result): string =>
  r.changesUnknown === undefined
    ? ''
    : '  changes   unknown: no dependency differs from the review commit ' +
      '(rebase, squash or cherry-pick? preset or ignore rule edited?)\n';

// SPEC §14.3.4
export function reviewLine(r: Result, cwdArg?: string, rootFromCwd = ''): string {
  if (r.base === undefined || !r.changes) return '';
  const fragmentPaths = (r.fragments ?? []).map((f) => f.path);
  const { edited, configEdited } = r;
  if (
    r.changes.length === 0 &&
    edited === undefined &&
    configEdited === undefined &&
    fragmentPaths.length === 0
  ) {
    return '';
  }
  const byPath = r.changes.length <= REVIEW_PATH_MAX;
  const listed = byPath ? r.changes.map((c) => pathArg(c.path)) : pathspecsOf(r.dependencies);
  if (listed === null) return '';
  const carriers = [edited, configEdited].filter((path) => path !== undefined);
  const extra = [...new Set([...carriers, ...fragmentPaths])]
    .filter((path) => !r.changes!.some((c) => c.path === path))
    .map(pathArg);
  const args = [...listed, ...extra];
  // SPEC §14.3.4: git acts in the Root, so that the RepoPaths are relative to it
  const below = [cwdArg, rootFromCwd].filter((part) => part !== undefined && part !== '');
  const gitDir = below.length === 0 ? undefined : below.join('/');
  const git = gitDir === undefined ? 'git' : `git -C ${shellQuote(gitDir)}`;
  const review = `  review: ${git} diff -M ${r.base} -- ${args.map(shellQuote).join(' ')}\n`;
  const untracked = byPath ? r.changes.filter((c) => c.untracked === true) : [];
  if (untracked.length === 0) return review;
  const added = untracked.map((c) => shellQuote(pathArg(c.path))).join(' ');
  return `${review}  untracked: ${git} add -N -- ${added}\n`;
}

// SPEC §14.3: the Rule that made the Declaration, and its advisory note
function ruleLines(r: Result): string {
  if (r.rule === undefined) return '';
  const note = r.note === undefined ? '' : `  note      ${r.note}\n`;
  return `  rule      ${shown(r.rule)}\n${note}`;
}

// SPEC §14.3.3: the rule line follows the stale next: line
const RULE_LINE =
  '  run update only after the review, never --all just to pass; ' + 'see docstamp help agents\n';

const UNDECLARED_NEXT =
  'next: declare each mentioned path in its file, or stop mentioning it; see docstamp help suggest\n';

const UNCOVERED_NEXT =
  'next: make a declaration depend on each uncovered file, or narrow coverage in the ' +
  'configuration file\n';

// SPEC §14.3.3
function nextLine(lead: string, command: string, files: readonly string[], option: string): string {
  const listed = files.slice(0, NEXT_MAX).map(shown).join(' ');
  const more = files.length > NEXT_MAX ? `  and ${files.length - NEXT_MAX} more\n` : '';
  return `next: ${lead}, then run: docstamp ${command} ${listed}${option}\n${more}`;
}

// SPEC §14.3.3, §14.5: the commands of the next: lines, every file listed
export function nextCommands(
  selected: readonly Result[],
  cwdArg: string | undefined,
  rootFromCwd: string,
): NextCommand[] {
  const argument = (file: string) => (rootFromCwd === '' ? file : `${rootFromCwd}/${file}`);
  const option = cwdArg === undefined ? [] : ['--cwd', cwdArg];
  return (['stale', 'invalid'] as const).flatMap((state) => {
    const files = selected.filter((r) => r.state === state).map((r) => argument(r.file));
    if (files.length === 0) return [];
    const command = state === 'stale' ? 'update' : 'check';
    return [{ state, command: ['docstamp', command, ...files, ...option] }];
  });
}

// SPEC §14.3, §14.3.2
export function checkChunks(
  selected: readonly Result[],
  global: readonly Diagnostic[],
  {
    cwd: cwdArg,
    next: withNext = true,
    quiet = false,
    rootFromCwd = '',
    inline = new Set<string>(),
    undeclared = [],
    uncovered = [],
    limit = 0,
  }: CheckTextOptions = {},
): Chunk[] {
  const chunks: Chunk[] = [];
  const emit = (stream: Chunk['stream'], text: string) => {
    if (text !== '') chunks.push({ stream, text });
  };
  emit('stderr', diagnosticsText(global));
  const renamesShownBy = new Map<string, string>();
  for (const r of selected) {
    if (r.state !== 'ok') {
      let block = `${LABEL[r.state].padEnd(9)}${shown(r.file)}`;
      block += r.state === 'stale' ? `  (${r.reasons.join(', ')})\n` : '\n';
      if (r.state === 'stale') {
        block += ruleLines(r);
        if (
          r.changes &&
          (r.changes.length > 0 ||
            r.edited !== undefined ||
            r.configEdited !== undefined ||
            (r.fragments?.length ?? 0) > 0)
        ) {
          const lines = withoutRepeatedRenames(changeLines(r.changes), r, renamesShownBy);
          block +=
            headLines(r) + lines.join('') + fragmentLines(r) + reviewLine(r, cwdArg, rootFromCwd);
        } else block += dependsLines(r) + unknownLine(r);
      }
      emit('stdout', block);
    }
    emit('stderr', diagnosticsText(r.diagnostics));
  }
  const argument = (file: string) => (rootFromCwd === '' ? file : `${rootFromCwd}/${file}`);
  const files = (state: Result['state']) =>
    selected.filter((r) => r.state === state).map((r) => argument(r.file));
  const [stale, invalid] = [files('stale'), files('invalid')];
  if (!quiet || stale.length + invalid.length > 0) {
    const ok = selected.length - stale.length - invalid.length;
    emit('stdout', `${ok} ok, ${stale.length} stale, ${invalid.length} invalid\n`);
  }
  if (withNext) {
    const option = cwdArg === undefined ? '' : ` --cwd ${shown(cwdArg)}`;
    if (stale.length > 0) {
      const lead = 'review each stale file against its dependencies';
      emit('stdout', nextLine(lead, 'update', stale, option) + RULE_LINE);
    }
    if (invalid.length > 0) {
      const invalidFiles = selected.filter((r) => r.state === 'invalid').map((r) => r.file);
      const inlineCount = invalidFiles.filter((file) => inline.has(file)).length;
      const what =
        inlineCount === 0
          ? 'the configuration'
          : inlineCount === invalidFiles.length
            ? 'the docstamp block'
            : 'the configuration or docstamp block';
      emit('stdout', nextLine(`fix ${what} of each invalid file`, 'check', invalid, option));
    }
  }
  if (undeclared.length > 0) {
    // SPEC §13.5, §14.3: limit 0 prints every line
    const shownCount = limit === 0 ? undeclared.length : Math.min(limit, undeclared.length);
    const lines = undeclared
      .slice(0, shownCount)
      .map((u) => `UNDECLARED ${shown(u.file)}  mentions ${shown(u.path)}\n`);
    const left = undeclared.length - shownCount;
    const more = left === 0 ? '' : `... and ${left} more. Fix these, then run again.\n`;
    emit('stdout', lines.join('') + more + UNDECLARED_NEXT);
  }
  if (uncovered.length > 0) {
    // SPEC §14.3: every element, whatever the limit
    const lines = uncovered.map((path) => `UNCOVERED  ${shown(path)}\n`);
    emit('stdout', `${lines.join('')}${uncovered.length} uncovered\n${UNCOVERED_NEXT}`);
  }
  return chunks;
}

// SPEC §14.3
export function checkText(selected: readonly Result[], options: CheckTextOptions = {}): string {
  return checkChunks(selected, [], options)
    .filter((chunk) => chunk.stream === 'stdout')
    .map((chunk) => chunk.text)
    .join('');
}

// SPEC §14.3, §14.6: one depends line per effective pattern, with its Preset, then per selected
function dependsLines(r: Result): string {
  const patterns = r.dependencies.map((c, i) => {
    const preset = r.origins?.[i] ?? null;
    return `  depends   ${shown(c)}${preset === null ? '' : ` (preset ${shown(preset)})`}\n`;
  });
  const selected = (r.selected ?? []).map(
    (entry) => `  depends   ${shown(entry.written ?? entry.display ?? canonicalForm(entry))}\n`,
  );
  return [...patterns, ...selected].join('');
}

// SPEC §14.6
export function listText(selected: readonly Result[]): string {
  let out = '';
  for (const r of selected) {
    out += `${shown(r.file)}\n`;
    if (r.state === 'invalid') continue;
    out += ruleLines(r) + dependsLines(r);
    for (const f of r.resolved) out += `  resolved  ${shown(f)}\n`;
  }
  return out;
}

// SPEC §14.4: what changed since each target's last review, or a note that nothing did
export function reviewInputText(
  targets: readonly Result[],
  wasOk: ReadonlySet<string>,
  withNotes: boolean,
): string {
  const renamesShownBy = new Map<string, string>();
  return targets
    .map((r) => {
      if (wasOk.has(r.file)) {
        return withNotes
          ? `note: no dependency of ${shown(r.file)} differs from its last reviewed state\n`
          : '';
      }
      const known =
        r.changes &&
        (r.changes.length > 0 ||
          r.edited !== undefined ||
          r.configEdited !== undefined ||
          (r.fragments?.length ?? 0) > 0);
      const title = `changed since last review: ${shown(r.file)}\n`;
      if (!known) return r.changesUnknown === undefined ? '' : title + unknownLine(r);
      const lines = withoutRepeatedRenames(changeLines(r.changes!), r, renamesShownBy);
      return title + headLines(r) + lines.join('') + fragmentLines(r);
    })
    .join('');
}

// SPEC §14.4
export function updateText(
  written: readonly string[],
  unchanged: readonly string[],
  removed: readonly string[],
  dryRun = false,
): string {
  // SPEC §14.4: --dry-run says what a Write would do
  const [write, remove] = dryRun ? ['would write', 'would remove'] : ['written', 'removed'];
  const targets = [
    ...written.map((file) => ({ file, label: `${write}  ` })),
    ...unchanged.map((file) => ({ file, label: 'unchanged  ' })),
  ];
  const order = sortPaths(targets.map((t) => t.file));
  return (
    order.map((file) => `${targets.find((t) => t.file === file)!.label}${shown(file)}\n`).join('') +
    sortPaths(removed)
      .map((d) => `${remove}  ${shown(d)}\n`)
      .join('')
  );
}

// SPEC §14.3
export function diagnosticsText(ds: readonly Diagnostic[]): string {
  return sortDiagnostics(ds)
    .map((d) => {
      const parts: string[] = [d.severity, d.code];
      if (d.file !== '') parts.push(shown(d.file));
      if (d.subject !== '') parts.push(shownSubject(d.written ?? d.display ?? d.subject));
      const tag = d.pluginCode === undefined ? '' : ` [${d.pluginCode}]`;
      return `${parts.join(': ')}: ${d.message}${tag}\n`;
    })
    .join('');
}

// SPEC §14.7
function reverseRows(dependents: readonly ReverseDependent[], depth: number): string {
  const names = dependents.map((d) => shown(d.file));
  const width = Math.max(0, ...names.map((n) => n.length));
  let out = '';
  dependents.forEach((d, i) => {
    const where = d.below === true ? ' (listed below)' : ' (listed above)';
    const mark = d.cycle === true ? ' (cycle)' : d.repeated === true ? where : '';
    const via = d.via
      .map((entry) => shown(d.written?.get(entry) ?? d.display?.get(entry) ?? entry))
      .join(', ');
    out += `${'  '.repeat(depth + 1)}${names[i]!.padEnd(width)}   via ${via}${mark}\n`;
    out += reverseRows(d.dependents ?? [], depth + 1);
  });
  return out;
}

// SPEC §14.7
export function reverseText(entries: readonly ReverseEntry[]): string {
  let out = '';
  for (const entry of entries) {
    out += `${shown(entry.file)}\n`;
    if (entry.dependents.length === 0) out += '  (no dependents)\n';
    out += reverseRows(entry.dependents, 0);
  }
  return out;
}

const fixed4 = (tenThousandths: number): string =>
  `${Math.floor(tenThousandths / 10000)}.${String(tenThousandths % 10000).padStart(4, '0')}`;

// SPEC §14.8
// SPEC §14.8: the legend line
const STATS_LEGEND =
  'legend: patterns declared, files they select, commits and distinct days that would make ' +
  'the file stale; stale = commits / window commits; sweep = share of those commits that ' +
  'touch over 200 paths';

export function statsText(files: readonly FileStats[], window: StatsWindow): string {
  const rows = files.map((f) => [
    shown(f.file),
    String(f.patterns),
    String(f.resolvedCount),
    String(f.staleCommits),
    String(f.days),
    fixed4(f.staleRate),
    fixed4(f.sweepShare),
  ]);
  const table =
    files.length === 0
      ? []
      : [['file', 'patterns', 'files', 'commits', 'days', 'stale', 'sweep'], ...rows];
  const widths = [0, 1, 2, 3, 4, 5, 6].map((c) =>
    Math.max(0, ...table.map((row) => row[c]!.length)),
  );
  let out = table
    .map((row) =>
      row
        .map((cell, c) => (c === 0 ? cell.padEnd(widths[c]!) : cell.padStart(widths[c]!)))
        .join('  ')
        .trimEnd(),
    )
    .map((line) => `${line}\n`)
    .join('');
  const where =
    window.kind === 'days'
      ? `in the last ${window.value.slice(0, -1)} days`
      : `in ${shown(`${window.value}..HEAD`)}`;
  out += `window: ${window.commits} commits ${where}, ${window.untouched} make no file stale\n`;
  if (files.length > 0) out += `${STATS_LEGEND}\n`;
  for (const f of files) out += breakdownText(f);
  return out;
}

// SPEC §14.8: the breakdown of a file whose dependencies were asked for
function breakdownText(f: FileStats): string {
  if (f.dependencies === undefined) return '';
  const table = [
    ['dependency', 'commits', 'only'],
    ...f.dependencies.map((d) => [
      `${shown(d.written ?? d.display ?? d.dependency)}${d.preset === null ? '' : ` (preset ${shown(d.preset)})`}`,
      String(d.commits),
      String(d.only),
    ]),
  ];
  const widths = [0, 1, 2].map((c) => Math.max(...table.map((row) => row[c]!.length)));
  const lines = table.map((row) =>
    row
      .map((cell, c) => (c === 0 ? cell.padEnd(widths[c]!) : cell.padStart(widths[c]!)))
      .join('  ')
      .trimEnd(),
  );
  return `\n${shown(f.file)}\n${lines.map((line) => `${line}\n`).join('')}`;
}
