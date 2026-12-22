import type { Json } from 'docstamp';

const KEYS = ['name', 'kind', 'part', 'member'];

const escapeText = (text: string): string => text.replace(/[\\,=]/gu, (c) => `\\${c}`);

// SPEC §4.2: the Shorthand text that ParseSelect reads back to `select`, or none
export function formatSelect(select: Json): string | undefined {
  if (typeof select === 'string') return select === '' ? undefined : escapeText(select);
  if (select === null || typeof select !== 'object' || Array.isArray(select)) return undefined;
  const map = select as Record<string, Json>;
  const present = KEYS.filter((key) => key in map);
  if (present.length === 0 || present.length !== Object.keys(map).length) return undefined;
  if (!present.every((key) => typeof map[key] === 'string')) return undefined;
  return present.map((key) => `${key}=${escapeText(map[key] as string)}`).join(',');
}
