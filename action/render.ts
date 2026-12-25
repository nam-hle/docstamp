export const MARKER = '<!-- docstamp -->';

interface Diagnostic {
  code: string;
  severity: string;
  file: string | null;
  subject: string | null;
  message: string;
  pluginCode?: string;
  written?: string;
}

interface Change {
  status: string;
  path: string;
  via: string[];
  pair?: string;
  whitespaceOnly?: boolean;
}

interface FileReport {
  file: string;
  state: 'ok' | 'stale' | 'invalid';
  reasons: string[];
  dependencies: string[];
  changes: Change[] | null;
  dependenciesEdited?: boolean;
  selection?: { status: string; path: string }[];
  fragments?: {
    path: string;
    select: unknown;
    written?: string;
    status: string;
    parts?: { focus?: string; lines?: { start: number; end: number } }[];
  }[];
  diagnostics: Diagnostic[];
}

type State = 'stale' | 'invalid';

export interface Report {
  version: number;
  exitCode: number;
  summary?: { ok: number; stale: number; invalid: number };
  files: FileReport[];
  diagnostics: Diagnostic[];
  next?: { state: string; command: string[] }[];
}

const LIMIT = 60_000;
const MAX_CHANGES = 50;
const code = (text: string): string => `\`${text}\``;
const SAFE = /^[A-Za-z0-9_./:@%+=,-]+$/u;
const quoted = (text: string): string =>
  SAFE.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`;

// The report names files from the Root, a command from the working directory (SPEC §14.3.3): what
// the first file of a `next` command has before its name is the way from the one to the other
const rootPrefix = (report: Report, state: State): string => {
  const file = report.files.find((found) => found.state === state)?.file;
  const argument = report.next?.find((next) => next.state === state)?.command[2];
  if (file === undefined || argument === undefined || !argument.endsWith(`/${file}`)) return '';
  return argument.slice(0, -file.length);
};

// the command that names a file the way docstamp reads it: from the working directory
const command = (verb: string, file: string, workingDirectory: string): string => {
  const dir = workingDirectory.replace(/^(\.\/)+/u, '').replace(/\/+$/u, '');
  if (dir === '' || dir === '.') return `docstamp ${verb} ${quoted(file)}`;
  return `docstamp ${verb} ${quoted(file)} --cwd ${quoted(dir)}`;
};

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`;

const renderDiagnostic = (diagnostic: Diagnostic): string => {
  const named = diagnostic.written ?? diagnostic.subject;
  const subject = named === null ? '' : ` ${code(named)}`;
  const tag = diagnostic.pluginCode === undefined ? '' : ` [${diagnostic.pluginCode}]`;
  return `- ${code(diagnostic.code)}${subject}: ${diagnostic.message}${tag}`;
};

const changeLines = (changes: Change[]): string[] => {
  const pairedAdditions = new Set(
    changes.flatMap((change) => (change.pair === undefined ? [] : [change.pair])),
  );
  return changes.flatMap((change) => {
    if (change.status === 'added' && pairedAdditions.has(change.path)) return [];
    if (change.pair !== undefined) {
      return [`- renamed ${code(change.path)} -> ${code(change.pair)}`];
    }
    const via = change.via.map(code).join(', ');
    return [`- ${change.status} ${code(change.path)} (via ${via})`];
  });
};

const capped = (lines: string[]): string[] =>
  lines.length <= MAX_CHANGES
    ? lines
    : [...lines.slice(0, MAX_CHANGES), `- ... and ${lines.length - MAX_CHANGES} more`];

const patternLines = (file: FileReport, intro: string): string[] => [
  intro,
  ...file.dependencies.map((pattern) => `- ${code(pattern)}`),
];

const renderStale = (file: FileReport, root: string, prefix: string): string[] => {
  const edited = file.dependenciesEdited === true ? ['- its dependency list was edited'] : [];
  const selection = (file.selection ?? []).map(
    (entry) => `- ${entry.status} ${code(entry.path)} (selection)`,
  );
  const fragments = (file.fragments ?? []).map((entry) => {
    const subject = code(entry.written ?? `${entry.path}#${JSON.stringify(entry.select)}`);
    const parts = (entry.parts ?? []).flatMap(({ focus, lines }) => {
      const range = lines === undefined ? '' : `lines ${lines.start}-${lines.end}`;
      if (focus === undefined) return range === '' ? [] : [range];
      return [range === '' ? focus : `${focus} (${range})`];
    });
    return `- fragment ${subject} (${entry.status})${parts.length === 0 ? '' : `: ${parts.join('; ')}`}`;
  });
  const unknown = file.reasons.includes('unrecorded')
    ? 'No lock entry yet, so the file was never reviewed. Review it against these dependencies:'
    : 'Git history is not available, so the changed files are unknown. Diff these dependencies:';
  const body =
    file.changes === null
      ? [...edited, ...selection, ...patternLines(file, unknown)]
      : [...edited, ...selection, ...capped(changeLines(file.changes)), ...fragments];
  const next = `After review: ${code(command('update', `${prefix}${file.file}`, root))}`;
  return [`#### ${code(file.file)} (stale)`, '', ...body, '', next];
};

const renderInvalid = (file: FileReport, root: string, prefix: string): string[] => [
  `#### ${code(file.file)} (invalid)`,
  '',
  ...file.diagnostics.map(renderDiagnostic),
  '',
  `After the fix: ${code(command('check', `${prefix}${file.file}`, root))}`,
];

const fit = (lines: string[]): string => {
  const kept: string[] = [];
  let size = 0;
  for (const [index, line] of lines.entries()) {
    if (size + line.length + 1 > LIMIT) {
      kept.push('', `... and ${lines.length - index} more lines, see the job log.`);
      break;
    }
    kept.push(line);
    size += line.length + 1;
  }
  return kept.join('\n');
};

export const renderComment = (report: Report, root = '.'): string => {
  const stale = report.files.filter((file) => file.state === 'stale');
  const invalid = report.files.filter((file) => file.state === 'invalid');
  const globalErrors = report.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');

  if (report.exitCode === 0) {
    const total = report.summary === undefined ? report.files.length : report.summary.ok;
    return `${MARKER}\n### docstamp\n\nAll ${plural(total, 'file')} are up to date.\n`;
  }

  const heading: string[] = [];
  if (stale.length > 0) {
    heading.push(`${plural(stale.length, 'file')} ${stale.length === 1 ? 'needs' : 'need'} review`);
  }
  if (invalid.length > 0) heading.push(`${plural(invalid.length, 'file')} invalid`);
  if (heading.length === 0) heading.push('the check failed');
  const silent = stale.length === 0 && invalid.length === 0 && globalErrors.length === 0;
  const unexplained = silent
    ? [`docstamp exited with code ${report.exitCode} and reported no error; see the job log.`, '']
    : [];

  const toUpdate = rootPrefix(report, 'stale');
  const toCheck = rootPrefix(report, 'invalid');
  const lines = [
    MARKER,
    `### docstamp: ${heading.join(', ')}`,
    '',
    ...(globalErrors.length > 0 ? [...globalErrors.map(renderDiagnostic), ''] : []),
    ...unexplained,
    ...stale.flatMap((file) => [...renderStale(file, root, toUpdate), '']),
    ...invalid.flatMap((file) => [...renderInvalid(file, root, toCheck), '']),
  ];
  const footer =
    stale.length === 0
      ? ''
      : [
          '',
          'Review each stale file against its dependencies, then run `docstamp update <file>`.',
          'Run update only after the review, never `--all` just to pass.',
        ].join('\n');
  return `${fit(lines)}${footer}\n`;
};
