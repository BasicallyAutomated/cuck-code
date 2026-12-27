import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { WorkspaceLayout } from './WorkspaceLayout.tsx';

afterEach(cleanup);

const label = t('gallery.codingWorkspace.workspaceLayout.label');

describe('WorkspaceLayout', () => {
  it('is a region named by its label holding every slot, with a separator per open split', () => {
    render(
      <WorkspaceLayout
        label={label}
        sidebar={<p>side</p>}
        editor={<p>editor</p>}
        panel={<p>panel</p>}
        assistant={<p>assistant</p>}
        statusBar={<p>status</p>}
      />,
    );
    const region = screen.getByRole('region', { name: label });
    for (const text of ['side', 'editor', 'panel', 'assistant', 'status']) {
      expect(region).toContainElement(screen.getByText(text));
    }
    expect(screen.getAllByRole('separator').map((separator) => separator.getAttribute('aria-label'))).toEqual([
      t('ui.codeWorkspace.layout.sidebar'),
      t('ui.codeWorkspace.layout.panel'),
      t('ui.codeWorkspace.layout.assistant'),
    ]);
  });

  it('closed slots have no pane and no separator', () => {
    render(<WorkspaceLayout label={label} editor={<p>editor</p>} />);
    expect(screen.getByText('editor')).toBeInTheDocument();
    expect(screen.queryAllByRole('separator')).toHaveLength(0);
  });

  it('reports all three sizes when one split moves, starting from the defaults it was given', () => {
    const onSizesChange = vi.fn();
    render(
      <WorkspaceLayout
        label={label}
        sidebar={<p>side</p>}
        editor={<p>editor</p>}
        panel={<p>panel</p>}
        defaultSizes={{ sidebar: 30 }}
        onSizesChange={onSizesChange}
      />,
    );
    const panelSplit = screen.getByRole('separator', { name: t('ui.codeWorkspace.layout.panel') });
    fireEvent.keyDown(panelSplit, { key: 'ArrowUp' });
    const [sizes] = onSizesChange.mock.lastCall as [{ sidebar: number; center: number; editor: number }];
    // The defaults it was not given (A2.40: the agent column gets the room, the editor most of its column).
    expect(sizes).toMatchObject({ sidebar: 30, center: 58 });
    expect(sizes.editor).not.toBe(74);
  });
});
