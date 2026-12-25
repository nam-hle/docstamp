import { Raised } from '../core/diagnostics.ts';
import type { Result } from '../core/types.ts';
import { selectionChanges } from '../engine/selection.ts';
import type { Host } from '../host/host.ts';
import { resolveSelector } from '../config/shorthand.ts';
import { changedSince } from '../history/changes.ts';
import { createReviewedCache, type ReviewedCache } from '../history/reviewed.ts';
import { checkChunks, nextCommands } from '../report/text.ts';
import { admits, determineRoot, resolveCwd } from '../universe/walk.ts';
import type { Args } from './args.ts';
import { emit, hasError, type Output } from './emit.ts';
import { evaluateAll, type Evaluated } from './evaluate.ts';
import type { Io } from './io.ts';
import { rootFromCwd, selectResults } from './paths.ts';
import { uncoveredPaths } from './coverage.ts';
import { undeclaredPaths } from './undeclared.ts';

// SPEC §12.3: what the reports of one run share
export interface ReportMemo {
  readonly whitespace: Map<string, boolean>;
  readonly reviewed: ReviewedCache;
}

export const createReportMemo = (): ReportMemo => ({
  whitespace: new Map(),
  reviewed: createReviewedCache(),
});

// SPEC §12.3
export function withChanges(
  host: Host,
  root: string,
  result: Result,
  evaluated: Evaluated,
  memo: ReportMemo,
): Result {
  const declaration = evaluated.declarations.find((b) => b.file === result.file);
  const inline = declaration?.inline;
  const entry = inline ? inline.recorded : evaluated.lock.entries.get(result.file);
  if (result.state !== 'stale' || !result.reasons.includes('content-changed') || !entry) {
    return result;
  }
  const probe = declaration?.selected?.length
    ? evaluated.fragmentProbe(declaration.selected)
    : undefined;
  const report = changedSince(
    host.git(root),
    result,
    entry,
    inline !== undefined,
    memo.whitespace,
    probe,
    (shorthand) => {
      const resolved = resolveSelector(evaluated.plugins, result.file, shorthand);
      return 'select' in resolved ? resolved.select : null;
    },
    evaluated.script,
    {
      admits: admits(evaluated.universe, evaluated.configDir),
      isStamped: (path) => evaluated.universe.marked?.has(path) ?? false,
      cache: memo.reviewed,
    },
    evaluated.configDir,
  );
  if (report === null) return { ...result, changes: null };
  if ('unknown' in report) return { ...result, changes: null, changesUnknown: report.unknown };
  const { universe, presets, defaultPresets } = evaluated;
  const { ownThen } = report;
  const selection =
    ownThen === undefined
      ? null
      : selectionChanges(
          result.file,
          ownThen,
          presets,
          defaultPresets,
          universe.paths,
          result.resolved,
        );
  return {
    ...result,
    changes: report.changes,
    base: report.base,
    ...(report.edited === undefined ? {} : { edited: report.edited }),
    ...(report.configEdited === undefined ? {} : { configEdited: report.configEdited }),
    ...(selection === null ? {} : { selection }),
    ...(report.fragments === undefined ? {} : { fragments: report.fragments }),
  };
}

// SPEC §13.5
export function runCheck(
  host: Host,
  args: Extract<Args, { mode: 'check' }>,
  processCwd: string,
  io: Io,
): number {
  const empty: Output = {
    json: args.json,
    mode: 'check',
    evaluated: false,
    exitCode: 2,
    selected: [],
    global: [],
    text: '',
    ...(args.undeclared ? { undeclared: [] } : {}),
  };
  try {
    const cwd = resolveCwd(host, processCwd, args.cwd);
    const located = determineRoot(host, cwd);
    const { root } = located;
    const evaluated = evaluateAll(host, located, 'strict');
    const selected = selectResults(args.paths, cwd, root, evaluated.results, host.windows);
    const global = evaluated.global;
    const refused = hasError(global) || selected.some((r) => r.state === 'invalid');
    const undeclared = args.undeclared
      ? undeclaredPaths(
          host,
          root,
          evaluated.universe,
          selected,
          { declarations: evaluated.declarations, ignore: evaluated.undeclaredIgnore },
          evaluated.plugins,
        )
      : undefined;
    // SPEC §13.5: coverage is judged on a whole check only
    const uncovered =
      evaluated.coverage.length > 0 && args.paths.length === 0
        ? uncoveredPaths(evaluated.coverage, evaluated.universe.paths, evaluated.results)
        : undefined;
    const stale =
      selected.some((r) => r.state === 'stale') ||
      (undeclared?.length ?? 0) > 0 ||
      (uncovered?.length ?? 0) > 0;
    const exitCode = refused ? 2 : stale ? 1 : 0;
    const memo = createReportMemo();
    const reported = selected.map((r) => withChanges(host, root, r, evaluated, memo));
    const fromCwd = rootFromCwd(cwd, root, host.windows);
    const chunks = checkChunks(reported, global, {
      cwd: args.cwd,
      quiet: args.quiet,
      rootFromCwd: fromCwd,
      inline: new Set(evaluated.declarations.filter((b) => b.inline).map((b) => b.file)),
      undeclared,
      uncovered,
      limit: args.limit,
    });
    return emit(io, {
      ...empty,
      evaluated: true,
      onlyStale: args.onlyStale,
      exitCode,
      selected: reported,
      global,
      chunks,
      next: nextCommands(reported, args.cwd, fromCwd),
      ...(undeclared === undefined ? {} : { undeclared }),
      ...(uncovered === undefined ? {} : { uncovered }),
    });
  } catch (e) {
    if (!(e instanceof Raised)) throw e;
    return emit(io, { ...empty, global: e.diagnostics });
  }
}
