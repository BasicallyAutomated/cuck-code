import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { StatusBar } from './StatusBar.tsx';
import { StatusBarEntry } from './StatusBarEntry.tsx';

afterEach(cleanup);

const label = t('gallery.codingChrome.statusBar.label');
const branch = t('gallery.codingChrome.statusBar.branch');
const language = t('gallery.codingChrome.statusBar.language');

describe('StatusBar', () => {
  it('is a named group; items with a handler are buttons, the rest text', async () => {
    const user = userEvent.setup();
    const onBranch = vi.fn();
    const onProblems = vi.fn();
    render(
      <StatusBar
        label={label}
        branch={branch}
        onBranch={onBranch}
        problems={{ errors: 2, warnings: 1 }}
        onProblems={onProblems}
        cursor={{ line: 12, column: 4, selected: 0 }}
        language={language}
      />,
    );
    const bar = screen.getByRole('group', { name: label });
    const buttons = within(bar).getAllByRole('button');
    expect(buttons).toHaveLength(2);
    const branchButton = within(bar).getByRole('button', { name: new RegExp(branch) });
    expect(branchButton).toHaveAccessibleDescription(t('ui.code.chrome.status.branch', { branch }));
    await user.click(branchButton);
    expect(onBranch).toHaveBeenCalledOnce();

    const problems = t('ui.code.chrome.status.problems', {
      errors: t('ui.code.chrome.status.errors.other', { count: '2' }),
      warnings: t('ui.code.chrome.status.warnings.one', { count: '1' }),
    });
    const problemsButton = buttons.find((button) => button !== branchButton);
    expect(problemsButton).toHaveAccessibleDescription(problems);
    if (problemsButton === undefined) throw new Error('problems button missing');
    await user.click(problemsButton);
    expect(onProblems).toHaveBeenCalledOnce();
  });

  it('reads the terse cursor position in words, with the selection', () => {
    const { rerender } = render(<StatusBar label={label} cursor={{ line: 12, column: 4, selected: 0 }} />);
    expect(
      screen.getByText(t('ui.code.chrome.status.cursorDescription', { line: '12', column: '4' })),
    ).toBeInTheDocument();
    // The terse text is for the eye only.
    expect(
      screen.getByText(t('ui.code.chrome.status.cursor', { line: '12', column: '4' })).closest('[aria-hidden]'),
    ).not.toBeNull();
    rerender(<StatusBar label={label} cursor={{ line: 128, column: 17, selected: 42 }} />);
    expect(
      screen.getByText(
        t('ui.code.chrome.status.cursorDescriptionSelected.other', { line: '128', column: '17', selected: '42' }),
      ),
    ).toBeInTheDocument();
  });

  it('shows the language, the permission mode badge, and a detached head', () => {
    render(<StatusBar label={label} branch={null} language={language} mode="bypass" />);
    expect(screen.getByText(t('ui.code.chrome.status.noBranch'))).toBeInTheDocument();
    expect(screen.getByText(t('ui.code.chrome.status.language', { language }))).toBeInTheDocument();
    expect(
      screen.getByText(t('ui.code.chrome.status.mode', { mode: t('ui.code.chrome.mode.bypass') })),
    ).toBeInTheDocument();
  });

  it('names the mode as the host says when it gives a label (a Claude Code session)', () => {
    const named = t('ui.code.chrome.mode.bypass');
    render(<StatusBar label={label} branch={null} mode="plan" modeLabel={named} />);
    expect(screen.getByText(t('ui.code.chrome.status.mode', { mode: named }))).toBeInTheDocument();
    expect(screen.queryByText(t('ui.code.chrome.status.mode', { mode: t('ui.code.chrome.mode.plan') }))).toBeNull();
  });

  it('draws nothing for props it was not given, then the caller’s items on their side', () => {
    const onSelect = vi.fn();
    const { container } = render(
      <StatusBar
        label={label}
        items={[
          {
            id: 'indent',
            label: t('gallery.codingChrome.statusBar.indent'),
            description: t('gallery.codingChrome.statusBar.indentDescription'),
            align: 'end',
            onSelect,
          },
          { id: 'encoding', label: t('gallery.codingChrome.statusBar.encoding') },
        ]}
      />,
    );
    const [start, end] = [...(container.querySelector('[data-ui="status-bar"]')?.children ?? [])];
    expect(start).toHaveTextContent(t('gallery.codingChrome.statusBar.encoding'));
    expect(within(end as HTMLElement).getByRole('button')).toHaveAccessibleName(
      new RegExp(t('gallery.codingChrome.statusBar.indent')),
    );
    expect(container.querySelectorAll('[data-ui="status-bar-entry"]')).toHaveLength(2);
  });
});

describe('StatusBarEntry', () => {
  it('reads a text item’s description instead of its terse text', () => {
    render(
      <StatusBarEntry
        item={{
          id: 'indent',
          label: t('gallery.codingChrome.statusBar.indent'),
          description: t('gallery.codingChrome.statusBar.indentDescription'),
        }}
      />,
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText(t('gallery.codingChrome.statusBar.indentDescription'))).toBeInTheDocument();
    expect(screen.getByText(t('gallery.codingChrome.statusBar.indent')).closest('[aria-hidden]')).not.toBeNull();
  });

  it('is a button named by its visible text, described by the fuller words, with its own content', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <StatusBarEntry
        item={{
          id: 'mode',
          label: t('ui.code.chrome.mode.ask'),
          description: t('ui.code.chrome.status.mode', { mode: t('ui.code.chrome.mode.ask') }),
          onSelect,
        }}
      >
        {t('ui.code.chrome.mode.ask')}
      </StatusBarEntry>,
    );
    const button = screen.getByRole('button', { name: t('ui.code.chrome.mode.ask') });
    expect(button).toHaveAccessibleDescription(t('ui.code.chrome.status.mode', { mode: t('ui.code.chrome.mode.ask') }));
    await user.click(button);
    expect(onSelect).toHaveBeenCalledOnce();
  });
});
