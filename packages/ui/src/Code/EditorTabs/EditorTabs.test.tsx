import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { EditorTab } from '../../types.ts';
import { EditorTabs } from './EditorTabs.tsx';

afterEach(cleanup);

const label = t('gallery.codingChrome.editorTabs.label');
const copy = (key: 'math' | 'mathPath' | 'format' | 'formatPath' | 'index' | 'srcIndexPath' | 'testIndexPath') =>
  t(`gallery.codingChrome.editorTabs.${key}`);
const panelText = t('gallery.codingChrome.editorTabs.panel', { path: copy('mathPath') });

const TABS: readonly EditorTab[] = [
  { id: 'math', title: copy('math'), description: copy('mathPath'), icon: 'fileCode', git: 'modified' },
  { id: 'format', title: copy('format'), description: copy('formatPath'), icon: 'fileCode', dirty: true },
  { id: 'src-index', title: copy('index'), description: copy('srcIndexPath') },
  { id: 'test-index', title: copy('index'), description: copy('testIndexPath') },
];

/** The tabs as a caller keeps them: closing removes one, the active one moves to its neighbour. */
function Harness({
  onSelect,
  onClose,
  closable = true,
}: {
  readonly onSelect?: (id: string) => void;
  readonly onClose?: (id: string) => void;
  readonly closable?: boolean;
}) {
  const [tabs, setTabs] = useState(TABS);
  const [active, setActive] = useState<string | null>('math');
  return (
    <EditorTabs
      label={label}
      tabs={tabs}
      activeId={active}
      onSelect={(id) => {
        onSelect?.(id);
        setActive(id);
      }}
      {...(closable
        ? {
            onClose: (id: string) => {
              onClose?.(id);
              setTabs((current) => current.filter((tab) => tab.id !== id));
            },
          }
        : {})}
    >
      {panelText}
    </EditorTabs>
  );
}

const tab = (name: RegExp | string) => screen.getByRole('tab', { name });

describe('EditorTabs', () => {
  it('is a named tab list whose active tab labels the panel', () => {
    render(<Harness />);
    expect(screen.getByRole('tablist', { name: label })).toBeInTheDocument();
    const math = tab(new RegExp(copy('math')));
    expect(math).toHaveAttribute('aria-selected', 'true');
    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveTextContent(panelText);
    expect(panel).toHaveAttribute('aria-labelledby', math.id);
    expect(math).toHaveAttribute('aria-controls', panel.id);
  });

  it('says a tab has unsaved changes and its git state, and how to close it', () => {
    render(<Harness />);
    expect(tab(new RegExp(`${copy('format')}.*${t('ui.code.chrome.tabs.unsaved').trim()}`))).toBeInTheDocument();
    expect(tab(new RegExp(t('ui.code.tree.git.modified')))).toBeInTheDocument();
    expect(tab(new RegExp(copy('math')))).toHaveAccessibleDescription(t('ui.code.chrome.tabs.closeHint'));
  });

  it('shows where each file is when two tabs share a name', () => {
    render(<Harness />);
    expect(screen.getByText(copy('srcIndexPath'))).toBeInTheDocument();
    expect(screen.getByText(copy('testIndexPath'))).toBeInTheDocument();
    // A unique name shows no path.
    expect(screen.queryByText(copy('mathPath'))).not.toBeInTheDocument();
  });

  it('has one tab stop; arrows move focus without opening, Enter and Space open', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Harness onSelect={onSelect} />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs.filter((element) => element.tabIndex === 0)).toHaveLength(1);
    await user.tab();
    expect(tab(new RegExp(copy('math')))).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(tab(new RegExp(copy('format')))).toHaveFocus();
    expect(onSelect).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenLastCalledWith('format');
    await user.keyboard('{End}');
    expect(tabs.at(-1)).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(tabs[0]).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(tabs.at(-1)).toHaveFocus();
    await user.keyboard('{Home}');
    expect(tabs[0]).toHaveFocus();
    await user.keyboard('{ArrowRight}{ArrowRight} ');
    expect(onSelect).toHaveBeenLastCalledWith('src-index');
  });

  it('closes the focused tab with Delete and moves focus to the tab taking its place', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    await user.tab();
    await user.keyboard('{ArrowRight}{Delete}');
    expect(onClose).toHaveBeenCalledWith('format');
    expect(screen.getAllByRole('tab')).toHaveLength(3);
    expect(tab(new RegExp(copy('srcIndexPath')))).toHaveFocus();
    // The last tab: focus goes back to the one before it.
    await user.keyboard('{End}{Delete}');
    expect(onClose).toHaveBeenLastCalledWith('test-index');
    expect(tab(new RegExp(copy('index')))).toHaveFocus();
  });

  it('closes with the close mark or a middle click, and opens with a click elsewhere on the tab', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSelect = vi.fn();
    const { container } = render(<Harness onClose={onClose} onSelect={onSelect} />);
    const format = tab(new RegExp(copy('format')));
    await user.click(format);
    expect(onSelect).toHaveBeenLastCalledWith('format');
    const closeMark = format.querySelector('[data-close]');
    expect(closeMark).toHaveAttribute('aria-hidden', 'true');
    if (closeMark === null) throw new Error('close mark missing');
    await user.click(closeMark);
    expect(onClose).toHaveBeenLastCalledWith('format');
    act(() => {
      fireEvent(tab(new RegExp(copy('math'))), new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    });
    expect(onClose).toHaveBeenLastCalledWith('math');
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(2);
  });

  it('cannot close tabs without onClose: no hint, no close mark, Delete does nothing', async () => {
    const user = userEvent.setup();
    render(<Harness closable={false} />);
    const math = tab(new RegExp(copy('math')));
    // Only the path (its tooltip) describes it: no close hint.
    expect(math).toHaveAccessibleDescription(copy('mathPath'));
    expect(math.querySelector('[data-close]')).toBeNull();
    await user.tab();
    await user.keyboard('{Delete}');
    expect(screen.getAllByRole('tab')).toHaveLength(4);
  });

  it('shows no "Open editors" menu while the tabs fit', () => {
    render(<Harness />);
    expect(screen.queryByRole('button', { name: t('ui.code.chrome.tabs.openEditors') })).not.toBeInTheDocument();
  });
});
