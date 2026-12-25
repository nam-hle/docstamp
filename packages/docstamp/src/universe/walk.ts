import { basename, dirname, join, resolve } from 'node:path';
import { Raised, diag } from '../core/diagnostics.ts';
import { comparePaths } from '../core/order.ts';
import type { Config, Diagnostic } from '../core/types.ts';
import type { DirEntry } from '../host/fs.ts';
import type { Host } from '../host/host.ts';
import { CONFIG_NAMES } from '../config/value.ts';
import { AT_ROOT, readSource, type Place } from '../config/read-config.ts';
import { joinRepoPath } from '../core/repo-path.ts';
import { isIgnored, parseIgnoreLines, type IgnoreRule } from './ignore.ts';

type Kind = 'file' | 'link';
export interface Universe {
  paths: string[];
  kinds: Map<string, Kind>;
  onDisk: Map<string, string>;
  // SPEC §7.2 step 3.4: the entries a rule skipped, not the ones below a skipped directory
  ignored: string[];
  // SPEC §9.6.3: inline files and the lines of their hash keys, set once they are read
  marked?: Map<string, readonly number[]>;
}

const hasEntry = (host: Host, dir: string, name: string): boolean =>
  host.fs.kind(join(dir, name)) !== null;

// SPEC §13.4: the directory a command acts as if it ran in
export function resolveCwd(host: Host, processCwd: string, cwdOption: string | undefined): string {
  if (cwdOption === undefined) return processCwd;
  const dir = resolve(processCwd, cwdOption);
  if (!host.fs.isDirectory(dir)) throw new Raised([diag('E_CWD', { subject: cwdOption })]);
  return dir;
}

// SPEC §6: the Root, and the directory of the Configuration file and the Lockfile below it
export interface Located extends Place {
  root: string;
}

// SPEC §6 step 2.1: the values of "root"
const ROOT_VALUE = /^\.\.(?:\/\.\.)*$/u;

// SPEC §6: a directory name as its parent lists it, so that a --cwd in another case or form
// still names the entries the walk finds
function listedName(host: Host, parent: string, name: string): string {
  const folded = (value: string) => value.normalize('NFC').toLowerCase();
  try {
    const names = host.fs.readDir(parent).map((e) => e.name.toString('utf8'));
    return names.includes(name) ? name : (names.find((n) => folded(n) === folded(name)) ?? name);
  } catch {
    return name;
  }
}

// SPEC §6 ReadRoot
function readRoot(host: Host, home: string): Located {
  const source = readSource(host, home);
  const value = source?.value.get('root');
  if (source === undefined || value === undefined) return { root: home, ...AT_ROOT, source };
  const refuse = (message: string) =>
    new Raised([diag('E_CONFIG', { subject: 'root', message: `${message}` })]);
  if (typeof value !== 'string' || !ROOT_VALUE.test(value)) {
    throw refuse(
      `The "root" key of ${source.name} must be ".." segments joined by "/", such as ".." or ` +
        '"../..", which name a directory above the file; correct it or remove it.',
    );
  }
  let root = home;
  const segments: string[] = [];
  for (let step = value.split('/').length; step > 0; step--) {
    const parent = dirname(root);
    if (parent === root) {
      throw refuse(
        `The "root" key of ${source.name}, "${value}", goes above the top of the file system; ` +
          'remove a ".." segment.',
      );
    }
    segments.unshift(listedName(host, parent, basename(root)));
    root = parent;
  }
  const configDir = segments.join('/');
  const claimed = CONFIG_NAMES.filter((name) => hasEntry(host, root, name));
  if (claimed.length > 0) {
    const own = joinRepoPath(configDir, source.name).normalize('NFC');
    throw new Raised([
      diag('E_CONFIG_AMBIGUOUS', {
        subject: [...claimed, own].join(', '),
        message:
          `The "root" key of ${own} names a directory with a configuration file of its own, ` +
          `${claimed.join(', ')}; keep one, or remove the "root" key.`,
      }),
    ]);
  }
  return { root, configDir, source };
}

// SPEC §6: the nearest configuration file, else the nearest .git
export function determineRoot(host: Host, cwd: string): Located {
  const nearest = (found: (dir: string) => boolean): string | null => {
    for (let dir = cwd; ; dir = dirname(dir)) {
      if (found(dir)) return dir;
      if (dirname(dir) === dir) return null;
    }
  };
  const home = nearest((dir) => CONFIG_NAMES.some((name) => hasEntry(host, dir, name)));
  if (home !== null) return readRoot(host, home);
  const root = nearest((dir) => hasEntry(host, dir, '.git'));
  if (root === null) throw new Raised([diag('E_CONFIG_MISSING')]);
  return { root, ...AT_ROOT };
}

const isValidUtf8 = (name: Buffer) => Buffer.from(name.toString('utf8'), 'utf8').equals(name);

// SPEC §7.2 step 3: the Configuration file and the Lockfile are never in the Universe
const reservedPaths = (configDir: string): ReadonlySet<string> =>
  new Set(
    [...CONFIG_NAMES, 'docstamp-lock.yaml'].map((name) =>
      joinRepoPath(configDir, name).normalize('NFC'),
    ),
  );

// SPEC §12.3.1 step 1: whether a path, present now or not, could be in the Universe of now
export function admits(universe: Universe, configDir = ''): (path: string) => boolean {
  const ignored = new Set(universe.ignored);
  const reserved = reservedPaths(configDir);
  return (path) =>
    !reserved.has(path.normalize('NFC')) &&
    !path.split('/').some((_, i, segments) => ignored.has(segments.slice(0, i + 1).join('/')));
}

// SPEC §7.1, §7.2, §7.4, §7.5
export function computeUniverse(
  host: Host,
  root: string,
  config: Pick<Config, 'ignore' | 'useGitignore'>,
  configDir = '',
): Universe {
  const errors: Diagnostic[] = [];
  const found: Array<{ path: string; kind: Kind }> = [];
  const ignored: string[] = [];
  const configRules = config.ignore.flatMap((line) => parseIgnoreLines(line, ''));
  let rules: IgnoreRule[] = [];

  const walk = (abs: string, prefix: string): void => {
    let entries: DirEntry[];
    try {
      entries = host.fs.readDir(abs);
    } catch {
      errors.push(diag('E_UNREADABLE', { subject: prefix }));
      return;
    }
    const before = rules;
    const hasGitignore = entries.some(
      (e) => e.name.toString() === '.gitignore' && e.kind === 'file',
    );
    if (config.useGitignore && hasGitignore) {
      try {
        const text = host.fs.readFile(join(abs, '.gitignore')).toString('utf8');
        rules = [...rules, ...parseIgnoreLines(text, prefix.normalize('NFC'))];
      } catch {
        errors.push(diag('E_UNREADABLE', { subject: joinRepoPath(prefix, '.gitignore') }));
      }
    }
    const activeRules = [...rules, ...configRules];
    for (const e of entries) {
      if (!isValidUtf8(e.name)) {
        errors.push(diag('E_PATH_ENCODING', { subject: prefix }));
        continue;
      }
      const name = e.name.toString('utf8');
      if (name === '.git') continue;
      const { kind } = e;
      if (kind === 'other') continue;
      const rel = joinRepoPath(prefix, name);
      const nfcRel = rel.normalize('NFC');
      if (isIgnored(nfcRel, kind === 'dir', activeRules)) {
        ignored.push(nfcRel);
        continue;
      }
      if (kind !== 'dir') {
        found.push({ path: rel, kind });
        continue;
      }
      const childAbs = join(abs, name);
      if (!hasEntry(host, childAbs, '.git')) walk(childAbs, rel);
    }
    rules = before;
  };
  walk(root, '');

  const universe: Universe = { paths: [], kinds: new Map(), onDisk: new Map(), ignored };
  const reserved = reservedPaths(configDir);
  for (const { path, kind } of found) {
    const nfc = path.normalize('NFC');
    if (reserved.has(nfc)) continue;
    if (universe.kinds.has(nfc)) errors.push(diag('E_PATH_COLLISION', { subject: nfc }));
    universe.kinds.set(nfc, kind);
    universe.onDisk.set(nfc, path);
  }
  universe.paths = [...universe.kinds.keys()].sort(comparePaths);
  const lowered = new Map<string, string>();
  for (const path of universe.paths) {
    const first = lowered.get(path.toLowerCase());
    if (first === undefined) lowered.set(path.toLowerCase(), path);
    else errors.push(diag('E_PATH_COLLISION', { subject: first }));
  }
  if (errors.length > 0) throw new Raised(errors);
  return universe;
}

// SPEC §13.8 step 4.4: an entry of any kind, found by exact name in each directory listing
export function existsUnderRoot(host: Host, root: string, path: string): boolean {
  let dir = root;
  const segments = path.split('/');
  for (const [i, segment] of segments.entries()) {
    try {
      const entry = host.fs
        .readDir(dir)
        .find((e) => e.name.toString('utf8').normalize('NFC') === segment);
      if (entry === undefined) return false;
      dir = join(dir, entry.name.toString('utf8'));
      if (i < segments.length - 1 && entry.kind !== 'dir') return false;
    } catch {
      return false;
    }
  }
  return true;
}

// SPEC §8.5 NOTE: a path that exists under Root, is not in the Universe, and is ignored
export function isIgnoredPath(host: Host, root: string, universe: Universe, path: string): boolean {
  const ignored = new Set(universe.ignored);
  const segments = path.split('/');
  const aboveOrSelf = segments.some((_, i) => ignored.has(segments.slice(0, i + 1).join('/')));
  const below = universe.ignored.some((entry) => entry.startsWith(`${path}/`));
  return (aboveOrSelf || below) && hasEntry(host, root, path);
}
