import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { DocumentCard } from './DocumentCard.tsx';

afterEach(cleanup);

describe('DocumentCard', () => {
  it('is a group named by what the reply did and the title, with the summary under it', () => {
    render(<DocumentCard title="Launch plan" action="created" summary="Five sections." onOpen={vi.fn()} />);
    const card = screen.getByRole('group', { name: t('ui.documentCard.label.created', { title: 'Launch plan' }) });
    expect(card).toHaveTextContent('Launch plan');
    expect(card).toHaveTextContent(t('ui.documentCard.action.created'));
    expect(card).toHaveTextContent('Five sections.');
  });

  it('says Edited for an edit and Untitled for an empty title', () => {
    render(<DocumentCard title="  " action="edited" onOpen={vi.fn()} />);
    const untitled = t('ui.documentCard.untitled');
    expect(screen.getByRole('group', { name: t('ui.documentCard.label.edited', { title: untitled }) })).toBeVisible();
    expect(screen.getByText(t('ui.documentCard.action.edited'))).toBeVisible();
  });

  it('opens with the Open button (described by the title) and hands out its ref', async () => {
    const onOpen = vi.fn();
    const ref = createRef<HTMLButtonElement>();
    render(<DocumentCard title="Launch plan" action="created" onOpen={onOpen} openRef={ref} />);
    const open = screen.getByRole('button', { name: t('ui.documentCard.open') });
    expect(open).toHaveAccessibleDescription('Launch plan');
    expect(ref.current).toBe(open);
    await userEvent.click(open);
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('shows the second link only when given', () => {
    const { rerender } = render(<DocumentCard title="Launch plan" action="created" onOpen={vi.fn()} />);
    expect(screen.queryByRole('link')).toBeNull();
    rerender(
      <MemoryRouter>
        <DocumentCard
          title="Launch plan"
          action="created"
          onOpen={vi.fn()}
          link={{ to: '/documents/doc-1', label: t('gallery.chatCanvas.documentCard.link') }}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: t('gallery.chatCanvas.documentCard.link') })).toHaveAttribute(
      'href',
      '/documents/doc-1',
    );
  });
});
