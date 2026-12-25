import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { Raised, diag } from '../core/diagnostics.ts';
import type { Host } from '../host/host.ts';
import type { Universe } from '../universe/walk.ts';

// SPEC §10.3
const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

// SPEC §10.1
export function isBinary(bytes: Buffer): boolean {
  return bytes.subarray(0, 8192).includes(0);
}

// SPEC §10.2 step 4: bytes map one to one to latin1 code points, so lines survive the round trip
function withoutLines(body: Buffer, indexes: readonly number[]): Buffer {
  const dropped = new Set(indexes);
  const kept = body
    .toString('latin1')
    .split(/(?<=\n)/u)
    .filter((_, index) => !dropped.has(index));
  return Buffer.from(kept.join(''), 'latin1');
}

function crlfToLf(bytes: Buffer): Buffer {
  const out = Buffer.alloc(bytes.length);
  let length = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x0d && bytes[i + 1] === 0x0a) continue;
    out[length++] = bytes[i]!;
  }
  return out.subarray(0, length);
}

interface Normalized {
  readonly content: Buffer;
  readonly binary: boolean;
}

// SPEC §10.2 step 1
const normalizeLink = (target: string): Normalized => {
  const stored = Buffer.from(target.replaceAll('\\', '/'), 'utf8');
  return { content: Buffer.concat([Buffer.from('link\u0000'), stored]), binary: false };
};

// SPEC §10.2 steps 3 to 5; the binary decision is made once, on the file's own bytes (§10.1)
function normalizeBytes(bytes: Buffer, hashLines: readonly number[] | undefined): Normalized {
  if (isBinary(bytes)) {
    return { content: Buffer.concat([Buffer.from('file\u0000'), bytes]), binary: true };
  }
  const body = crlfToLf(bytes);
  const kept = hashLines === undefined ? body : withoutLines(body, hashLines);
  return { content: Buffer.concat([Buffer.from('file\u0000'), kept]), binary: false };
}

// SPEC §12.3.1: the file Hash of an object git stores, a link's object being its target
export function storedHash(
  bytes: Buffer,
  link: boolean,
  hashLines: readonly number[] | undefined,
): string {
  const normalized = link
    ? normalizeLink(bytes.toString('utf8'))
    : normalizeBytes(bytes, hashLines);
  return sha256Hex(normalized.content);
}

function normalize(host: Host, root: string, u: Universe, path: string): Normalized {
  const abs = join(root, u.onDisk.get(path) ?? path);
  try {
    if (u.kinds.get(path) === 'link') return normalizeLink(host.fs.readLink(abs));
    return normalizeBytes(host.fs.readFile(abs), u.marked?.get(path));
  } catch {
    throw new Raised([diag('E_UNREADABLE', { subject: path })]);
  }
}

// SPEC §10.2, §9.6.3
export function normalizedContent(host: Host, root: string, u: Universe, path: string): Buffer {
  return normalize(host, root, u, path).content;
}

const FILE_TAG = Buffer.from('file\u0000');

// SPEC §8.7: the text a Plugin sees is the normalized content of §10.2 as UTF-8
export function selectableText(host: Host, root: string, u: Universe, path: string): string {
  const { content, binary } = normalize(host, root, u, path);
  const fail = (why: string) =>
    new Raised([
      diag('E_SELECT', {
        subject: path,
        message: `The file is ${why}; a plugin reads only text.`,
      }),
    ]);
  if (!content.subarray(0, FILE_TAG.length).equals(FILE_TAG)) throw fail('a link');
  const body = content.subarray(FILE_TAG.length);
  if (binary) throw fail('binary');
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body);
  } catch {
    throw fail('not valid UTF-8');
  }
}

// SPEC §10.3
export function fileHash(host: Host, root: string, u: Universe, path: string): string {
  return sha256Hex(normalizedContent(host, root, u, path));
}

export interface Fragment {
  readonly path: string;
  readonly select: string;
  readonly parts: readonly { readonly content: string }[];
}

// SPEC §10.4 step 3: one section per Selected Dependency, only when there is one
const fragmentSection = (fragment: Fragment): string => {
  const head = `select\u0000${fragment.path}\u0000${fragment.select}\u0000${fragment.parts.length}\n`;
  const body = fragment.parts.map(({ content }) => `${sha256Hex(Buffer.from(content, 'utf8'))}\n`);
  return head + body.join('');
};

// SPEC §10.4 (pure part: input already hashed)
export function dependencyHashFrom(
  entries: ReadonlyArray<[string, string]>,
  fragments: readonly Fragment[] = [],
): string {
  const parts = entries.map(([path, hash]) => `${path}\u0000${hash}\n`);
  return sha256Hex(Buffer.from(parts.join('') + fragments.map(fragmentSection).join(''), 'utf8'));
}
