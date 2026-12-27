import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { DEFAULT_DISPLAY, displayGroup } from './display.ts';
import { ModelViewer } from './ModelViewer.tsx';

afterEach(cleanup);

describe('ModelViewer (the door)', () => {
  it('without WebGL (jsdom) shows the fallback and never downloads the model', async () => {
    const load = vi.fn(() => Promise.resolve(new Blob()));
    render(<ModelViewer label={t('gallery.threeD.modelViewer.label')} source={{ key: 'a', load }} />);
    expect(await screen.findByText(t('ui.threeD.fallback.unavailable.title'))).toBeInTheDocument();
    expect(load).not.toHaveBeenCalled();
  });
});

describe('displayGroup', () => {
  it('toggles one display setting at a time, as pressed toolbar buttons', () => {
    const onChange = vi.fn();
    const group = displayGroup(DEFAULT_DISPLAY, onChange);
    expect(group.items.map((item) => [item.id, item.pressed])).toEqual([
      ['wireframe', false],
      ['environment', true],
      ['grid', true],
    ]);
    group.items[0]?.onClick();
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_DISPLAY, wireframe: true });
  });

  it('is disabled while the model loads', () => {
    expect(displayGroup(DEFAULT_DISPLAY, null).items.every((item) => item.disabled === true)).toBe(true);
  });
});
