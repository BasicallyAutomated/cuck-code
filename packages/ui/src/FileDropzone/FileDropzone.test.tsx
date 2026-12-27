import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { AnnouncerRegion } from '../Announcer/Announcer.tsx';
import { resetAnnouncerForTests } from '../Announcer/store.ts';
import { FileDropzone } from './FileDropzone.tsx';
import { acceptsFile, formatBytes } from './files.ts';

beforeEach(resetAnnouncerForTests);
afterEach(cleanup);

const label = t('gallery.inputs.files.label');
const file = (name: string, type: string, size = 10): File => new File([new Uint8Array(size)], name, { type });

function setup(onFiles = vi.fn()) {
  render(
    <>
      <AnnouncerRegion />
      <FileDropzone label={label} accept={['image/*', '.pdf']} maxSize={1000} onFiles={onFiles} />
    </>,
  );
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error('file input missing');
  return { onFiles, input };
}

describe('acceptsFile / formatBytes', () => {
  it('matches extensions, wildcards and exact types', () => {
    expect(acceptsFile(file('a.PDF', ''), ['.pdf'])).toBe(true);
    expect(acceptsFile(file('a.png', 'image/png'), ['image/*'])).toBe(true);
    expect(acceptsFile(file('a.txt', 'text/plain'), ['image/*', '.pdf'])).toBe(false);
    expect(acceptsFile(file('a.txt', 'text/plain'), undefined)).toBe(true);
  });

  it('writes sizes in decimal units', () => {
    expect(formatBytes(5_000_000)).toBe('5 MB');
    expect(formatBytes(1500)).toBe('1.5 kB');
  });
});

describe('FileDropzone', () => {
  it('is a labelled group whose Choose files button opens the picker', async () => {
    const user = userEvent.setup();
    const { input } = setup();
    expect(screen.getByRole('group', { name: label })).toBeInTheDocument();
    const click = vi.spyOn(input, 'click');
    await user.click(screen.getByRole('button', { name: t('ui.fileDropzone.browse') }));
    expect(click).toHaveBeenCalledOnce();
    expect(input).toHaveAttribute('tabindex', '-1');
    expect(input).toHaveAttribute('accept', 'image/*,.pdf');
  });

  it('emits the accepted files, refuses the rest with a reason, and announces both', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const { input, onFiles } = setup();
    const photo = file('photo.png', 'image/png');
    await user.upload(input, [photo, file('notes.txt', 'text/plain')]);
    expect(onFiles).toHaveBeenCalledWith([photo]);
    const reason = t('ui.fileDropzone.rejectedType', { name: 'notes.txt' });
    expect(screen.getByRole('button', { name: t('ui.fileDropzone.browse') })).toHaveAccessibleDescription(reason);
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.fileDropzone.accepted.one', { count: '1' }));
    expect(screen.getByRole('alert')).toHaveTextContent(reason);
  });

  it('refuses files over the size limit, counting several refusals', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const { input, onFiles } = setup();
    await user.upload(input, [file('big.png', 'image/png', 2000), file('huge.pdf', 'application/pdf', 3000)]);
    expect(onFiles).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: t('ui.fileDropzone.browse') })).toHaveAccessibleDescription(
      t('ui.fileDropzone.rejected.other', { count: '2' }),
    );
  });

  it('takes dropped files and lights up while files are dragged over it', () => {
    const { onFiles } = setup();
    const zone = screen.getByRole('group', { name: label });
    const photo = file('photo.png', 'image/png');
    const dataTransfer = { types: ['Files'], files: [photo], dropEffect: 'none' };
    const over = createEvent.dragOver(zone);
    Object.defineProperty(over, 'dataTransfer', { value: dataTransfer });
    fireEvent(zone, over);
    expect(over.defaultPrevented).toBe(true);
    expect(zone).toHaveAttribute('data-dragging');
    const drop = createEvent.drop(zone);
    Object.defineProperty(drop, 'dataTransfer', { value: dataTransfer });
    fireEvent(zone, drop);
    expect(zone).not.toHaveAttribute('data-dragging');
    expect(onFiles).toHaveBeenCalledWith([photo]);
  });
});
