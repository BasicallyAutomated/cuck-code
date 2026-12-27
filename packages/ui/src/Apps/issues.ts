/**
 * Validation issues as the person reads them: the validator's messages are worded for the model (English, with
 * paths); the builder shows the catalog's text for each issue's code instead (`ui.apps.issues.*`), next to the
 * property it is about.
 */
import type { AppIssue } from '../contract/app-contract.generated.ts';
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';

/** The catalog's words for an issue. */
export const issueText = (issue: AppIssue): CopyText => t(`ui.apps.issues.${issue.code}`);

/**
 * The issues of the block at `blockPath`, by the property they are about (`blocks[1].measure.field` → `measure`);
 * an issue of the block itself (its id, an unknown property) is under `''`.
 */
export function issuesByProperty(issues: readonly AppIssue[], blockPath: string): ReadonlyMap<string, AppIssue> {
  const out = new Map<string, AppIssue>();
  for (const issue of issues) {
    if (!issue.path.startsWith(`${blockPath}.`)) continue;
    const rest = issue.path.slice(blockPath.length + 1);
    const property = /^[A-Za-z]+/.exec(rest)?.[0] ?? '';
    // A block inside this one has its own issues: `children[0]…`, `tabs[1].children…` belong to that block.
    if ((property === 'children' || property === 'tabs') && /^(?:children|tabs\[\d+\]\.children)\[/.test(rest))
      continue;
    if (!out.has(property)) out.set(property, issue);
  }
  return out;
}
