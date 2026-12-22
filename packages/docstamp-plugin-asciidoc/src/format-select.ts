import type { Json } from 'docstamp';

// SPEC §4.2: the Shorthand text that ParseSelect reads back to `select`, or none
export function formatSelect(select: Json): string | undefined {
  if (typeof select === 'string') return select;
  if (select === null || typeof select !== 'object' || Array.isArray(select)) return undefined;
  const { title, level, anchor, ...rest } = select as Record<string, Json>;
  if (Object.keys(rest).length > 0) return undefined;
  if (typeof anchor === 'string' && title === undefined && level === undefined) {
    return `#${anchor}`;
  }
  if (typeof title !== 'string' || anchor !== undefined) return undefined;
  if (typeof level !== 'number' || !Number.isInteger(level) || level < 1 || level > 6) {
    return undefined;
  }
  return `${'='.repeat(level)} ${title}`;
}
