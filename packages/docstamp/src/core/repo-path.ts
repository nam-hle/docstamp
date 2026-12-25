// SPEC §4
export function isRepoPath(s: string): boolean {
  if (s === '' || s.includes('\u0000') || s.normalize('NFC') !== s) return false;
  return s.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

// SPEC §7.2: a name below the RepoPath `dir`, which is empty for the Root
export const joinRepoPath = (dir: string, name: string): string =>
  dir === '' ? name : `${dir}/${name}`;
