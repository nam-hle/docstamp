import type { ExtractResult } from 'docstamp';

import type { Group } from './declarations.ts';
import type { Selector } from './selector.ts';

const LISTED = 10;
const NEAREST = 5;

const oneLine = (text: string): string =>
  Array.from(text, (character) => {
    const code = character.codePointAt(0)!;
    return code < 0x20 || code === 0x7f ? ' ' : character;
  }).join('');

// SPEC §8.2: edit distance over code points, any value above `slack` meaning "too far"
function distance(a: readonly string[], b: readonly string[], slack: number): number {
  if (Math.abs(a.length - b.length) > slack) return slack + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (const [row, ca] of a.entries()) {
    const current = [row + 1];
    for (const [column, cb] of b.entries()) {
      current.push(
        Math.min(
          previous[column + 1]! + 1,
          current[column]! + 1,
          previous[column]! + (ca === cb ? 0 : 1),
        ),
      );
    }
    if (Math.min(...current) > slack) return slack + 1;
    previous = current;
  }
  return previous[b.length]!;
}

export interface Located {
  readonly group: Group;
  readonly line: number;
}

// SPEC §8.2 rule 3 and §8.4 rule 2: names near `wanted`, by distance then line
function nearest<T extends { readonly line: number }>(
  wanted: string,
  all: readonly T[],
  nameOf: (entry: T) => string,
): T[] {
  const letters = Array.from(wanted);
  const slack = Math.max(2, Math.floor(letters.length / 3));
  return all
    .map((entry) => ({
      entry,
      d:
        nameOf(entry).toLowerCase() === wanted.toLowerCase()
          ? 0
          : distance(Array.from(nameOf(entry)), letters, slack),
    }))
    .filter(({ d }) => d <= slack)
    .sort((x, y) => x.d - y.d || x.entry.line - y.entry.line)
    .map(({ entry }) => entry);
}

const listOf = <T>(found: readonly T[], cap: number, label: (entry: T) => string): string => {
  const shown = found.slice(0, cap).map(label).join(', ');
  return found.length > cap ? `${shown}, and ${found.length - cap} more` : shown;
};

export interface LocatedMember {
  readonly path: string;
  readonly key: string;
  readonly line: number;
}

// a key that holds "." or "\" is written as a member path writes it (SPEC §4 step 6)
export const pathText = (keys: readonly string[]): string =>
  keys.map((key) => key.replaceAll('\\', '\\\\').replaceAll('.', '\\.')).join('.');

// SPEC §8.4
export function notFoundMember(
  group: Group,
  keys: readonly string[],
  depth: number,
  all: readonly LocatedMember[],
): ExtractResult {
  const key = keys[depth]!;
  const walked = keys.slice(0, depth);
  const asked = `member named "${oneLine(pathText(keys))}" in ${group.kind} ${oneLine(group.name)}`;
  const near = nearest(key, all, (entry) => entry.key);
  const label = ({ path, line }: LocatedMember): string => `${oneLine(path)} (line ${line})`;
  const holder = walked.length === 0 ? 'the declaration' : `"${oneLine(pathText(walked))}"`;
  const message =
    all.length === 0
      ? `No ${asked}; ${holder} has no selectable members.`
      : near.length > 0
        ? `No ${asked}; nearest: ${listOf(near, NEAREST, label)}.`
        : `No ${asked}; ${holder} has: ${listOf(all, LISTED, label)}.`;
  return { diagnostics: [{ severity: 'warning', code: 'member-not-found', message }] };
}

// SPEC §8.2
export function notFound(selector: Selector, all: readonly Located[]): ExtractResult {
  const label = ({ group, line }: Located): string =>
    `${group.kind} ${oneLine(group.name)} (line ${line})`;
  const listed = (found: readonly Located[], cap: number): string => listOf(found, cap, label);
  const asked = `${selector.kind === undefined ? 'declaration' : selector.kind} named "${oneLine(selector.name)}"`;
  const sameName = all.filter(({ group }) => group.name === selector.name);
  const near = nearest(selector.name, all, ({ group }) => group.name);
  const message =
    all.length === 0
      ? `No ${asked}; the file has no declarations.`
      : sameName.length > 0
        ? `No ${asked}; the file declares ${listed(sameName, NEAREST)}; correct the kind.`
        : near.length > 0
          ? `No ${asked}; nearest: ${listed(near, NEAREST)}.`
          : `No ${asked}; the file declares: ${listed(all, LISTED)}.`;
  return { diagnostics: [{ severity: 'warning', code: 'declaration-not-found', message }] };
}
