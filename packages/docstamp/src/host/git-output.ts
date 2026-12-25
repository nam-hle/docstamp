import type { ChainCommit, LogEntry, RawChange, TreeEntry } from './git.ts';

const nulFields = (output: string): string[] => {
  const fields = output.split('\0');
  fields.pop();
  return fields.map((f) => f.normalize('NFC'));
};

// SPEC §12.3 step 2
export function parseNameList(output: string): string[] {
  return nulFields(output);
}

// SPEC §12.3 step 2
export function parseNameStatus(output: string): RawChange[] | null {
  if (output !== '' && !output.endsWith('\0')) return null;
  const fields = nulFields(output);
  if (fields.length % 2 !== 0) return null;
  const changes: RawChange[] = [];
  for (let i = 0; i < fields.length; i += 2) {
    changes.push({ status: fields[i] as string, path: fields[i + 1] as string });
  }
  return changes;
}

const TREE_ENTRY = /^(100644|100755) blob ([0-9a-f]+)\t(.*)$/su;

// SPEC §12.3 step 8: path to object name, regular files only
export function parseTree(output: string): Map<string, string> {
  const objects = new Map<string, string>();
  for (const field of nulFields(output)) {
    const match = TREE_ENTRY.exec(field);
    if (match) objects.set(match[3]!, match[2]!);
  }
  return objects;
}

const STORED_MODE = /^(?:100644|100755|120000)$/u;
const TREE_ROW = /^(\d+) \w+ ([0-9a-f]+)\t(.*)$/su;
const RAW_ROW = /^:(\d+) \d+ ([0-9a-f]+) [0-9a-f]+ \w+$/u;

const storedEntry = (mode: string, object: string): TreeEntry | null =>
  STORED_MODE.test(mode) ? { mode, object } : null;

// SPEC §12.3.1 step 2: path to entry, regular files and links
export function parseEntries(output: string): Map<string, TreeEntry> {
  const entries = new Map<string, TreeEntry>();
  for (const field of nulFields(output)) {
    const match = TREE_ROW.exec(field);
    const entry = match === null ? null : storedEntry(match[1]!, match[2]!);
    if (entry !== null) entries.set(match![3]!, entry);
  }
  return entries;
}

// SPEC §12.3.1 step 3: `\u0001<id> NUL <parents> NUL` then `:modes objects status NUL path NUL`
export function parseChain(output: string): ChainCommit[] | null {
  const tokens = output.split('\0');
  if (tokens.pop() !== '') return null;
  const commits: ChainCommit[] = [];
  let index = 0;
  while (index < tokens.length) {
    const parents = tokens[index + 1];
    if (!isHeader(tokens[index]!) || parents === undefined) return null;
    const id = tokens[index]!.slice(1);
    const parent = parents.split(' ')[0] || null;
    index += 2;
    const changes: ChainCommit['changes'][number][] = [];
    while (index < tokens.length && !isHeader(tokens[index]!)) {
      const row = tokens[index]!.replace(/^\n/u, '');
      index += 1;
      if (row === '') continue;
      const match = RAW_ROW.exec(row);
      const path = tokens[index];
      if (match === null || path === undefined) return null;
      changes.push({ path: path.normalize('NFC'), before: storedEntry(match[1]!, match[2]!) });
      index += 1;
    }
    commits.push({ id, parent, changes });
  }
  return commits;
}

// SPEC §12.3.1: `<object> <type> <size> LF <bytes> LF` per object of `cat-file --batch`
export function parseBatch(output: Buffer): Map<string, Buffer> {
  const blobs = new Map<string, Buffer>();
  let at = 0;
  while (at < output.length) {
    const end = output.indexOf(0x0a, at);
    const [object, type, size] = output.subarray(at, end).toString('latin1').split(' ');
    if (end === -1 || type !== 'blob' || size === undefined) throw new Error('unreadable object');
    blobs.set(object!, output.subarray(end + 1, end + 1 + Number(size)));
    at = end + 2 + Number(size);
  }
  return blobs;
}

const COMMIT_ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u;
const isHeader = (token: string): boolean =>
  token.startsWith('\u0001') && COMMIT_ID.test(token.slice(1));

// SPEC §12.4 step 5: `\u0001<id> NUL <seconds> NUL` then the paths, each ended by NUL
export function parseLog(output: string): LogEntry[] | null {
  const tokens = output.split('\0');
  if (tokens.pop() !== '') return null;
  const commits: LogEntry[] = [];
  let index = 0;
  while (index < tokens.length) {
    const seconds = tokens[index + 1];
    if (!isHeader(tokens[index]!) || seconds === undefined || !/^[0-9]+$/u.test(seconds)) {
      return null;
    }
    const id = tokens[index]!.slice(1);
    index += 2;
    const paths: string[] = [];
    while (index < tokens.length && !isHeader(tokens[index]!)) {
      const path = (
        paths.length === 0 ? tokens[index]!.replace(/^\n/u, '') : tokens[index]!
      ).normalize('NFC');
      if (path !== '') paths.push(path);
      index += 1;
    }
    commits.push({ id, seconds: Number(seconds), paths });
  }
  return commits;
}
