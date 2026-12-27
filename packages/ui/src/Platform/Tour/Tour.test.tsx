import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { TourStep } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { TourAnchor } from '../TourAnchor/TourAnchor.tsx';
import { Tour } from './Tour.tsx';

afterEach(cleanup);
// jsdom has no layout: Tour scrolls each anchor into view.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

const STEPS: readonly TourStep[] = [
  {
    id: 'one',
    anchor: 'gallery.start',
    title: t('gallery.platform.tour.first.title'),
    body: t('gallery.platform.tour.first.body'),
  },
  // Its anchor is not on the page: left out.
  { id: 'gone', anchor: 'gallery.missing', title: t('ui.tour.next'), body: t('ui.tour.next') },
  {
    id: 'two',
    anchor: 'gallery.other',
    title: t('gallery.platform.tour.second.title'),
    body: t('gallery.platform.tour.second.body'),
  },
];

function Harness({ onClose }: { readonly onClose: (reason: 'completed' | 'skipped') => void }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <TourAnchor id="gallery.start">
        <Button>{t('gallery.platform.tour.start')}</Button>
      </TourAnchor>
      <TourAnchor id="gallery.other">
        <Button>{t('gallery.platform.tour.other')}</Button>
      </TourAnchor>
      <Tour
        label={t('gallery.platform.tour.label')}
        steps={STEPS}
        open={open}
        onClose={(reason) => {
          setOpen(false);
          onClose(reason);
        }}
      />
    </>
  );
}

describe('Tour', () => {
  it('steps through the anchors on the page with focus on Next, and completes with Done', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const first = await screen.findByRole('dialog', { name: t('gallery.platform.tour.first.title') });
    expect(first).toHaveTextContent(t('ui.tour.step', { index: '1', count: '2' }));
    expect(screen.getByRole('button', { name: t('ui.tour.next') })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('dialog', { name: t('gallery.platform.tour.second.title') })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('ui.tour.back') }));
    expect(await screen.findByRole('dialog', { name: t('gallery.platform.tour.first.title') })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('ui.tour.next') }));
    await user.click(await screen.findByRole('button', { name: t('ui.tour.done') }));
    expect(onClose).toHaveBeenCalledWith('completed');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Escape skips it', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    await screen.findByRole('dialog', { name: t('gallery.platform.tour.first.title') });
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledWith('skipped');
  });
});
