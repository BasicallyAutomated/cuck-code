import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { CallTile } from './CallTile.tsx';

afterEach(cleanup);

const SAM = t('gallery.calls.callTile.sam');

describe('CallTile', () => {
  it('is a group named with everything it shows; no video shows the avatar', () => {
    const { container } = render(<CallTile name={SAM} speaking muted />);
    const tile = screen.getByRole('group');
    expect(tile.getAttribute('aria-label')).toContain(SAM);
    expect(tile.getAttribute('aria-label')).toContain(t('ui.call.speaking'));
    expect(tile.getAttribute('aria-label')).toContain(t('ui.call.muted'));
    expect(tile.getAttribute('aria-label')).toContain(t('ui.call.cameraOff'));
    expect(container.querySelector('[data-ui="avatar"]')).not.toBeNull();
    expect(container.querySelector('video')).toBeNull();
  });

  it('draws the stream when there is one: the own camera mirrored, a screen named as one', () => {
    const stream = {} as MediaStream;
    const { container, rerender } = render(<CallTile name={SAM} stream={stream} self />);
    expect(container.querySelector('video')).not.toBeNull();
    expect(screen.getByRole('group').getAttribute('aria-label')).toContain(t('ui.call.you', { name: SAM }));
    rerender(<CallTile name={SAM} stream={stream} kind="screen" />);
    expect(screen.getByRole('group').getAttribute('aria-label')).toContain(t('ui.call.screenOf', { name: SAM }));
  });

  it('says a status', () => {
    render(<CallTile name={SAM} status={t('gallery.calls.callTile.ringing')} />);
    expect(screen.getByRole('group').getAttribute('aria-label')).toContain(t('gallery.calls.callTile.ringing'));
  });
});
