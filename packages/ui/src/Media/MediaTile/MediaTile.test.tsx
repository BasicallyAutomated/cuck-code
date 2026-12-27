import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { MediaTile } from './MediaTile.tsx';

afterEach(cleanup);

const CAPTION = t('gallery.imageStudio.prompt');

describe('MediaTile', () => {
  it('opens from a control named by its caption and described by the detail; actions stay apart', async () => {
    const onOpen = vi.fn();
    render(
      <MediaTile
        src="blob:picture"
        caption={CAPTION}
        detail={t('gallery.imageEditing.mediaTile.detail')}
        onOpen={onOpen}
        actions={<span>{t('gallery.imageEditing.mediaTile.more')}</span>}
      />,
    );
    const open = screen.getByRole('button', { name: t('ui.image.openMedia', { caption: CAPTION }) });
    expect(open).toHaveAccessibleDescription(t('gallery.imageEditing.mediaTile.detail'));
    await userEvent.click(open);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(screen.getByText(t('gallery.imageEditing.mediaTile.more'))).toBeInTheDocument();
  });

  it('a placeholder while loading; a video carries the play mark', () => {
    const { container, rerender } = render(<MediaTile src={null} caption={CAPTION} onOpen={vi.fn()} />);
    expect(container.querySelector('[data-ui="image-placeholder"]')).not.toBeNull();
    rerender(<MediaTile src="blob:poster" caption={CAPTION} kind="video" onOpen={vi.fn()} />);
    expect(container.querySelector('[data-kind="video"]')).not.toBeNull();
  });
});
