import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { AttachmentItem } from '../../types.ts';
import { AttachmentTile } from './AttachmentTile.tsx';

afterEach(cleanup);

function nth<T>(list: readonly T[], index: number): T {
  const value = list[index];
  if (value === undefined) throw new Error(`no item ${String(index)}`);
  return value;
}

const image = (n: number): AttachmentItem => ({
  id: `i${String(n)}`,
  file: { name: `photo-${String(n)}.png`, mimeType: 'image/png', sizeBytes: 1000 },
  previewSrc: `blob:preview-${String(n)}`,
});
const doc: AttachmentItem = { id: 'd', file: { name: 'notes.md', mimeType: 'text/markdown', sizeBytes: 1200 } };

describe('AttachmentTile', () => {
  it('shows up to four images, the last saying how many more, then the files', () => {
    render(<AttachmentTile attachments={[1, 2, 3, 4, 5, 6].map(image).concat(doc)} />);
    const group = screen.getByRole('group', { name: t('ui.attachment.listLabel') });
    const lists = within(group).getAllByRole('list');
    const grid = nth(lists, 0);
    const files = nth(lists, 1);
    expect(within(grid).getAllByRole('listitem')).toHaveLength(4);
    expect(within(grid).getByText(t('ui.attachment.more', { count: '2' }))).toBeInTheDocument();
    // Without onOpen, images are content named by their file.
    expect(within(grid).getByRole('img', { name: 'photo-1.png' })).toBeInTheDocument();
    expect(within(files).getByText('notes.md')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('opens images and files through named buttons', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<AttachmentTile attachments={[1, 2, 3, 4, 5].map(image).concat(doc)} onOpen={onOpen} />);
    await user.click(screen.getByRole('button', { name: t('ui.attachment.open', { name: 'photo-1.png' }) }));
    expect(onOpen).toHaveBeenLastCalledWith('i1');
    await user.click(
      screen.getByRole('button', { name: t('ui.attachment.openMore.one', { name: 'photo-4.png', count: '1' }) }),
    );
    expect(onOpen).toHaveBeenLastCalledWith('i4');
    await user.click(screen.getByRole('button', { name: /notes\.md/ }));
    expect(onOpen).toHaveBeenLastCalledWith('d');
  });
});
