import { comparePaths } from '../core/order.ts';
import type { ChainCommit, Git, TreeEntry } from '../host/git.ts';
import { dependencyHashFrom, storedHash } from '../hash/hash.ts';
import { scanFrontmatter } from '../inline/frontmatter.ts';

// SPEC §12.3.1 steps 3 and 4
const CHAIN_LIMIT = 1000;
const CANDIDATE_LIMIT = 100;

// What one run remembers across its Results
export interface ReviewedCache {
  readonly states: Map<string, ReadonlyMap<string, TreeEntry>>;
  readonly chains: Map<string, readonly ChainCommit[]>;
  readonly hashes: Map<string, string>;
}

export const createReviewedCache = (): ReviewedCache => ({
  states: new Map(),
  chains: new Map(),
  hashes: new Map(),
});

// What the CLI knows of the tree of now
export interface ReviewedSearch {
  readonly admits: (path: string) => boolean;
  readonly isStamped: (path: string) => boolean;
  readonly cache: ReviewedCache;
}

interface Candidate {
  readonly commit: string;
  readonly state: ReadonlyMap<string, TreeEntry>;
}

// SPEC §12.3.1 step 4: the states below the review commit, newest first
export function candidatesOf(
  top: ReadonlyMap<string, TreeEntry>,
  chain: readonly ChainCommit[],
  isConsidered: (path: string) => boolean,
): Candidate[] {
  const state = new Map([...top].filter(([path]) => isConsidered(path)));
  const candidates: Candidate[] = [];
  for (const { parent, changes } of chain) {
    const touched = changes.filter(({ path }) => isConsidered(path));
    if (touched.length === 0 || parent === null) continue;
    for (const { path, before } of touched) {
      if (before === null) state.delete(path);
      else state.set(path, before);
    }
    candidates.push({ commit: parent, state: new Map(state) });
    if (candidates.length === CANDIDATE_LIMIT) break;
  }
  return candidates;
}

const isLink = (entry: TreeEntry): boolean => entry.mode === '120000';

const hashKey = (path: string, entry: TreeEntry, search: ReviewedSearch): string =>
  `${isLink(entry) ? 'link' : search.isStamped(path) ? 'stamped' : 'file'} ${entry.object}`;

function readHashes(git: Git, candidates: readonly Candidate[], search: ReviewedSearch): void {
  const missing = new Map<string, { path: string; entry: TreeEntry }>();
  for (const { state } of candidates) {
    for (const [path, entry] of state) {
      const key = hashKey(path, entry, search);
      if (!search.cache.hashes.has(key)) missing.set(key, { path, entry });
    }
  }
  if (missing.size === 0) return;
  const blobs = git.blobs([...new Set([...missing.values()].map(({ entry }) => entry.object))]);
  for (const [key, { path, entry }] of missing) {
    const bytes = blobs.get(entry.object)!;
    const lines = search.isStamped(path)
      ? scanFrontmatter(bytes.toString('utf8'))?.hashLines
      : undefined;
    search.cache.hashes.set(key, storedHash(bytes, isLink(entry), lines));
  }
}

const remember = <V>(cache: Map<string, V>, key: string, read: () => V): V => {
  const known = cache.get(key) ?? read();
  cache.set(key, known);
  return known;
};

// SPEC §12.3.1; `isDependency` is the selection of the patterns of now
export function reviewedState(
  git: Git,
  commit: string,
  hash: string,
  isDependency: (path: string) => boolean,
  search: ReviewedSearch,
): string | null {
  try {
    const { states, chains, hashes } = search.cache;
    const top = remember(states, commit, () => git.entriesAt(commit));
    const chain = remember(chains, commit, () => git.firstParentChain(commit, CHAIN_LIMIT) ?? []);
    const candidates = candidatesOf(
      top,
      chain,
      (path) => search.admits(path) && isDependency(path),
    );
    readHashes(git, candidates, search);
    const hashOf = ({ state }: Candidate): string =>
      dependencyHashFrom(
        [...state]
          .sort(([a], [b]) => comparePaths(a, b))
          .map(([path, entry]) => [path, hashes.get(hashKey(path, entry, search))!]),
      );
    return candidates.find((candidate) => hashOf(candidate) === hash)?.commit ?? null;
  } catch {
    return null;
  }
}
