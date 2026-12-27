/**
 * One-line descriptions of an invariant's rule and a tripwire's trigger (pure; the screens show them as data). The
 * rule's words come from the copy (`translate` is the screen's `useCopy()`); the glob and pattern are shown as written.
 */
import type { CodeInvariantRule, CodeTripwireTrigger } from '../../../../api/contract/index.ts';
import type { t } from '../../../../copy/index.ts';

export function invariantRuleText(translate: typeof t, rule: CodeInvariantRule): string {
  switch (rule.kind) {
    case 'forbid_path':
      return translate('code.knowledge.rules.ruleForbidPath', { glob: rule.pathGlob });
    case 'forbid_pattern':
      return translate('code.knowledge.rules.ruleForbidPattern', { glob: rule.pathGlob, pattern: rule.pattern });
    case 'require_pattern':
      return translate('code.knowledge.rules.ruleRequirePattern', { glob: rule.pathGlob, pattern: rule.pattern });
  }
}

export function tripwireTriggerText(trigger: CodeTripwireTrigger): string {
  const parts = [trigger.pathGlob, trigger.pattern === null ? null : `/${trigger.pattern}/`, trigger.toolName].filter(
    (part): part is string => part !== null,
  );
  return parts.join(' · ');
}

export type InitChoice = 'accept' | 'edit' | 'drop';

/** An item's choice before the person touches it: accepted, except a file they edited (kept unless they edit it). */
export const defaultChoice = (item: { readonly action: 'create' | 'update' | 'conflict' }): InitChoice =>
  item.action === 'conflict' ? 'drop' : 'accept';

/** The decisions `applyCodeInit` takes, from the review's per-item choices (an untouched item: `defaultChoice`). */
export function decisionsOf(
  items: readonly {
    readonly id: string;
    readonly action: 'create' | 'update' | 'conflict';
    readonly content: string | null;
    readonly tripwire: { readonly text: string } | null;
  }[],
  choices: Readonly<Record<string, InitChoice>>,
  edits: Readonly<Record<string, string>>,
): readonly (
  | { readonly itemId: string; readonly decision: 'accept' | 'drop' }
  | { readonly itemId: string; readonly decision: 'edit'; readonly content: string }
)[] {
  return items.map((item) => {
    const choice = choices[item.id] ?? defaultChoice(item);
    if (choice !== 'edit') return { itemId: item.id, decision: choice };
    return { itemId: item.id, decision: 'edit', content: edits[item.id] ?? item.content ?? item.tripwire?.text ?? '' };
  });
}
