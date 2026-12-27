import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { withBlocks } from '../../../../../tests/unit/ui/apps-fixtures.tsx';
import { AppIssueList } from './AppIssueList.tsx';

afterEach(cleanup);

const DOC = withBlocks([{ id: 'list', type: 'list', title: 'Recent', collection: 'nope', primary: 'title' }]);

describe('AppIssueList', () => {
  it('lists each issue where it is, in the catalog words; a block issue selects the block', async () => {
    const onSelectBlock = vi.fn();
    render(
      <AppIssueList
        document={DOC}
        onSelectBlock={onSelectBlock}
        issues={[
          { path: 'blocks[0].collection', code: 'unknown_collection', message: 'x' },
          { path: 'variables[0].id', code: 'duplicate_id', message: 'y' },
        ]}
      />,
    );
    expect(screen.getByText(t('ui.apps.issueList.title.other', { count: 2 }))).toBeVisible();
    const place = t('ui.apps.outline.node', { kind: t('ui.apps.blocks.list'), detail: 'Recent' });
    await userEvent.click(
      screen.getByRole('button', {
        name: t('ui.apps.issueList.line', { place, message: t('ui.apps.issues.unknown_collection') }),
      }),
    );
    expect(onSelectBlock).toHaveBeenCalledWith('list');
    expect(
      screen.getByText(
        t('ui.apps.issueList.line', { place: t('ui.apps.issueList.app'), message: t('ui.apps.issues.duplicate_id') }),
      ),
    ).toBeVisible();
  });

  it('renders nothing without issues', () => {
    const { container } = render(<AppIssueList issues={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
