import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MediaStreamView } from './MediaStreamView.tsx';

afterEach(cleanup);

describe('MediaStreamView', () => {
  it('attaches the stream, muted unless audible, out of the accessibility tree', () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const stream = {} as MediaStream;
    const { container, rerender } = render(<MediaStreamView stream={stream} />);
    const video = container.querySelector('video');
    expect(video?.srcObject).toBe(stream);
    expect(video?.muted).toBe(true);
    expect(video).toHaveAttribute('aria-hidden', 'true');
    expect(play).toHaveBeenCalled();
    rerender(<MediaStreamView stream={null} audible />);
    expect(video?.srcObject).toBeNull();
    expect(video?.muted).toBe(false);
    play.mockRestore();
  });
});
