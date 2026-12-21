import { isRepoPath } from './repo-path.ts';
import type { Declaration, PartRef, SelectedEntry } from './types.ts';

// SPEC §8.7 SplitDependency: the first ":" that no "\" escapes (kept in sync with pattern/split.ts)
function splitAt(text: string): number {
  for (let at = 0; at < text.length; at += 1) {
    if (text[at] === '\\') at += 1;
    else if (text[at] === ':') return at;
  }
  return -1;
}

function hasControl(text: string): boolean {
  for (const ch of text) if (ch.codePointAt(0)! < 0x20 || ch === '\u007f') return true;
  return false;
}

// SPEC §9.4.1 ReadKey: the name of a Declaration and its part, or null for a key that is none
export function readKey(key: string): { file: string; part?: PartRef } | null {
  const at = splitAt(key);
  const path = (at < 0 ? key : key.slice(0, at)).replaceAll('\\:', ':');
  if (!isRepoPath(path)) return null;
  if (at < 0) return { file: path };
  const raw = key.slice(at + 1);
  if (raw === '' || hasControl(raw) || key.normalize('NFC') !== key) return null;
  return { file: `${path}:${raw}`, part: { path, raw } };
}

// SPEC §9.4.1: a Lockfile key is a RepoPath or the name of a Part Declaration
export function isLockKey(key: string): boolean {
  if (isRepoPath(key)) return true;
  for (let at = key.indexOf(':'); at >= 0; at = key.indexOf(':', at + 1)) {
    const raw = key.slice(at + 1);
    if (isRepoPath(key.slice(0, at)) && raw !== '' && !hasControl(raw)) {
      return key.normalize('NFC') === key;
    }
  }
  return false;
}

// SPEC §9.4.1: the file a Declaration is about, which a part shares with its document
export const documentOf = (declaration: Pick<Declaration, 'file' | 'part'>): string =>
  declaration.part?.path ?? declaration.file;

// SPEC §9.4.1: the part of a Part Declaration as a Selected Dependency of its document, for the
// checks and the extraction that a dependency gets; it is never a dependency of the Declaration
export function partEntry(declaration: Declaration): SelectedEntry[] {
  const { part } = declaration;
  if (part?.select === undefined) return [];
  return [{ path: part.path, select: part.select, written: declaration.file }];
}
