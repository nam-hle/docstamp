import { join } from 'node:path';
import { Raised, diag, withRootHint } from '../core/diagnostics.ts';
import { comparePaths } from '../core/order.ts';
import { closestKey, unknownKeyMessage } from '../core/did-you-mean.ts';
import { readKey } from '../core/part.ts';
import { joinRepoPath } from '../core/repo-path.ts';
import type { Declaration, Config, CoverageEntry, Diagnostic, Rule } from '../core/types.ts';
import type { Host } from '../host/host.ts';
import { parsePattern } from '../pattern/parse.ts';
import { parseTemplate, placeholdersOf, probeOf } from '../pattern/rule.ts';
import { validatePlugins } from '../plugin/plugins.ts';
import type { DocstampPlugin } from '../plugin/types.ts';
import { fromYaml, isYamlMap } from './from-yaml.ts';
import { loadScript } from './script.ts';
import { SELECTED_MESSAGE, dedupeSelected, parseSelected } from './selected.ts';
import { parseShorthand } from './shorthand.ts';
import { splitDependency } from '../pattern/split.ts';
import { CONFIG_NAMES, PRESET_NAME, isMap, isStrings, type Value } from './value.ts';
import { parseStrictYaml } from './yaml-profile.ts';

const TOP_KEYS = [
  'version',
  'root',
  'gitignore',
  'ignore',
  'include',
  'presets',
  'default-presets',
  'undeclared',
  'coverage',
  'rules',
  'files',
];
const UNDECLARED_KEYS = ['ignore'];
const DEFAULT_INCLUDE: readonly string[] = ['**/*.md'];

const FILE_KEYS = ['dependencies', 'use'];
const RULE_KEYS = ['dependencies', 'except', 'use', 'note'];
const CONTROL = /[\u0000-\u001f\u007f]/u;

const EMPTY_USE_MESSAGE =
  'An empty "use" opts out of default presets, and the configuration file names none ' +
  '("default-presets"): remove the "use" key.';

const isNameList = (v: Value | undefined): v is string[] =>
  isStrings(v) && new Set(v).size === v.length;

const optional = (message: string | undefined) => (message === undefined ? {} : { message });

// SPEC §9.3 step 8.2: an entry without "dependencies" whose key is a near miss of it
function missingMessage(value: Value | undefined, dependencies: Value | undefined) {
  if (!isMap(value) || dependencies !== undefined) return undefined;
  const near = [...value.keys()].find((k) => closestKey(k, ['dependencies']) !== null);
  return near === undefined
    ? undefined
    : `The entry has no "dependencies" key; "${near}" is not a key: did you mean "dependencies"?`;
}

// SPEC §9.2
function readYaml(host: Host, path: string): Value {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      host.fs.readFile(path),
    );
  } catch {
    throw new Raised([diag('E_CONFIG')]);
  }
  const doc = parseStrictYaml(text);
  const value = doc ? fromYaml(doc.value) : null;
  if (!doc || !isMap(value)) throw new Raised([diag('E_CONFIG')]);
  const version = isYamlMap(doc.value) ? doc.value.entries.get('version') : undefined;
  if (version) value.set('version', version.plainSource === '2' ? 2 : null);
  return value;
}

// SPEC §9.3 steps 2 to 4: the Configuration file of one directory, as far as its version
export interface Source {
  name: string;
  value: Map<string, Value>;
  plugins: unknown;
}

// SPEC §6: where the Configuration file and the Lockfile are, below Root; `dir` is '' for Root
export interface Place {
  configDir: string;
  source?: Source | undefined;
}

export const AT_ROOT: Place = { configDir: '' };

function readValue(
  host: Host,
  dir: string,
): (Omit<Source, 'value'> & { value: Value }) | undefined {
  const names = CONFIG_NAMES.filter((name) => host.fs.kind(join(dir, name)) !== null);
  if (names.length > 1)
    throw new Raised([diag('E_CONFIG_AMBIGUOUS', { subject: names.join(', ') })]);
  const [name] = names;
  if (name === undefined) return undefined;
  if (host.fs.kind(join(dir, name)) !== 'file') throw new Raised([diag('E_CONFIG_MISSING')]);
  const path = join(dir, name);
  return name === 'docstamp.yaml'
    ? { name, value: readYaml(host, path), plugins: undefined }
    : { name, ...loadScript(path) };
}

// SPEC §9.3 steps 2 to 4; undefined when `dir` has no configuration file
export function readSource(host: Host, dir: string): Source | undefined {
  const loaded = readValue(host, dir);
  if (loaded === undefined) return undefined;
  const { value } = loaded;
  if (!isMap(value)) throw new Raised([diag('E_CONFIG')]);
  if (value.get('version') !== 2) {
    // §9.3 step 4: name the migration only when an old key shows a version 1 file
    const fresh = !value.has('version') && !value.has('dependents');
    const message = fresh ? 'Add "version: 2" to the configuration file.' : undefined;
    throw new Raised([diag('E_CONFIG_VERSION', optional(message))]);
  }
  return { ...loaded, value };
}

function collectDeclaration(
  key: string,
  value: Value | undefined,
  defaults: boolean,
  fatal: Diagnostic[],
  attached: Diagnostic[],
  out: Declaration[],
): void {
  const read = readKey(key);
  if (read === null) {
    fatal.push(diag('E_CONFIG', { subject: key }));
    return;
  }
  const { file } = read;
  if (out.some((d) => d.file === file)) {
    fatal.push(diag('E_DUPLICATE_DECLARATION', { file }));
    return;
  }
  const items = isMap(value) ? value.get('dependencies') : undefined;
  // §9.3 step 8.1, §8.7: Strings are Patterns, Maps are Selected Dependencies
  const entries = Array.isArray(items) ? items.filter((item) => typeof item !== 'string') : [];
  if (!isMap(value) || !Array.isArray(items) || items.length === 0 || !entries.every(isMap)) {
    fatal.push(diag('E_CONFIG', { file, ...optional(missingMessage(value, items)) }));
    return;
  }
  const strings = items.filter((item) => typeof item === 'string');
  const dependencies = strings.filter((item) => splitDependency(item) === null);
  const shorthands = strings.filter((item) => splitDependency(item) !== null).map(parseShorthand);
  for (const shorthand of shorthands) {
    if (typeof shorthand !== 'string') continue;
    fatal.push(diag('E_CONFIG', { file, subject: 'dependencies', message: shorthand }));
  }
  const selected = entries.map(parseSelected);
  if (!selected.every((entry) => entry !== null)) {
    const message = SELECTED_MESSAGE;
    fatal.push(diag('E_CONFIG', { file, subject: 'dependencies', message }));
    return;
  }
  const use = value.get('use');
  // §9.3 step 8.3: an empty `use` opts out of the default Presets, so it needs some
  if (use !== undefined && !isNameList(use)) {
    fatal.push(diag('E_CONFIG', { file, subject: 'use' }));
  } else if (use !== undefined && use.length === 0 && !defaults) {
    fatal.push(diag('E_CONFIG', { file, subject: 'use', message: EMPTY_USE_MESSAGE }));
  }
  for (const k of value.keys()) {
    if (k !== 'dependencies' && k !== 'use') {
      const message =
        k === 'covers' ? 'Rename "covers" to "dependencies".' : unknownKeyMessage(k, FILE_KEYS);
      fatal.push(diag('E_UNKNOWN_KEY', { file, subject: k, ...optional(message) }));
    }
  }
  for (const pattern of dependencies) {
    if (!parsePattern(pattern)) {
      attached.push(diag('E_PATTERN', { file, subject: pattern }));
    }
  }
  out.push({
    file,
    dependencies,
    ...(selected.length > 0 ? { selected: dedupeSelected(selected) } : {}),
    ...(shorthands.length > 0
      ? { shorthands: shorthands.filter((s) => typeof s !== 'string') }
      : {}),
    ...(isStrings(use) ? { use } : {}),
    ...(read.part === undefined ? {} : { part: read.part }),
  });
}

// SPEC §9.7.4 step 2.4: the Diagnostics of one dependency String of a Rule
function ruleDependencyProblem(text: string, template: string, names: Set<string>): Diagnostic[] {
  const subject = `rules.${template}`;
  const unknown = placeholdersOf(text).find((name) => !names.has(name));
  if (unknown !== undefined) {
    const message = `"${text}" writes {${unknown}}, which the rule key does not capture.`;
    return [diag('E_CONFIG', { subject, message })];
  }
  const probe = probeOf(text);
  if (splitDependency(probe) !== null) {
    const message = `"${text}" is a path:selector; a rule takes patterns only.`;
    return [diag('E_CONFIG', { subject, message })];
  }
  return parsePattern(probe) ? [] : [diag('E_PATTERN', { subject: text })];
}

// SPEC §9.7.4 step 2.3: the Diagnostics of one `except` String of a Rule
function ruleExceptProblem(text: string, template: string): Diagnostic[] {
  const subject = `rules.${template}`;
  if (text.startsWith('!') || splitDependency(text) !== null) {
    const message = `"${text}" is not a plain pattern; except takes patterns without "!" or ":".`;
    return [diag('E_CONFIG', { subject, message })];
  }
  return parsePattern(text) ? [] : [diag('E_PATTERN', { subject: text })];
}

// SPEC §9.7.4
function collectRules(rules: Value, defaults: boolean, fatal: Diagnostic[]): Rule[] {
  if (!isMap(rules)) {
    fatal.push(diag('E_CONFIG', { subject: 'rules' }));
    return [];
  }
  const found: Rule[] = [];
  for (const [key, value] of rules) {
    const subject = `rules.${key}`;
    const template = parseTemplate(key);
    if (typeof template === 'string') {
      const message = `The rule key is not a valid template: ${template}.`;
      fatal.push(diag('E_CONFIG', { subject, message }));
      continue;
    }
    const items = isMap(value) ? value.get('dependencies') : undefined;
    if (!isMap(value) || !isStrings(items) || items.length === 0) {
      const message = 'A rule is a mapping with "dependencies", a non-empty list of patterns.';
      fatal.push(diag('E_CONFIG', { subject, message }));
      continue;
    }
    for (const k of value.keys()) {
      if (RULE_KEYS.includes(k)) continue;
      const message = unknownKeyMessage(k, RULE_KEYS);
      fatal.push(diag('E_UNKNOWN_KEY', { subject: `${subject}.${k}`, ...optional(message) }));
    }
    const use = value.get('use');
    const note = value.get('note');
    const except = value.get('except');
    if (except !== undefined && !isStrings(except)) {
      const message = 'An "except" is a list of patterns.';
      fatal.push(diag('E_CONFIG', { subject, message }));
    } else fatal.push(...(except ?? []).flatMap((text) => ruleExceptProblem(text, key)));
    if (use !== undefined && !isNameList(use)) fatal.push(diag('E_CONFIG', { subject }));
    else if (use !== undefined && use.length === 0 && !defaults) {
      fatal.push(diag('E_CONFIG', { subject, message: EMPTY_USE_MESSAGE }));
    }
    if (note !== undefined && (typeof note !== 'string' || note === '' || CONTROL.test(note))) {
      const message = 'A "note" is a non-empty single line of text.';
      fatal.push(diag('E_CONFIG', { subject, message }));
    }
    const names = new Set(
      template.parts.flatMap((part) => (part.kind === 'capture' ? [part.name] : [])),
    );
    fatal.push(...items.flatMap((text) => ruleDependencyProblem(text, key, names)));
    found.push({
      key,
      dependencies: items,
      except: isStrings(except) ? except : [],
      ...(isStrings(use) ? { use } : {}),
      ...(typeof note === 'string' ? { note } : {}),
    });
  }
  return found.sort((a, b) => comparePaths(a.key, b.key));
}

// SPEC §9.3 step 6
function collectPresets(
  presets: Value | undefined,
  fatal: Diagnostic[],
): Map<string, readonly string[]> {
  const found = new Map<string, readonly string[]>();
  if (presets === undefined) return found;
  if (!isMap(presets)) {
    fatal.push(diag('E_CONFIG', { subject: 'presets' }));
    return found;
  }
  for (const [name, list] of presets) {
    if (!PRESET_NAME.test(name) || !isStrings(list) || list.length === 0) {
      fatal.push(diag('E_CONFIG', { subject: `presets.${name}` }));
      continue;
    }
    for (const pattern of list) {
      if (!parsePattern(pattern)) fatal.push(diag('E_PATTERN', { subject: pattern }));
    }
    found.set(name, list);
  }
  return found;
}

// SPEC §9.3 step 6: the default Presets, each a name of `presets`
function collectDefaults(
  value: Value | undefined,
  presets: ReadonlyMap<string, readonly string[]>,
  fatal: Diagnostic[],
): readonly string[] {
  if (value === undefined) return [];
  if (!isNameList(value) || value.length === 0) {
    fatal.push(diag('E_CONFIG', { subject: 'default-presets' }));
    return [];
  }
  for (const name of value) {
    if (!presets.has(name)) {
      fatal.push(
        diag('E_UNKNOWN_PRESET', {
          subject: name,
          message: `"default-presets" names "${name}", which is not a key of "presets": define it there or correct the name.`,
        }),
      );
    }
  }
  return value;
}

// SPEC §9.3 step 6: `undeclared.ignore`
function collectUndeclaredIgnore(
  undeclared: Value | undefined,
  fatal: Diagnostic[],
): readonly string[] {
  if (undeclared === undefined) return [];
  if (!isMap(undeclared)) {
    fatal.push(diag('E_CONFIG', { subject: 'undeclared' }));
    return [];
  }
  for (const key of undeclared.keys()) {
    if (key === 'ignore') continue;
    const message = unknownKeyMessage(key, UNDECLARED_KEYS);
    fatal.push(diag('E_UNKNOWN_KEY', { subject: `undeclared.${key}`, ...optional(message) }));
  }
  const ignore = undeclared.get('ignore');
  if (ignore === undefined) return [];
  if (!isStrings(ignore)) {
    fatal.push(diag('E_CONFIG', { subject: 'undeclared.ignore' }));
    return [];
  }
  for (const pattern of ignore) {
    if (!parsePattern(pattern)) fatal.push(diag('E_PATTERN', { subject: pattern }));
  }
  return ignore;
}

// SPEC §9.3 step 6: a Pattern or a non-empty List of Patterns of `coverage`
function readPatterns(value: Value | undefined): string[] | null {
  if (typeof value === 'string') return [value];
  return isStrings(value) && value.length > 0 ? value : null;
}

// SPEC §9.3 step 6: `coverage`; the plain Strings together are one entry, as they always were
function collectCoverage(
  coverage: Value | undefined,
  fatal: Diagnostic[],
): readonly CoverageEntry[] {
  if (coverage === undefined) return [];
  if (!Array.isArray(coverage)) {
    fatal.push(diag('E_CONFIG', { subject: 'coverage' }));
    return [];
  }
  const plain: string[] = [];
  const entries: CoverageEntry[] = [];
  for (const item of coverage) {
    if (typeof item === 'string') {
      plain.push(item);
      continue;
    }
    const files = isMap(item) ? readPatterns(item.get('files')) : null;
    const by = isMap(item) && item.has('by') ? readPatterns(item.get('by')) : undefined;
    const keys = isMap(item) ? [...item.keys()] : [];
    if (files === null || by === null || keys.some((key) => key !== 'files' && key !== 'by')) {
      fatal.push(diag('E_CONFIG', { subject: 'coverage' }));
      continue;
    }
    entries.push({ files, ...(by === undefined ? {} : { by }) });
  }
  for (const pattern of [...plain, ...entries.flatMap((e) => [...e.files, ...(e.by ?? [])])]) {
    if (!parsePattern(pattern)) fatal.push(diag('E_PATTERN', { subject: pattern }));
  }
  return plain.length > 0 ? [{ files: plain }, ...entries] : entries;
}

// SPEC §9.5 NOTE: `plugins` is a script Carrier member, never a YAML key
const unknownTopKeyMessage = (key: string): string | undefined => {
  if (key === 'dependents') return 'Rename "dependents" to "files".';
  if (key === 'plugins') {
    return (
      'Plugins are functions: register them in docstamp.config.ts or docstamp.config.js, ' +
      'not in YAML.'
    );
  }
  return unknownKeyMessage(key, TOP_KEYS);
};

// SPEC §9.3
export function readConfig(
  host: Host,
  root: string,
  place: Place = AT_ROOT,
): {
  config: Config;
  attached: Diagnostic[];
  present: boolean;
  plugins: DocstampPlugin[];
  script?: string;
} {
  const loaded = place.source ?? readSource(host, join(root, place.configDir));
  const top = loaded?.value;
  if (top === undefined) {
    const config = {
      ignore: [],
      useGitignore: true,
      include: DEFAULT_INCLUDE,
      presets: new Map<string, readonly string[]>(),
      defaultPresets: [],
      undeclaredIgnore: [],
      coverage: [],
      rules: [],
      declarations: [],
    };
    return { config, attached: [], present: false, plugins: [] };
  }
  const fatal: Diagnostic[] = [];
  const attached: Diagnostic[] = [];
  // SPEC §9.3 step 5: a bad plugin list is collected with the other errors
  let plugins: DocstampPlugin[] = [];
  try {
    if (loaded?.plugins !== undefined) plugins = validatePlugins(loaded.plugins);
  } catch (error) {
    if (!(error instanceof Raised)) throw error;
    fatal.push(...error.diagnostics);
  }
  for (const key of top.keys()) {
    if (!TOP_KEYS.includes(key)) {
      const message = unknownTopKeyMessage(key);
      fatal.push(diag('E_UNKNOWN_KEY', { subject: key, ...optional(message) }));
    }
  }
  const gitignore = top.get('gitignore');
  if (gitignore !== undefined && typeof gitignore !== 'boolean') {
    fatal.push(diag('E_CONFIG', { subject: 'gitignore' }));
  }
  const ignore = top.get('ignore');
  if (ignore !== undefined && !isStrings(ignore)) {
    fatal.push(diag('E_CONFIG', { subject: 'ignore' }));
  }
  const include = top.get('include');
  if (include !== undefined && (!isStrings(include) || include.length === 0)) {
    fatal.push(diag('E_CONFIG', { subject: 'include' }));
  } else if (isStrings(include)) {
    for (const pattern of include) {
      if (!parsePattern(pattern)) fatal.push(diag('E_PATTERN', { subject: pattern }));
    }
  }

  const presets = collectPresets(top.get('presets'), fatal);
  const defaultPresets = collectDefaults(top.get('default-presets'), presets, fatal);
  const undeclaredIgnore = collectUndeclaredIgnore(top.get('undeclared'), fatal);
  const coverage = collectCoverage(top.get('coverage'), fatal);
  const declarations: Declaration[] = [];
  const files = top.get('files');
  if (files === undefined) {
    // §9.3 step 7: a near miss of "files" is its E_UNKNOWN_KEY alone
    const typo = [...top.keys()].some(
      (key) => !TOP_KEYS.includes(key) && closestKey(key, TOP_KEYS) === 'files',
    );
    if (!typo) {
      const message = '"files" is required; write "files: {}" for none.';
      fatal.push(diag('E_CONFIG', { subject: 'files', message }));
    }
  } else if (!isMap(files)) {
    fatal.push(diag('E_CONFIG', { subject: 'files' }));
  } else {
    for (const [key, value] of files) {
      collectDeclaration(key, value, top.has('default-presets'), fatal, attached, declarations);
    }
  }
  const ruled = top.get('rules');
  const rules = ruled === undefined ? [] : collectRules(ruled, top.has('default-presets'), fatal);
  const hinted = top.has('root') ? (d: Diagnostic) => d : withRootHint;
  if (fatal.length > 0) throw new Raised(fatal.map(hinted));
  declarations.sort((a, b) => comparePaths(a.file, b.file));
  return {
    config: {
      ignore: isStrings(ignore) ? ignore : [],
      useGitignore: gitignore !== false,
      include: isStrings(include) ? include : DEFAULT_INCLUDE,
      presets,
      defaultPresets,
      undeclaredIgnore,
      coverage,
      rules,
      declarations,
    },
    attached: attached.map(hinted),
    present: true,
    plugins,
    // SPEC §12.3: a script Carrier by its RepoPath
    ...(loaded === undefined || loaded.name === 'docstamp.yaml'
      ? {}
      : { script: joinRepoPath(place.configDir, loaded.name).normalize('NFC') }),
  };
}
