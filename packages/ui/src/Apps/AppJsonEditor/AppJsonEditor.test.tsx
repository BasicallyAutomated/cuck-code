import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { withBlocks } from '../../../../../tests/unit/ui/apps-fixtures.tsx';
import { AppJsonEditor } from './AppJsonEditor.tsx';

afterEach(cleanup);

const DOC = withBlocks([{ id: 'h', type: 'heading', text: 'Tasks' }]);
const field = () => screen.getByRole('textbox', { name: t('ui.apps.json.label') });

describe('AppJsonEditor', () => {
  it('holds the document as JSON; Apply is off until it is edited', () => {
    render(<AppJsonEditor document={DOC} onApply={vi.fn()} />);
    expect(JSON.parse((field() as HTMLTextAreaElement).value)).toEqual(DOC);
    expect(screen.getByRole('button', { name: t('ui.apps.json.apply') })).toBeDisabled();
  });

  it('refuses text that is not JSON, and an invalid app with its issues', async () => {
    const onApply = vi.fn();
    render(<AppJsonEditor document={DOC} onApply={onApply} />);
    fireEvent.change(field(), { target: { value: '{ nope' } });
    await userEvent.click(screen.getByRole('button', { name: t('ui.apps.json.apply') }));
    expect(screen.getByText(t('ui.apps.json.notJson'))).toBeVisible();
    fireEvent.change(field(), { target: { value: JSON.stringify({ ...DOC, blocks: [{ id: 'x', type: 'nope' }] }) } });
    await userEvent.click(screen.getByRole('button', { name: t('ui.apps.json.apply') }));
    expect(screen.getByText(t('ui.apps.issueList.title.one'))).toBeVisible();
    expect(onApply).not.toHaveBeenCalled();
  });

  it('applies a valid document', async () => {
    const onApply = vi.fn();
    render(<AppJsonEditor document={DOC} onApply={onApply} />);
    const next = withBlocks([{ id: 'h', type: 'heading', text: 'Mine' }]);
    fireEvent.change(field(), { target: { value: JSON.stringify(next) } });
    await userEvent.click(screen.getByRole('button', { name: t('ui.apps.json.apply') }));
    expect(onApply).toHaveBeenCalledWith(next);
  });
});
