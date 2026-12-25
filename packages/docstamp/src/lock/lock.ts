import { join } from 'node:path';
import { parseStrictYaml, type YamlMap, type YamlValue } from '../config/yaml-profile.ts';
import { Raised, diag } from '../core/diagnostics.ts';
import { sortPaths } from '../core/order.ts';
import { quote } from '../core/quote.ts';
import { joinRepoPath } from '../core/repo-path.ts';
import { isLockKey } from '../core/part.ts';
import type { Lock } from '../core/types.ts';
import type { Host } from '../host/host.ts';

const LOCK = 'docstamp-lock.yaml';
// Historical name from before the rename to docstamp; kept on purpose (§11.1).
const LEGACY_LOCK = 'docsync.lock';
const migrationMessage = (version: '2' | '3') =>
  `The version ${version} Lockfile is no longer read; ignore rules now match the NFC form of a ` +
  'name and trim a space after an escaped backslash, so a file may be selected that was not. ' +
  'Review every file, then run "docstamp update --all" to rewrite it as version 4.';
const fail = (code: 'E_LOCK' | 'E_LOCK_VERSION', subject: string) =>
  new Raised([diag(code, { subject })]);
// SPEC §11.1: a Lockfile is named by its RepoPath, which is its name when it is at Root
const named = (configDir: string, name: string): string =>
  joinRepoPath(configDir, name).normalize('NFC');
const isMap = (v: YamlValue | undefined): v is YamlMap =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const hasKeys = (map: YamlMap, keys: string[]): boolean => {
  const actual = [...map.entries.keys()].sort();
  return actual.length === keys.length && actual.every((key, index) => key === keys[index]);
};

function decode(bytes: Buffer, subject: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw fail('E_LOCK', subject);
  }
}

// SPEC §11.1 step 1
function rejectLegacyLock(host: Host, root: string, configDir: string): void {
  if (host.fs.kind(join(root, configDir, LEGACY_LOCK)) === null) return;
  throw new Raised([
    diag('E_LOCK_VERSION', {
      subject: named(configDir, LEGACY_LOCK),
      message:
        'The version 1 Lockfile docsync.lock is no longer read; delete docsync.lock, ' +
        'review every file, then run "docstamp update --all".',
    }),
  ]);
}

// SPEC §5.3, §11.1
export function readLock(host: Host, root: string, configDir = ''): Lock {
  rejectLegacyLock(host, root, configDir);
  const path = join(root, configDir, LOCK);
  const subject = named(configDir, LOCK);
  if (host.fs.kind(path) === null) return { entries: new Map() };
  let bytes: Buffer;
  try {
    bytes = host.fs.readFile(path);
  } catch {
    throw fail('E_LOCK', subject);
  }
  return parseLock(bytes, subject);
}

// SPEC §11.1 steps 3 to 6
export function parseLock(bytes: Buffer, subject: string = LOCK): Lock {
  const doc = parseStrictYaml(decode(bytes, subject));
  if (!doc || !isMap(doc.value)) throw fail('E_LOCK', subject);
  const top = doc.value;
  const version = top.entries.get('version')?.plainSource;
  // §17.4 step 3, §17.5: one supported version, every other refused, never recomputed
  if (version === '2' || version === '3') {
    throw new Raised([diag('E_LOCK_VERSION', { subject, message: migrationMessage(version) })]);
  }
  if (version !== '4') throw fail('E_LOCK_VERSION', subject);
  const files = top.entries.get('files')?.value;
  if (!hasKeys(top, ['files', 'version']) || !isMap(files)) throw fail('E_LOCK', subject);
  const entries = new Map<string, string>();
  for (const [file, node] of files.entries) {
    const hash = node.plainSource ?? node.value;
    if (!isLockKey(file) || typeof hash !== 'string' || !/^[0-9a-f]{64}$/u.test(hash)) {
      throw fail('E_LOCK', subject);
    }
    entries.set(file, hash);
  }
  return { entries };
}

// SPEC §11.2
export function lockText(lock: Lock): string {
  if (lock.entries.size === 0) return 'version: 4\nfiles: {}\n';
  let out = 'version: 4\nfiles:\n';
  for (const file of sortPaths([...lock.entries.keys()])) {
    out += `  ${quote(file)}: ${lock.entries.get(file)}\n`;
  }
  return out;
}

export const lockExists = (host: Host, root: string, configDir = ''): boolean =>
  host.fs.kind(join(root, configDir, LOCK)) !== null;

// SPEC §11.3
export function writeLock(host: Host, root: string, lock: Lock, configDir = ''): boolean {
  const path = join(root, configDir, LOCK);
  const subject = named(configDir, LOCK);
  const text = lockText(lock);
  try {
    if (host.fs.kind(path) !== null) {
      const current = host.fs.readFile(path).toString('latin1').replaceAll('\r\n', '\n');
      if (current === Buffer.from(text, 'utf8').toString('latin1')) return false;
    }
    host.fs.writeAtomic(path, text);
  } catch {
    throw new Raised([
      diag('E_UNREADABLE', {
        subject,
        message: `Cannot write ${subject}; fix the permissions or remove the obstruction.`,
      }),
    ]);
  }
  return true;
}
