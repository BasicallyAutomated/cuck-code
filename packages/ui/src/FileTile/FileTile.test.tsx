import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Button } from '../Button/Button.tsx';
import { FileTile } from './FileTile.tsx';

afterEach(cleanup);

const PDF = 'application/pdf';

describe('FileTile', () => {
  it('is one control named by the file, described by its kind, size and detail', async () => {
    const onOpen = vi.fn();
    const name = t('gallery.filesPeople.fileTile.pdfName');
    const detail = t('gallery.filesPeople.fileTile.updated');
    render(<FileTile kind="file" name={name} mimeType={PDF} sizeBytes={3_400_000} detail={detail} onOpen={onOpen} />);
    const open = screen.getByRole('button', { name });
    expect(open).toHaveAccessibleDescription(
      [t('ui.attachment.kinds.pdf'), '3.4 MB', detail].join(t('ui.attachment.separator')),
    );
    await userEvent.click(open);
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('says a folder is a folder, never shows a size for it, and keeps its actions as their own controls', () => {
    const name = t('gallery.filesPeople.fileTile.folderName');
    const items = t('gallery.filesPeople.fileTile.items');
    render(
      <FileTile
        kind="folder"
        layout="row"
        name={name}
        sizeBytes={10}
        detail={items}
        onOpen={() => undefined}
        actions={<Button variant="ghost">{t('gallery.filesPeople.fileTile.rename')}</Button>}
      />,
    );
    expect(screen.getByRole('button', { name })).toHaveAccessibleDescription(
      [t('ui.fileTile.folder'), items].join(t('ui.attachment.separator')),
    );
    expect(screen.getByRole('button', { name: t('gallery.filesPeople.fileTile.rename') })).toBeInTheDocument();
  });

  it('shows an image preview only for images, decorative (the name is beside it)', () => {
    const { container } = render(
      <FileTile kind="file" name="a.jpg" mimeType="image/jpeg" previewSrc="blob:x" onOpen={() => undefined} />,
    );
    expect(container.querySelector('img')).toHaveAttribute('alt', '');
    cleanup();
    const pdf = render(
      <FileTile kind="file" name="a.pdf" mimeType={PDF} previewSrc="blob:x" onOpen={() => undefined} />,
    );
    expect(pdf.container.querySelector('img')).toBeNull();
  });
});
