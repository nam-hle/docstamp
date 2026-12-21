import { diag } from '../core/diagnostics.ts';
import type { Declaration, Diagnostic, Rule } from '../core/types.ts';
import { matchTemplate, parseTemplate, substitute } from '../pattern/rule.ts';

// SPEC §9.7.5: the Declarations the Rules make for the files of the Universe
export function expandRules(
  rules: readonly Rule[],
  paths: readonly string[],
): { declarations: Declaration[]; warnings: Diagnostic[] } {
  const made: Declaration[] = [];
  const unmatched: Rule[] = [];
  for (const rule of rules) {
    // readConfig has validated the key (§9.7.4 step 2.1)
    const template = parseTemplate(rule.key);
    if (typeof template === 'string') continue;
    const before = made.length;
    for (const path of paths) {
      const bindings = matchTemplate(template, path);
      if (bindings === null) continue;
      made.push({
        file: path,
        dependencies: rule.dependencies.map((text) => substitute(text, bindings)),
        ...(rule.use === undefined ? {} : { use: rule.use }),
        rule: rule.key,
        ...(rule.note === undefined ? {} : { note: rule.note }),
      });
    }
    if (made.length === before) unmatched.push(rule);
  }
  const warnings = unmatched.map((rule) =>
    diag('W_EMPTY_RULE', {
      subject: rule.key,
      message: 'No file fits the rule yet, so it declares nothing: correct its key, or keep it.',
    }),
  );
  return { declarations: made, warnings };
}
