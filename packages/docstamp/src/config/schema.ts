import { PATTERN_SCHEMA, PRESET_NAME, SELECTED_SCHEMA } from './value.ts';

// SPEC §8.7, §9.3: a Pattern or a Selected Dependency
const DEPENDENCY = { anyOf: [PATTERN_SCHEMA, SELECTED_SCHEMA] } as const;

// SPEC §9.3 step 6: one Pattern or a non-empty List of them
const PATTERNS = {
  anyOf: [PATTERN_SCHEMA, { type: 'array', minItems: 1, items: PATTERN_SCHEMA }],
} as const;

// SPEC §9.3 step 6, §13.5: the files that need a Declaration, and which Declarations count
const COVERAGE_ENTRY = {
  type: 'object',
  additionalProperties: false,
  required: ['files'],
  properties: { files: PATTERNS, by: PATTERNS },
} as const;

// SPEC §9.3
const USE = { type: 'array', uniqueItems: true, items: { type: 'string' } } as const;

// SPEC §9.3 step 8.3: an empty `use` only where `default-presets` is present
const configSchema = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  title: 'docstamp configuration',
  type: 'object',
  additionalProperties: false,
  required: ['version', 'files'],
  properties: {
    version: { const: 2 },
    // SPEC §6: ".." segments only
    root: { type: 'string', pattern: '^\\.\\.(/\\.\\.)*$' },
    gitignore: { type: 'boolean', default: true },
    ignore: { type: 'array', items: { type: 'string' }, default: [] },
    include: { type: 'array', minItems: 1, items: PATTERN_SCHEMA, default: ['**/*.md'] },
    presets: {
      type: 'object',
      additionalProperties: false,
      patternProperties: {
        [PRESET_NAME.source]: { type: 'array', minItems: 1, items: PATTERN_SCHEMA },
      },
    },
    'default-presets': { ...USE, minItems: 1 },
    undeclared: {
      type: 'object',
      additionalProperties: false,
      properties: { ignore: { type: 'array', items: PATTERN_SCHEMA, default: [] } },
    },
    coverage: { type: 'array', items: { anyOf: [PATTERN_SCHEMA, COVERAGE_ENTRY] }, default: [] },
    rules: {
      type: 'object',
      additionalProperties: {
        type: 'object',
        additionalProperties: false,
        required: ['dependencies'],
        properties: {
          dependencies: { type: 'array', minItems: 1, items: PATTERN_SCHEMA },
          except: { type: 'array', items: PATTERN_SCHEMA },
          use: USE,
          note: { type: 'string', pattern: '^[^\\u0000-\\u001f\\u007f]+$' },
        },
      },
    },
    files: {
      type: 'object',
      additionalProperties: {
        type: 'object',
        additionalProperties: false,
        required: ['dependencies'],
        properties: {
          dependencies: { type: 'array', minItems: 1, items: DEPENDENCY },
          use: USE,
        },
      },
    },
  },
  anyOf: [
    { required: ['default-presets'] },
    {
      properties: {
        files: { additionalProperties: { properties: { use: { minItems: 1 } } } },
        rules: { additionalProperties: { properties: { use: { minItems: 1 } } } },
      },
    },
  ],
} as const;

export const renderSchema = (): string => `${JSON.stringify(configSchema, null, 2)}\n`;
