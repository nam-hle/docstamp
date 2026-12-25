import { AT_ROOT, readConfig, type Place } from '../config/read-config.ts';
import { resolveSelector, resolveShorthands } from '../config/shorthand.ts';
import { Raised, diag, withRootHint } from '../core/diagnostics.ts';
import { comparePaths } from '../core/order.ts';
import type { CoverageEntry, Declaration, Diagnostic } from '../core/types.ts';
import type { Host } from '../host/host.ts';
import { expandPresets } from '../engine/presets.ts';
import { expandRules } from '../engine/rules.ts';
import { readInline } from '../inline/read-inline.ts';
import type { DocstampPlugin } from '../plugin/types.ts';
import { computeUniverse, type Universe } from '../universe/walk.ts';

// SPEC §12.2 step 5: the selector of a Part Declaration, resolved like a Shorthand
function withPartSelect(
  declaration: Declaration,
  plugins: readonly DocstampPlugin[],
  problems: Diagnostic[],
): Declaration {
  const { part } = declaration;
  if (part === undefined) return declaration;
  const result = resolveSelector(plugins, declaration.file, part);
  if ('problems' in result) {
    problems.push(...result.problems);
    return declaration;
  }
  return { ...declaration, part: { ...part, select: result.select } };
}

export interface Workspace {
  universe: Universe;
  declarations: Declaration[];
  attached: Diagnostic[];
  warnings: Diagnostic[];
  presets: ReadonlyMap<string, readonly string[]>;
  defaultPresets: readonly string[];
  undeclaredIgnore: readonly string[];
  coverage: readonly CoverageEntry[];
  plugins: readonly DocstampPlugin[];
  script?: string;
  // SPEC §6: '' unless the Configuration file has "root"
  configDir: string;
}

// SPEC §12.2 steps 1 to 5: configured and inline Declarations over one Universe
export function loadWorkspace(host: Host, root: string, place: Place = AT_ROOT): Workspace {
  const { configDir } = place;
  const { config, attached, present, plugins, script } = readConfig(host, root, place);
  const universe = computeUniverse(host, root, config, configDir);
  const inline = readInline(host, root, universe, config.include, config.defaultPresets.length > 0);
  universe.marked = inline.marked;
  if (!present && inline.marked.size === 0) throw new Raised([diag('E_CONFIG_MISSING')]);

  const madeTwice = new Set<string>();
  const configured = new Set(config.declarations.map((d) => d.file));
  const duplicates = new Set(
    inline.declarations.map((d) => d.file).filter((f) => configured.has(f)),
  );
  // SPEC §12.2 step 5: a Rule never replaces a declaration of the file itself, nor another Rule
  const taken = new Set([...configured, ...inline.declarations.map((d) => d.file)]);
  const made = expandRules(config.rules, universe.paths);
  const ruled = made.declarations.filter((d) => {
    if (!taken.has(d.file)) {
      taken.add(d.file);
      return true;
    }
    madeTwice.add(d.file);
    return false;
  });
  const merged = [
    ...config.declarations,
    ...inline.declarations.filter((d) => !duplicates.has(d.file)),
    ...ruled,
  ].sort((a, b) => comparePaths(a.file, b.file));
  const unknownPresets: Diagnostic[] = [];
  const declarations = merged.map((d) => {
    try {
      return expandPresets(d, config.presets, config.defaultPresets, present);
    } catch (e) {
      if (!(e instanceof Raised)) throw e;
      unknownPresets.push(...e.diagnostics);
      return d;
    }
  });
  const unresolved: Diagnostic[] = [];
  const resolved = declarations.map((d) => {
    const result = resolveShorthands(d, plugins);
    unresolved.push(...result.problems);
    return withPartSelect(result.declaration, plugins, unresolved);
  });
  return {
    universe,
    presets: config.presets,
    defaultPresets: config.defaultPresets,
    undeclaredIgnore: config.undeclaredIgnore,
    coverage: config.coverage,
    plugins,
    configDir,
    ...(script === undefined ? {} : { script }),
    declarations: resolved,
    warnings: made.warnings,
    attached: [
      ...attached,
      ...unknownPresets,
      ...unresolved,
      // SPEC §15: a Configuration file without "root" leaves `configDir` empty
      ...inline.attached
        .filter((d) => !duplicates.has(d.file))
        .map((d) => (present && configDir === '' ? withRootHint(d) : d)),
      ...[...new Set([...duplicates, ...madeTwice])].map((file) =>
        diag('E_DUPLICATE_DECLARATION', { file }),
      ),
    ],
  };
}
