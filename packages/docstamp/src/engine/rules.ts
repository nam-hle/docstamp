import { diag } from '../core/diagnostics.ts';
import type { Declaration, Diagnostic, Rule } from '../core/types.ts';
import { parsePattern } from '../pattern/parse.ts';
import { patternMatches } from '../pattern/match.ts';
import { matchTemplate, parseTemplate, substitute } from '../pattern/rule.ts';

// SPEC §9.7.5: the Declarations the Rules make for the files of the Universe
export function expandRules(
  rules: readonly Rule[],
  paths: readonly string[],
): { declarations: Declaration[]; warnings: Diagnostic[] } {
  const made: Declaration[] = [];
  const unmatched: Rule[] = [];
  const warnings: Diagnostic[] = [];
  for (const rule of rules) {
    // readConfig has validated the key (§9.7.4 step 2.1)
    const template = parseTemplate(rule.key);
    if (typeof template === 'string') continue;
    // readConfig has validated every except (§9.7.4 step 2.3)
    const excepts = rule.except.map((text) => ({ text, parsed: parsePattern(text)! }));
    const spared = new Set<string>();
    let fitted = false;
    for (const path of paths) {
      const bindings = matchTemplate(template, path);
      if (bindings === null) continue;
      fitted = true;
      const hit = excepts.filter((e) => patternMatches(e.parsed, path));
      if (hit.length > 0) {
        for (const e of hit) spared.add(e.text);
        continue;
      }
      made.push({
        file: path,
        dependencies: rule.dependencies.map((text) => substitute(text, bindings)),
        ...(rule.use === undefined ? {} : { use: rule.use }),
        rule: rule.key,
        ...(rule.note === undefined ? {} : { note: rule.note }),
      });
    }
    if (!fitted) unmatched.push(rule);
    else {
      for (const e of rule.except) {
        if (spared.has(e)) continue;
        warnings.push(
          diag('W_EMPTY_EXCLUSION', {
            subject: e,
            message: `The except pattern spares no file the rule ${rule.key} fits.`,
          }),
        );
      }
    }
  }
  warnings.push(
    ...unmatched.map((rule) =>
      diag('W_EMPTY_RULE', {
        subject: rule.key,
        message: 'No file fits the rule yet, so it declares nothing: correct its key, or keep it.',
      }),
    ),
  );
  return { declarations: made, warnings };
}
