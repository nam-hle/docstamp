export type Code =
  | 'E_USAGE'
  | 'E_CWD'
  | 'E_CONFIG_MISSING'
  | 'E_CONFIG_AMBIGUOUS'
  | 'E_CONFIG'
  | 'E_CONFIG_VERSION'
  | 'E_UNKNOWN_KEY'
  | 'E_PATTERN'
  | 'E_UNKNOWN_PRESET'
  | 'E_BLOCK'
  | 'E_DUPLICATE_DECLARATION'
  | 'E_FILE_MISSING'
  | 'E_EMPTY_PATTERN'
  | 'E_EMPTY_DEPENDENCIES'
  | 'E_UNREADABLE'
  | 'E_PLUGIN'
  | 'E_SELECT'
  | 'E_SELECT_NOT_FOUND'
  | 'E_PATH_ENCODING'
  | 'E_PATH_COLLISION'
  | 'E_LOCK'
  | 'E_LOCK_VERSION'
  | 'E_UNKNOWN_FILE'
  | 'E_UNREVIEWED'
  | 'E_HISTORY'
  | 'W_ORPHAN'
  | 'W_EMPTY_EXCLUSION'
  | 'W_EMPTY_RULE'
  | 'W_DUPLICATE_PATTERN'
  | 'W_SHADOWED_EXCLUSION'
  | 'W_SELECT'
  | 'W_UNKNOWN_PATH';

export type Json =
  | null
  | boolean
  | number
  | string
  | readonly Json[]
  | { readonly [key: string]: Json };

// SPEC §8.7
export interface SelectedEntry {
  readonly path: string;
  readonly select: Json;
  readonly written?: string;
  // SPEC §8.7 FormatSelector: the Shorthand shown for a Map in text reports; never in JSON
  readonly display?: string;
}

// SPEC §8.7: `path:selector` as written, before a Plugin's selector grammar reads `raw`
export interface Shorthand {
  readonly path: string;
  readonly raw: string;
}

export interface Diagnostic {
  readonly code: Code;
  readonly severity: 'error' | 'warning';
  readonly file: string;
  readonly subject: string;
  readonly message: string;
  readonly pluginCode?: string;
  // SPEC §5.5: the written form of the Selected Dependency that `subject` names canonically
  readonly written?: string;
  // SPEC §8.7 FormatSelector: text only, as `SelectedEntry.display`
  readonly display?: string;
}

// SPEC §9.4.1: the part of a document that a Part Key names; `select` is what ResolveSelector made
export interface PartRef {
  readonly path: string;
  readonly raw: string;
  readonly select?: Json;
}

// SPEC §5.1: `inline` is set for an inline Declaration, with its recorded Hash or null.
// SPEC §8.6: `use` names Presets; once expanded, `dependencies` holds the effective patterns.
export interface Declaration {
  readonly file: string;
  readonly dependencies: readonly string[];
  readonly use?: readonly string[];
  readonly origins?: readonly (string | null)[];
  readonly inline?: { readonly recorded: string | null };
  readonly selected?: readonly SelectedEntry[];
  readonly shorthands?: readonly Shorthand[];
  readonly part?: PartRef;
  // SPEC §5.1: set when a Rule made it (§9.7); the note is advisory and never hashed
  readonly rule?: string;
  readonly note?: string;
}

// SPEC §9.7.1
export interface Rule {
  readonly key: string;
  readonly dependencies: readonly string[];
  readonly except: readonly string[];
  readonly use?: readonly string[];
  readonly note?: string;
}

// SPEC §5.2: the files that some Declaration must depend on, and which Declarations count
export interface CoverageEntry {
  readonly files: readonly string[];
  readonly by?: readonly string[];
}

// SPEC §5.2
export interface Config {
  readonly ignore: readonly string[];
  readonly useGitignore: boolean;
  readonly include: readonly string[];
  readonly presets: ReadonlyMap<string, readonly string[]>;
  readonly defaultPresets: readonly string[];
  readonly undeclaredIgnore: readonly string[];
  readonly coverage: readonly CoverageEntry[];
  readonly rules: readonly Rule[];
  readonly declarations: readonly Declaration[];
}

export interface Lock {
  readonly entries: ReadonlyMap<string, string>;
}

type State = 'ok' | 'stale' | 'invalid';
export type Reason = 'unrecorded' | 'content-changed';

export interface Change {
  readonly status: 'modified' | 'added' | 'deleted';
  readonly path: string;
  readonly via: readonly string[];
  readonly whitespaceOnly: boolean;
  readonly pair?: string;
  // SPEC §12.3 step 2: an added path git does not track; text only (§14.3.4)
  readonly untracked?: boolean;
}

// SPEC §5.4: why the Changes are unknown although the review commit was found
export type ChangesUnknown = 'no-difference';

// SPEC §5.4
export interface SelectionChange {
  readonly status: 'added' | 'removed';
  readonly path: string;
}

// SPEC §5.4: what the plugin says one part is and where it is; advisory
interface PartInfo {
  readonly focus?: string;
  readonly lines?: { readonly start: number; readonly end: number };
}

// SPEC §5.4
export interface FragmentChange {
  readonly path: string;
  readonly select: Json;
  readonly written?: string;
  readonly display?: string;
  readonly status: 'changed' | 'new';
  // one PartInfo for each part now; absent when no part has a focus or lines
  readonly parts?: readonly PartInfo[];
}

export interface Result {
  readonly file: string;
  readonly dependencies: readonly string[];
  readonly use?: readonly string[];
  readonly origins?: readonly (string | null)[];
  readonly rule?: string;
  readonly note?: string;
  readonly selected?: readonly SelectedEntry[];
  readonly state: State;
  readonly reasons: readonly Reason[];
  readonly resolved: readonly string[];
  readonly current: string;
  readonly diagnostics: readonly Diagnostic[];
  readonly changes?: readonly Change[] | null;
  readonly changesUnknown?: ChangesUnknown;
  readonly base?: string;
  readonly edited?: string;
  readonly configEdited?: string;
  readonly selection?: readonly SelectionChange[];
  readonly fragments?: readonly FragmentChange[];
}

// SPEC §13.8: `dependents`, `cycle` and `repeated` are set only by --transitive
export interface ReverseDependent {
  readonly file: string;
  readonly via: readonly string[];
  // SPEC §13.8 step 4.2: the written form of each canonical `via` String that has one
  readonly written?: ReadonlyMap<string, string>;
  // SPEC §8.7 FormatSelector: the same for a Map, text only
  readonly display?: ReadonlyMap<string, string>;
  readonly dependents?: readonly ReverseDependent[];
  readonly cycle?: boolean;
  readonly repeated?: boolean;
  // SPEC §13.8 DirectFirstTree, text mode only
  readonly below?: boolean;
}

export interface ReverseEntry {
  readonly file: string;
  readonly dependents: readonly ReverseDependent[];
  readonly diagnostics: readonly Diagnostic[];
}
