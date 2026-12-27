import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { AnnouncerRegion } from '../Announcer/Announcer.tsx';
import { resetAnnouncerForTests } from '../Announcer/store.ts';
import type { DocumentEditorProps } from '../types.ts';
import { DocumentEditor } from './DocumentEditor.tsx';

/** SplitPane measures its container; jsdom has no layout (its keys and drag are covered in a real engine). */
class NoResizeObserver {
  observe = (): void => undefined;
  unobserve = (): void => undefined;
  disconnect = (): void => undefined;
}

beforeEach(() => {
  resetAnnouncerForTests();
  vi.stubGlobal('ResizeObserver', NoResizeObserver);
});
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  document.documentElement.removeAttribute('data-layout');
});

const label = t('gallery.documentEditor.label');

/** A controlled editor, as a host would mount it. */
function Host(props: Partial<DocumentEditorProps> & { readonly initial?: string }) {
  const [value, setValue] = useState(props.initial ?? '');
  return (
    <>
      <AnnouncerRegion />
      <DocumentEditor label={label} value={value} onChange={setValue} {...props} />
    </>
  );
}

const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: label });
const preview = (markdown: string) => <p data-testid="preview">{markdown}</p>;

describe('DocumentEditor', () => {
  it('is a named group: the labelled source, the formatting toolbar and the counts', () => {
    render(<Host initial="Two words" />);
    expect(screen.getByRole('group', { name: label })).toBeInTheDocument();
    expect(field()).toHaveValue('Two words');
    expect(field()).toHaveAttribute('aria-keyshortcuts');
    const toolbar = screen.getByRole('toolbar', { name: t('ui.documentEditor.toolbar') });
    expect(within(toolbar).getAllByRole('button')).toHaveLength(9);
    expect(within(toolbar).getByRole('button', { name: t('ui.documentEditor.format.bold') })).toHaveAttribute(
      'aria-keyshortcuts',
      'Control+B',
    );
    expect(screen.getByText(t('ui.documentEditor.words.other', { count: '2' }))).toBeInTheDocument();
    expect(screen.getByText(t('ui.documentEditor.characters.other', { count: '9' }))).toBeInTheDocument();
  });

  it('formats the selection from the toolbar and keeps focus in the text', async () => {
    const user = userEvent.setup();
    render(<Host initial="make this bold" />);
    field().setSelectionRange(5, 9);
    await user.click(screen.getByRole('button', { name: t('ui.documentEditor.format.bold') }));
    expect(field()).toHaveValue('make **this** bold');
    expect(field()).toHaveFocus();
    expect([field().selectionStart, field().selectionEnd]).toEqual([7, 11]);
  });

  it('formats with keyboard shortcuts and announces what they did', async () => {
    const user = userEvent.setup();
    render(<Host initial="word" />);
    field().focus();
    field().setSelectionRange(0, 4);
    await user.keyboard('{Control>}i{/Control}');
    expect(field()).toHaveValue('_word_');
    const format = t('ui.documentEditor.format.italic');
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.documentEditor.applied', { format }));
    await user.keyboard('{Control>}i{/Control}');
    expect(field()).toHaveValue('word');
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.documentEditor.removed', { format }));
  });

  it('switches between Edit, Split and Preview; compact offers Edit and Preview only', async () => {
    const user = userEvent.setup();
    const onModeChange = vi.fn();
    render(<Host initial="# Hi" renderPreview={preview} onModeChange={onModeChange} />);
    const tabs = screen.getByRole('tablist', { name: t('ui.documentEditor.modes') });
    expect(within(tabs).getAllByRole('tab')).toHaveLength(3);
    await user.click(within(tabs).getByRole('tab', { name: t('ui.documentEditor.mode.preview') }));
    expect(onModeChange).toHaveBeenLastCalledWith('preview');
    expect(screen.getByTestId('preview')).toHaveTextContent('# Hi');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: t('ui.documentEditor.preview') })).toBeInTheDocument();

    await user.click(within(tabs).getByRole('tab', { name: t('ui.documentEditor.mode.split') }));
    expect(field()).toBeInTheDocument();
    expect(screen.getByTestId('preview')).toBeInTheDocument();
    expect(screen.getByRole('separator', { name: t('ui.documentEditor.resize') })).toBeInTheDocument();

    act(() => {
      document.documentElement.setAttribute('data-layout', 'compact');
    });
    await vi.waitFor(() => {
      expect(within(tabs).getAllByRole('tab')).toHaveLength(2);
    });
    // Split has no room on compact: the source shows.
    expect(field()).toBeInTheDocument();
    expect(screen.queryByTestId('preview')).not.toBeInTheDocument();
  });

  it('has no views without a preview renderer', () => {
    render(<Host initial="text" />);
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(field()).toBeInTheDocument();
  });

  it('says how saving stands, with Retry after a failure', () => {
    const onRetrySave = vi.fn();
    const { rerender } = render(<DocumentEditor label={label} value="" onChange={vi.fn()} saveState="saving" />);
    expect(screen.getByText(t('ui.documentEditor.save.saving'))).toBeInTheDocument();
    rerender(<DocumentEditor label={label} value="" onChange={vi.fn()} saveState="saved" />);
    expect(screen.getByText(t('ui.documentEditor.save.saved'))).toBeInTheDocument();
    rerender(<DocumentEditor label={label} value="" onChange={vi.fn()} saveState="offline" />);
    expect(screen.getByText(t('ui.documentEditor.save.offline'))).toBeInTheDocument();
    rerender(<DocumentEditor label={label} value="" onChange={vi.fn()} saveState="error" onRetrySave={onRetrySave} />);
    expect(screen.getByText(t('ui.documentEditor.save.failed'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: t('ui.documentEditor.save.retry') }));
    expect(onRetrySave).toHaveBeenCalledOnce();
  });

  it('read-only: no toolbar, a read-only field, and shortcuts do nothing', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<DocumentEditor label={label} value="fixed" onChange={onChange} readOnly />);
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument();
    expect(field()).toHaveAttribute('readonly');
    field().focus();
    field().setSelectionRange(0, 5);
    await user.keyboard('{Control>}b{/Control}');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('can leave the toolbar out and still format by keyboard', async () => {
    const user = userEvent.setup();
    render(<Host initial="x" toolbar={false} />);
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument();
    field().focus();
    field().setSelectionRange(0, 1);
    await user.keyboard('{Control>}b{/Control}');
    expect(field()).toHaveValue('**x**');
  });
});
