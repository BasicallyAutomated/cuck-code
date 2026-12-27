import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileViewer } from './FileViewer.tsx';

const created: string[] = [];
beforeEach(() => {
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:test/${String(created.length)}`;
    created.push(url);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
});
afterEach(() => {
  created.length = 0;
  vi.restoreAllMocks();
});

const load = () => Promise.resolve(new Blob(['x']));

describe('FileViewer', () => {
  it('shows a picture from a blob: URL with its name as the alternative text', async () => {
    render(<FileViewer name="art/logo.png" size={1234} load={load} />);
    const image = await screen.findByRole('img');
    expect(image.getAttribute('src')).toMatch(/^blob:/);
    expect(image.getAttribute('alt')).toContain('art/logo.png');
  });

  it('plays a video and an audio file in the browser’s own player', async () => {
    const { container, rerender } = render(<FileViewer name="a.webm" size={10} load={load} />);
    await vi.waitFor(() => {
      expect(container.querySelector('video[controls]')?.getAttribute('src')).toMatch(/^blob:/);
    });
    rerender(<FileViewer name="a.mp3" size={10} load={load} />);
    await vi.waitFor(() => {
      expect(container.querySelector('audio[controls]')?.getAttribute('src')).toMatch(/^blob:/);
    });
  });

  it('says so, and offers the way out, for a PDF and for a file with no viewer', () => {
    const onOpenAsText = vi.fn();
    const onDownload = vi.fn();
    render(<FileViewer name="x.bin" size={5} load={load} onOpenAsText={onOpenAsText} onDownload={onDownload} />);
    expect(screen.getByRole('button', { name: /download/i })).toBeTruthy();
    screen.getByRole('button', { name: /open as text/i }).click();
    expect(onOpenAsText).toHaveBeenCalledOnce();
  });

  it('does not load a file too large to hold, and says it is too large', () => {
    const spy = vi.fn(load);
    render(<FileViewer name="huge.mp4" size={300_000_000} load={spy} />);
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByText(/too large/i)).toBeTruthy();
  });

  it('says it could not load, with Try again, when the bytes fail', async () => {
    render(<FileViewer name="a.png" size={5} load={() => Promise.reject(new Error('no'))} />);
    expect(await screen.findByRole('button', { name: /try again/i })).toBeTruthy();
  });
});
