/**
 * AppIssueList — what makes an app invalid (the props' JSDoc in ../../types.ts says when to use it): an IssueList
 * titled with the count, one line per issue — where (the block's kind and name, or "The app") and what, in the
 * catalog's words. With `onSelectBlock`, a block's line is a button that selects it.
 */
import type { AppIssue } from '../../contract/app-contract.generated.ts';
import { t } from '../../adapters/strings.ts';
import type { AppIssueListProps, CopyText } from '../../types.ts';
import { IssueList } from '../../IssueList/IssueList.tsx';
import { pluralForm } from '../../lib/count.ts';
import { blockAtPath, findBlock } from '../AppBuilder/edit.ts';
import { blockDetail } from '../describe.ts';
import { issueText } from '../issues.ts';
import { APP_BLOCKS } from '../registry.ts';

export function AppIssueList({ issues, onSelectBlock, document }: AppIssueListProps) {
  if (issues.length === 0) return null;
  const blocks = document?.kind === 'blocks' ? document : null;
  const placeOf = (issue: AppIssue): { readonly text: CopyText; readonly blockId: string | null } => {
    const blockId = blocks === null ? null : blockAtPath(blocks, issue.path);
    const block = blockId === null || blocks === null ? null : findBlock(blocks, blockId);
    if (block === null) return { text: t('ui.apps.issueList.app'), blockId: null };
    const detail = blockDetail(block);
    const kind = APP_BLOCKS[block.type].label();
    return {
      text: detail === '' ? kind : t('ui.apps.outline.node', { kind, detail }),
      blockId: block.id,
    };
  };
  return (
    <IssueList
      title={
        pluralForm(issues.length) === 'one'
          ? t('ui.apps.issueList.title.one')
          : t('ui.apps.issueList.title.other', { count: issues.length })
      }
      issues={issues.map((issue, index) => {
        const place = placeOf(issue);
        const { blockId } = place;
        return {
          id: `${issue.path}:${String(index)}`,
          text: t('ui.apps.issueList.line', { place: place.text, message: issueText(issue) }),
          ...(onSelectBlock === undefined || blockId === null
            ? {}
            : {
                onSelect: () => {
                  onSelectBlock(blockId);
                },
              }),
        };
      })}
    />
  );
}
