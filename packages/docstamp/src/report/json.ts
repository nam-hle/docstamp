import { sortDiagnostics } from '../core/diagnostics.ts';
import { comparePaths } from '../core/order.ts';
import { quote } from '../core/quote.ts';
import type {
  Diagnostic,
  Json as CoreJson,
  Result,
  ReverseDependent,
  ReverseEntry,
} from '../core/types.ts';
import type { FileStats } from '../engine/stats.ts';

export interface JsonDoc {
  mode: 'check' | 'update';
  evaluated?: boolean;
  onlyStale?: boolean;
  exitCode: number;
  selected: readonly Result[];
  diagnostics: readonly Diagnostic[];
  written?: ReadonlySet<string>;
  removed?: readonly string[];
  undeclared?: readonly { readonly file: string; readonly path: string }[];
  uncovered?: readonly string[];
  next?: readonly NextCommand[];
  dryRun?: boolean;
}

// SPEC §14.5: a next: line of §14.3.3 as data
export interface NextCommand {
  readonly state: 'stale' | 'invalid';
  readonly command: readonly string[];
}

export type Json = null | boolean | number | string | readonly Json[] | JsonObject;
type JsonObject = { readonly members: ReadonlyArray<readonly [string, Json]> };

export const obj = (members: Array<[string, Json]>): JsonObject => ({ members });

export function render(value: Json, indent: string): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'number') {
    return String(value);
  }
  if (typeof value === 'string') return quote(value);
  const inner = `${indent}  `;
  if (!Array.isArray(value)) {
    const { members } = value as JsonObject;
    if (members.length === 0) return '{}';
    const lines = members.map(([k, v]) => `${inner}${quote(k)}: ${render(v, inner)}`);
    return `{\n${lines.join(',\n')}\n${indent}}`;
  }
  const items = value as readonly Json[];
  if (items.length === 0) return '[]';
  return `[\n${items.map((x) => `${inner}${render(x, inner)}`).join(',\n')}\n${indent}]`;
}

// SPEC §14.5: `written`, only for a Selected Dependency that has a written form
const writtenMember = (written: string | undefined): Array<[string, Json]> =>
  written === undefined ? [] : [['written', written]];

export const diagJson = (d: Diagnostic): JsonObject =>
  obj([
    ['code', d.code],
    ['severity', d.severity],
    ['file', d.file === '' ? null : d.file],
    ['subject', d.subject === '' ? null : d.subject],
    ['message', d.message],
    ...(d.pluginCode === undefined
      ? []
      : ([['pluginCode', d.pluginCode]] as Array<[string, Json]>)),
    ...writtenMember(d.written),
  ]);

// SPEC §14.5: `use` and `origins`, only for a file that uses a Preset, a default one included
function presetMembers(r: Result): Array<[string, Json]> {
  const defaulted = (r.origins ?? []).some((origin) => origin !== null);
  if ((r.use ?? []).length === 0 && !defaulted) return [];
  return [
    ['use', [...(r.use ?? [])]],
    ['origins', r.dependencies.map((_, i) => r.origins?.[i] ?? null)],
  ];
}

// SPEC §14.5: `rule` and `note`, only for a file that a Rule made
function ruleMembers(r: Result): Array<[string, Json]> {
  if (r.rule === undefined) return [];
  return [['rule', r.rule], ...(r.note === undefined ? [] : [['note', r.note] as [string, Json]])];
}

// SPEC §14.5: `select` as the plain value, Map keys in path order
function selectJson(value: CoreJson): Json {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return (value as readonly CoreJson[]).map(selectJson);
  const map = value as { readonly [key: string]: CoreJson };
  return obj(
    Object.keys(map)
      .sort(comparePaths)
      .map((key): [string, Json] => [key, selectJson(map[key] as CoreJson)]),
  );
}

// SPEC §14.5: `selected`, only for a file with Selected Dependencies
function selectedMembers(r: Result): Array<[string, Json]> {
  if (r.selected === undefined || r.selected.length === 0) return [];
  return [
    [
      'selected',
      r.selected.map((entry) =>
        obj([
          ['path', entry.path],
          ['select', selectJson(entry.select)],
          ...writtenMember(entry.written),
        ]),
      ),
    ],
  ];
}

// SPEC §14.5
export function jsonText(doc: JsonDoc): string {
  const count = (s: Result['state']) => doc.selected.filter((r) => r.state === s).length;
  const listed =
    doc.onlyStale === true ? doc.selected.filter((r) => r.state !== 'ok') : doc.selected;
  const dependents = listed.map((r) => {
    const members: Array<[string, Json]> = [
      ['file', r.file],
      ['state', r.state],
      ['reasons', [...r.reasons]],
      ['dependencies', [...r.dependencies]],
      ...presetMembers(r),
      ...ruleMembers(r),
      ...selectedMembers(r),
      [
        'changes',
        r.changes
          ? r.changes.map((c) =>
              obj([
                ['status', c.status],
                ['path', c.path],
                ['via', [...c.via]],
                ...(c.whitespaceOnly ? [['whitespaceOnly', true] as [string, Json]] : []),
                ...(c.pair === undefined ? [] : [['pair', c.pair] as [string, Json]]),
              ]),
            )
          : null,
      ],
      ...(r.changesUnknown === undefined
        ? []
        : [['changesUnknown', r.changesUnknown] as [string, Json]]),
      ...(r.edited === undefined ? [] : [['dependenciesEdited', true] as [string, Json]]),
      ...(r.configEdited === undefined ? [] : [['configurationEdited', true] as [string, Json]]),
      ...(r.selection === undefined
        ? []
        : [
            [
              'selection',
              r.selection.map((s) =>
                obj([
                  ['status', s.status],
                  ['path', s.path],
                ]),
              ),
            ] as [string, Json],
          ]),
      ...(r.fragments === undefined
        ? []
        : [
            [
              'fragments',
              r.fragments.map((f) =>
                obj([
                  ['path', f.path],
                  ['select', selectJson(f.select)],
                  ...writtenMember(f.written),
                  ['status', f.status],
                  ...(f.parts === undefined
                    ? []
                    : [
                        [
                          'parts',
                          f.parts.map((part) =>
                            obj([
                              ...(part.focus === undefined
                                ? []
                                : [['focus', part.focus] as [string, Json]]),
                              ...(part.lines === undefined
                                ? []
                                : [
                                    [
                                      'lines',
                                      obj([
                                        ['start', part.lines.start],
                                        ['end', part.lines.end],
                                      ]),
                                    ] as [string, Json],
                                  ]),
                            ]),
                          ),
                        ] as [string, Json],
                      ]),
                ]),
              ),
            ] as [string, Json],
          ]),
      ['diagnostics', sortDiagnostics(r.diagnostics).map(diagJson)],
    ];
    if (doc.mode === 'update') members.push(['written', doc.written?.has(r.file) ?? false]);
    return obj(members);
  });
  const top: Array<[string, Json]> = [
    ['version', 2],
    ['mode', doc.mode],
    ['exitCode', doc.exitCode],
    ...(doc.evaluated !== false
      ? [
          [
            'summary',
            obj([
              ['ok', count('ok')],
              ['stale', count('stale')],
              ['invalid', count('invalid')],
            ]),
          ] as [string, Json],
        ]
      : []),
    ['files', dependents],
    ['diagnostics', sortDiagnostics(doc.diagnostics).map(diagJson)],
  ];
  if (doc.mode === 'update') top.push(['removed', [...(doc.removed ?? [])]]);
  if (doc.mode === 'check') {
    const next = (doc.next ?? []).map((n) =>
      obj([
        ['state', n.state],
        ['command', [...n.command]],
      ]),
    );
    top.push(['next', next]);
  }
  if (doc.undeclared !== undefined) {
    top.push([
      'undeclared',
      doc.undeclared.map(({ file, path }) =>
        obj([
          ['file', file],
          ['path', path],
        ]),
      ),
    ]);
  }
  if (doc.uncovered !== undefined) top.push(['uncovered', [...doc.uncovered]]);
  if (doc.dryRun === true) top.push(['dryRun', true]);
  return `${render(obj(top), '')}\n`;
}

export interface ListJsonDoc {
  exitCode: number;
  selected: readonly Result[];
  diagnostics: readonly Diagnostic[];
}

// SPEC §14.5
export function listJsonText(doc: ListJsonDoc): string {
  const dependents = doc.selected.map((r) => {
    const members: Array<[string, Json]> = [
      ['file', r.file],
      ['dependencies', [...r.dependencies]],
    ];
    members.push(...presetMembers(r));
    members.push(...ruleMembers(r));
    members.push(...selectedMembers(r));
    members.push(['resolvedFiles', [...r.resolved]]);
    members.push(['diagnostics', sortDiagnostics(r.diagnostics).map(diagJson)]);
    return obj(members);
  });
  const top: Array<[string, Json]> = [
    ['version', 2],
    ['mode', 'list-dependencies'],
    ['exitCode', doc.exitCode],
    ['files', dependents],
    ['diagnostics', sortDiagnostics(doc.diagnostics).map(diagJson)],
  ];
  return `${render(obj(top), '')}\n`;
}

export interface ReverseJsonDoc {
  exitCode: number;
  entries: readonly ReverseEntry[];
  diagnostics: readonly Diagnostic[];
}

function dependentJson(d: ReverseDependent): JsonObject {
  const members: Array<[string, Json]> = [
    ['file', d.file],
    ['via', [...d.via]],
  ];
  if (d.dependents !== undefined) {
    members.push(['dependents', d.dependents.map(dependentJson)]);
    members.push(['cycle', d.cycle === true]);
    members.push(['repeated', d.repeated === true]);
  }
  return obj(members);
}

// SPEC §14.5
export function reverseJsonText(doc: ReverseJsonDoc): string {
  const files = doc.entries.map((e) =>
    obj([
      ['file', e.file],
      ['dependents', e.dependents.map(dependentJson)],
      ['diagnostics', sortDiagnostics(e.diagnostics).map(diagJson)],
    ]),
  );
  const top: Array<[string, Json]> = [
    ['version', 2],
    ['mode', 'list-dependents'],
    ['exitCode', doc.exitCode],
    ['files', files],
    ['diagnostics', sortDiagnostics(doc.diagnostics).map(diagJson)],
  ];
  return `${render(obj(top), '')}\n`;
}

export interface StatsWindow {
  readonly kind: 'days' | 'revision';
  readonly value: string;
  readonly commits: number;
  readonly untouched: number;
}

export interface StatsJsonDoc {
  exitCode: number;
  window: StatsWindow | null;
  files: readonly FileStats[];
  diagnostics: readonly Diagnostic[];
}

// SPEC §14.5: rates are integers of ten-thousandths in memory, JSON numbers on output
export function statsJsonText(doc: StatsJsonDoc): string {
  const { window } = doc;
  const files = doc.files.map((f) =>
    obj([
      ['file', f.file],
      ['patterns', f.patterns],
      ['resolvedCount', f.resolvedCount],
      ['staleCommits', f.staleCommits],
      ['days', f.days],
      ['staleRate', f.staleRate / 10000],
      ['sweepCommits', f.sweepCommits],
      ['sweepShare', f.sweepShare / 10000],
      ...(f.dependencies === undefined
        ? []
        : [
            [
              'dependencies',
              f.dependencies.map((d) =>
                obj([
                  ['dependency', d.dependency],
                  ...writtenMember(d.written),
                  ['commits', d.commits],
                  ['only', d.only],
                ]),
              ),
            ] as [string, Json],
            ...(f.dependencies.some((d) => d.preset !== null)
              ? [['origins', f.dependencies.map((d) => d.preset)] as [string, Json]]
              : []),
          ]),
      ['diagnostics', sortDiagnostics(f.diagnostics).map(diagJson)],
    ]),
  );
  const top: Array<[string, Json]> = [
    ['version', 2],
    ['mode', 'stats'],
    ['exitCode', doc.exitCode],
    [
      'window',
      window === null
        ? null
        : obj([
            ['kind', window.kind],
            ['value', window.value],
            ['commits', window.commits],
            ['untouched', window.untouched],
          ]),
    ],
    ['files', files],
    ['diagnostics', sortDiagnostics(doc.diagnostics).map(diagJson)],
  ];
  return `${render(obj(top), '')}\n`;
}
