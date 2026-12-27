/**
 * Ultrareview's pure parts (./UltrareviewPanel.tsx): what the dialog's choice names as the CLI's target, what a
 * review's target says on the page, where a finding is, and the message "Fix these findings" sends to the agent.
 */
import {
  CODE_ULTRAREVIEW_PR_PATTERN,
  CODE_ULTRAREVIEW_REF_PATTERN,
  type CodeUltrareviewFinding,
} from '../../../../../api/contract/index.ts';
import type { t as translate } from '../../../../../copy/index.ts';

type T = typeof translate;

/** The dialog's three choices: the branch against its default branch, a pull request, or another base. */
export type UltrareviewTargetKind = 'branch' | 'pr' | 'base';
export const ULTRAREVIEW_TARGET_KINDS = ['branch', 'pr', 'base'] as const satisfies readonly UltrareviewTargetKind[];

/** What the choice sends as `target` (null: the default branch), or which field is wrong. */
export function targetOf(
  kind: UltrareviewTargetKind,
  pr: string,
  base: string,
): { readonly target: string | null } | { readonly invalid: 'pr' | 'base' } {
  if (kind === 'branch') return { target: null };
  if (kind === 'pr') {
    // `#1234` reads as 1234, as Claude Code's own command takes it.
    const number = pr.trim().replace(/^#/, '');
    return CODE_ULTRAREVIEW_PR_PATTERN.test(number) ? { target: number } : { invalid: 'pr' };
  }
  const ref = base.trim();
  return CODE_ULTRAREVIEW_REF_PATTERN.test(ref) ? { target: ref } : { invalid: 'base' };
}

/** A review's target as the page says it. */
export function targetText(t: T, target: string | null): string {
  if (target === null) return t('code.agent.ultrareview.branchTarget');
  if (CODE_ULTRAREVIEW_PR_PATTERN.test(target)) return t('code.agent.ultrareview.prTarget', { number: target });
  return t('code.agent.ultrareview.baseTarget', { base: target });
}

/** Where a finding is (`src/a.ts:12`, or the file alone), or null when the review named no file. */
export function whereOf(t: T, finding: CodeUltrareviewFinding): string | null {
  if (finding.file === null) return null;
  return finding.line === null
    ? finding.file
    : t('code.agent.ultrareview.where', { file: finding.file, line: finding.line });
}

/** The message "Fix these findings" sends to the agent: each finding's place, title and explanation. */
export function fixMessage(t: T, findings: readonly CodeUltrareviewFinding[]): string {
  const items = findings.map((finding, at) => {
    const head = t('code.agent.ultrareview.fixItem', {
      number: at + 1,
      where: whereOf(t, finding) ?? t('code.agent.ultrareview.fixGeneral'),
      title: finding.title === '' ? t('code.agent.ultrareview.untitled') : finding.title,
    });
    return finding.description === null ? head : `${head}\n${finding.description}`;
  });
  return [t('code.agent.ultrareview.fixIntro'), ...items].join('\n\n');
}
