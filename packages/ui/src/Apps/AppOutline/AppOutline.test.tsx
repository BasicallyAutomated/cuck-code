import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { withBlocks } from '../../../../../tests/unit/ui/apps-fixtures.tsx';
import { AppOutline } from './AppOutline.tsx';

afterEach(cleanup);

const DOC = withBlocks([
  { id: 'h', type: 'heading', text: 'Tasks' },
  {
    id: 'c',
    type: 'card',
    title: 'Totals',
    children: [{ id: 's', type: 'stat', label: 'Hours', value: { kind: 'expression', expression: '1' } }],
  },
]);

const handlers = () => ({ onSelect: vi.fn(), onMove: vi.fn(), onDuplicate: vi.fn(), onDelete: vi.fn() });

describe('AppOutline', () => {
  it('names each node by kind and detail, containers as parents', () => {
    render(<AppOutline document={DOC} selectedId={null} {...handlers()} />);
    expect(
      screen.getByRole('treeitem', {
        name: t('ui.apps.outline.node', { kind: t('ui.apps.blocks.heading'), detail: 'Tasks' }),
      }),
    ).toBeVisible();
    expect(
      screen.getByRole('treeitem', {
        name: t('ui.apps.outline.node', { kind: t('ui.apps.blocks.stat'), detail: 'Hours' }),
      }),
    ).toBeVisible();
  });

  it('selects a block; its tools act on it and are disabled without a selection', async () => {
    const props = handlers();
    const { rerender } = render(<AppOutline document={DOC} selectedId={null} {...props} />);
    expect(screen.getByRole('button', { name: t('ui.apps.outline.delete') })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(screen.getByRole('treeitem', { name: /Totals/ }));
    expect(props.onSelect).toHaveBeenCalledWith('c');
    rerender(<AppOutline document={DOC} selectedId="c" {...props} />);
    await userEvent.click(screen.getByRole('button', { name: t('ui.apps.outline.moveUp') }));
    expect(props.onMove).toHaveBeenCalledWith('c', -1);
    await userEvent.click(screen.getByRole('button', { name: t('ui.apps.outline.duplicate') }));
    expect(props.onDuplicate).toHaveBeenCalledWith('c');
  });

  it('says how to start when the app has no blocks', () => {
    render(<AppOutline document={withBlocks([])} selectedId={null} {...handlers()} />);
    expect(screen.getByText(t('ui.apps.outline.empty.title'))).toBeVisible();
  });
});
