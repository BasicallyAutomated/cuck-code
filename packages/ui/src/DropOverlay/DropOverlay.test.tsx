import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { DropOverlay } from './DropOverlay.tsx';

afterEach(cleanup);

/** A drag event carrying files (jsdom has no DataTransfer: a stand-in with the fields the component reads). */
function drag(
  target: Element,
  type: 'dragEnter' | 'dragLeave' | 'drop',
  files: readonly File[] = [],
  relatedTarget: Element | null = null,
) {
  const dataTransfer = { types: ['Files'], files, dropEffect: 'none' };
  const event = createEvent[type](target, { dataTransfer, relatedTarget });
  fireEvent(target, event);
  return event;
}

function renderArea(onFiles = vi.fn(), disabled = false) {
  render(
    <DropOverlay label={t('gallery.filesPeople.dropOverlay.label')} onFiles={onFiles} disabled={disabled}>
      <p>{t('gallery.filesPeople.dropOverlay.content')}</p>
    </DropOverlay>,
  );
  return { area: screen.getByText(t('gallery.filesPeople.dropOverlay.content')), onFiles };
}

describe('DropOverlay', () => {
  it('shows its message (hidden from assistive technology) only while files are dragged over the area', () => {
    const { area } = renderArea();
    expect(screen.queryByText(t('gallery.filesPeople.dropOverlay.label'))).toBeNull();
    const enter = drag(area, 'dragEnter');
    expect(enter.defaultPrevented).toBe(true);
    const message = screen.getByText(t('gallery.filesPeople.dropOverlay.label'));
    expect(message.closest('[aria-hidden="true"]')).not.toBeNull();
    // Out of the area (jsdom drops relatedTarget, which reads as leaving it).
    drag(area, 'dragLeave', [], document.body);
    expect(screen.queryByText(t('gallery.filesPeople.dropOverlay.label'))).toBeNull();
  });

  it('hands dropped files to onFiles and hides the overlay', () => {
    const { area, onFiles } = renderArea();
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    drag(area, 'dragEnter');
    drag(area, 'drop', [file]);
    expect(onFiles).toHaveBeenCalledWith([file]);
    expect(screen.queryByText(t('gallery.filesPeople.dropOverlay.label'))).toBeNull();
  });

  it('accepts nothing while disabled', () => {
    const { area, onFiles } = renderArea(vi.fn(), true);
    const enter = drag(area, 'dragEnter');
    expect(enter.defaultPrevented).toBe(false);
    drag(area, 'drop', [new File(['x'], 'x.txt')]);
    expect(onFiles).not.toHaveBeenCalled();
    expect(screen.queryByText(t('gallery.filesPeople.dropOverlay.label'))).toBeNull();
  });
});
