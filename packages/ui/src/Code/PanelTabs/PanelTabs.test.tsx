import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { PanelTabSpec } from '../../types.ts';
import { TextField } from '../../TextField/TextField.tsx';
import { PanelTabs } from './PanelTabs.tsx';

/** A view that says whether its effects are running (data-live): a paused view's effects are cleaned up. */
function Live({ text }: { readonly text: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const node = ref.current;
    node?.setAttribute('data-live', 'true');
    return () => {
      node?.setAttribute('data-live', 'false');
    };
  }, []);
  return (
    <span ref={ref} data-live="false">
      {text}
    </span>
  );
}

/** A view holding what the person typed in its own state (a search query, a commit message). */
function Draft() {
  const [draft, setDraft] = useState('');
  return (
    <>
      <Live text={body(copy('problems'))} />
      <TextField label={copy('problems')} value={draft} onChange={setDraft} />
    </>
  );
}

afterEach(cleanup);

type View = 'terminal' | 'problems' | 'tests';

const copy = (key: 'label' | 'terminal' | 'problems' | 'problemsCount' | 'tests' | 'maximize' | 'close') =>
  t(`gallery.codingChrome.panelTabs.${key}`);
const body = (view: string) => t('gallery.codingChrome.panelTabs.body', { view });

const TABS: readonly PanelTabSpec<View>[] = [
  {
    value: 'terminal',
    label: copy('terminal'),
    icon: 'terminal',
    panel: <Live text={body(copy('terminal'))} />,
    keepMounted: true,
  },
  {
    value: 'problems',
    label: copy('problems'),
    icon: 'warning',
    count: 3,
    countDescription: copy('problemsCount'),
    panel: <Draft />,
  },
  { value: 'tests', label: copy('tests'), icon: 'test', count: 0, panel: body(copy('tests')) },
];

function Harness({ onChange, onClose }: { readonly onChange?: (view: View) => void; readonly onClose?: () => void }) {
  const [view, setView] = useState<View>('terminal');
  return (
    <PanelTabs
      label={copy('label')}
      value={view}
      tabs={TABS}
      onChange={(next) => {
        onChange?.(next);
        setView(next);
      }}
      actions={[
        { id: 'maximize', label: copy('maximize'), icon: 'maximize', iconOnly: true, onSelect: vi.fn() },
        { id: 'close', label: copy('close'), icon: 'close', iconOnly: true, onSelect: onClose ?? vi.fn() },
      ]}
    />
  );
}

describe('PanelTabs', () => {
  it('names its tabs with their counts, and shows the active view', () => {
    render(<Harness />);
    expect(screen.getByRole('tablist', { name: copy('label') })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: new RegExp(copy('problemsCount')) })).toBeInTheDocument();
    // A zero count draws nothing.
    expect(screen.getByRole('tab', { name: copy('tests') })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: copy('terminal') })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent(body(copy('terminal')));
  });

  it('moves and activates with the arrow keys; a kept view stays live, the rest pause and keep their state', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.tab();
    expect(screen.getByRole('tab', { name: copy('terminal') })).toHaveFocus();
    // Tests has never been shown: it is not mounted at all.
    expect(screen.queryByText(body(copy('tests')))).not.toBeInTheDocument();
    await user.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('problems');
    expect(screen.getByRole('tabpanel')).toHaveTextContent(body(copy('problems')));
    // The terminal stays in the DOM, hidden, with its effects running: its output keeps arriving.
    expect(screen.getByText(body(copy('terminal')))).toHaveAttribute('data-live', 'true');
    await user.type(screen.getByRole('textbox', { name: copy('problems') }), 'walker');
    // Away from Problems: its effects stop (it neither polls nor follows a store), its state stays.
    await user.click(screen.getByRole('tab', { name: copy('tests') }));
    expect(screen.getByText(body(copy('problems')))).toHaveAttribute('data-live', 'false');
    await user.click(screen.getByRole('tab', { name: new RegExp(copy('problemsCount')) }));
    expect(screen.getByRole('textbox', { name: copy('problems') })).toHaveValue('walker');
    expect(screen.getByText(body(copy('problems')))).toHaveAttribute('data-live', 'true');
    await user.click(screen.getByRole('tab', { name: copy('terminal') }));
    expect(screen.getByText(body(copy('terminal')))).toHaveAttribute('data-live', 'true');
  });

  it('puts the panel actions in a named group of buttons', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const group = screen.getByRole('group', { name: t('ui.code.chrome.panel.actions') });
    expect(group).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: copy('close') }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: copy('maximize') })).toBeInTheDocument();
  });

  it('collapsed: one menu names the active view and lists every tab; the views stay mounted as regions', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <PanelTabs
        label={copy('label')}
        value="terminal"
        tabs={TABS}
        onChange={onChange}
        collapsed={{ label: copy('terminal') }}
      />,
    );
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: copy('terminal') })).toBeVisible();
    await user.click(screen.getByRole('button', { name: copy('terminal') }));
    await user.click(await screen.findByRole('menuitem', { name: copy('problems') }));
    expect(onChange).toHaveBeenCalledWith('problems');
  });
});
