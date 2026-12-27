import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppBlock } from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import { withBlocks } from '../../../../../tests/unit/ui/apps-fixtures.tsx';
import { AppPropertiesPanel } from './AppPropertiesPanel.tsx';

afterEach(cleanup);

const TABLE: AppBlock = { id: 't', type: 'table', collection: 'tasks', columns: ['title'] };
const DOC = withBlocks([TABLE]);

describe('AppPropertiesPanel', () => {
  it("lists the block's properties from its spec and changes one", async () => {
    const onChange = vi.fn();
    render(<AppPropertiesPanel block={TABLE} document={DOC} path="blocks[0]" onChange={onChange} />);
    expect(screen.getByRole('heading', { name: t('ui.apps.blocks.table') })).toBeVisible();
    await userEvent.type(screen.getByRole('textbox', { name: t('ui.apps.properties.names.title') }), 'X');
    expect(onChange).toHaveBeenLastCalledWith({ ...TABLE, title: 'X' });
    await userEvent.click(screen.getByRole('checkbox', { name: 'Hours' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...TABLE, columns: ['title', 'hours'] });
  });

  it("shows a property's issue in the catalog's words", () => {
    render(
      <AppPropertiesPanel
        block={TABLE}
        document={DOC}
        path="blocks[0]"
        onChange={vi.fn()}
        issues={[{ path: 'blocks[0].collection', code: 'unknown_collection', message: 'model text' }]}
      />,
    );
    expect(screen.getByText(t('ui.apps.issues.unknown_collection'))).toBeVisible();
    expect(screen.queryByText('model text')).toBeNull();
  });
});
