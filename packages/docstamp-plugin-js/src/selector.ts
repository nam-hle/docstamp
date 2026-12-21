const KINDS = ['function', 'class', 'interface', 'type', 'enum', 'variable', 'namespace'] as const;

export type Kind = (typeof KINDS)[number];
type Part = 'shape' | 'source';

export interface Selector {
  readonly name: string;
  readonly kind: Kind | undefined;
  readonly part: Part;
  readonly member: readonly string[] | undefined;
}

const KEYS = new Set(['name', 'kind', 'part', 'member']);
const isBlank = (character: string | undefined): boolean => character === ' ' || character === '\t';

// SPEC §4: leading and trailing U+0020 and U+0009, in one linear pass
function trimBlanks(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isBlank(text[start])) start += 1;
  while (end > start && isBlank(text[end - 1])) end -= 1;
  return text.slice(start, end);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// SPEC §4 step 6: split at "." outside an escape (`\.` and `\\`), in one pass
function splitMember(path: string): string[] {
  const segments: string[] = [];
  let text = '';
  for (let at = 0; at < path.length; at += 1) {
    const character = path[at]!;
    const next = path[at + 1];
    if (character === '\\' && (next === '.' || next === '\\')) {
      text += next;
      at += 1;
    } else if (character === '.') {
      segments.push(text);
      text = '';
    } else {
      text += character;
    }
  }
  segments.push(text);
  return segments;
}

// SPEC §4
export function parseSelector(value: unknown): Selector {
  const form = typeof value === 'string' ? { name: value } : value;
  if (!isRecord(form) || Object.keys(form).some((key) => !KEYS.has(key))) {
    throw new Error('The selector is a name or { name, kind?, part?, member? }.');
  }
  const { name, kind, part = 'shape', member } = form;
  if (typeof name !== 'string' || trimBlanks(name) === '') {
    throw new Error('The selector needs a non-empty name.');
  }
  if (kind !== undefined && !(KINDS as readonly unknown[]).includes(kind)) {
    throw new Error(`The kind of a selector is one of ${KINDS.join(', ')}.`);
  }
  if (part !== 'shape' && part !== 'source') {
    throw new Error('The part of a selector is shape or source.');
  }
  if (member !== undefined && typeof member !== 'string') {
    throw new Error('The member of a selector is a path such as toolbar.publish.');
  }
  const segments = member === undefined ? undefined : splitMember(member);
  if (segments?.includes('')) {
    throw new Error('The member of a selector has an empty key.');
  }
  return {
    name: trimBlanks(name),
    kind: kind as Kind | undefined,
    part,
    member: segments,
  };
}
