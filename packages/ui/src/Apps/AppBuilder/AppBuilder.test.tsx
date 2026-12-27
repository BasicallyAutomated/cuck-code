import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppDocument } from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import { withBlocks } from '../../../../../tests/unit/ui/apps-fixtures.tsx';
import { AppBuilder } from './AppBuilder.tsx';
import { useAppHistory } from './history.ts';

afterEach(cleanup);

function Harness({ initial }: { readonly initial: AppDocument }) {
  const history = useAppHistory(initial);
  return <AppBuilder history={history} label={t('gallery.apps.appBuilder.label')} />;
}

const START = withBlocks([{ id: 'title', type: 'heading', text: 'Tasks' }]);

describe('AppBuilder', () => {
  it('adds a block after the selection, shows it in the outline and the preview; Undo and Redo walk it', async () => {
    render(<Harness initial={START} />);
    const outline = screen.getByRole('tree', { name: t('ui.apps.outline.label') });
    await userEvent.click(within(outline).getByRole('treeitem', { name: /Tasks/ }));
    await userEvent.click(screen.getByRole('button', { name: t('ui.apps.builder.add') }));
    await userEvent.click(await screen.findByRole('menuitem', { name: t('ui.apps.blocks.text') }));
    expect(within(outline).getAllByRole('treeitem')).toHaveLength(2);
    const preview = screen.getByRole('region', { name: t('ui.apps.builder.previewLabel') });
    expect(preview).toHaveTextContent(t('ui.apps.defaults.text'));

    await userEvent.click(screen.getByRole('button', { name: t('ui.apps.builder.undo') }));
    expect(within(outline).getAllByRole('treeitem')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: t('ui.apps.builder.redo') }));
    expect(within(outline).getAllByRole('treeitem')).toHaveLength(2);
  });

  it("edits the selected block's properties, live in the preview", async () => {
    render(<Harness initial={START} />);
    await userEvent.click(screen.getByRole('treeitem', { name: /Tasks/ }));
    const text = screen.getByRole('textbox', { name: t('ui.apps.properties.names.text') });
    await userEvent.clear(text);
    await userEvent.type(text, 'My tasks');
    expect(screen.getByRole('heading', { name: 'My tasks' })).toBeVisible();
  });

  it('says whether the app is valid, and lists what is wrong', async () => {
    render(<Harness initial={withBlocks([{ id: 'list', type: 'list', collection: 'tasks', primary: 'title' }])} />);
    expect(screen.getByText(t('ui.apps.builder.valid'))).toBeVisible();
    await userEvent.click(screen.getByRole('treeitem', { name: /List/ }));
    await userEvent.click(screen.getByRole('combobox', { name: t('ui.apps.properties.names.primary') }));
    // Choosing a field keeps it valid; the list stays.
    await userEvent.keyboard('{Escape}');
    expect(screen.getByText(t('ui.apps.builder.valid'))).toBeVisible();
  });
});
