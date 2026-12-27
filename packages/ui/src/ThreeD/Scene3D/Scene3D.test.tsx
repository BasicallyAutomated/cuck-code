import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { Scene3DHandle } from '../../types.ts';
import { KEY_STEP, sceneDescription, sceneKeyCommand, sceneViewGroup, type SceneKey } from './controls.ts';
import { Scene3D } from './Scene3D.tsx';

afterEach(cleanup);

const key = (name: string, modifiers: Partial<SceneKey> = {}): SceneKey => ({
  key: name,
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  ...modifiers,
});

function spyHandle() {
  return { resetView: vi.fn(), zoom: vi.fn(), orbit: vi.fn(), pan: vi.fn() } satisfies Scene3DHandle;
}

describe('Scene3D (the door)', () => {
  it('without WebGL (jsdom) shows the fallback in the frame, without loading the engine', async () => {
    const { container } = render(<Scene3D label={t('gallery.threeD.scene3D.label')} size="sm" />);
    expect(await screen.findByText(t('ui.threeD.fallback.unavailable.title'))).toBeInTheDocument();
    expect(container.querySelector('[data-ui="scene-3d"]')).toHaveAttribute('data-size', 'sm');
    expect(container.querySelector('canvas')).toBeNull();
  });
});

describe('the keys', () => {
  it('turn with the arrows, move with Shift+arrows, zoom with + and −, reset with Home', () => {
    const handle = spyHandle();
    sceneKeyCommand(key('ArrowLeft'), true)?.(handle);
    sceneKeyCommand(key('ArrowDown'), true)?.(handle);
    expect(handle.orbit.mock.calls).toEqual([
      [-KEY_STEP.orbit, 0],
      [0, KEY_STEP.orbit],
    ]);
    sceneKeyCommand(key('ArrowRight', { shiftKey: true }), true)?.(handle);
    expect(handle.pan).toHaveBeenCalledWith(KEY_STEP.pan, 0);
    sceneKeyCommand(key('+'), true)?.(handle);
    sceneKeyCommand(key('-'), true)?.(handle);
    expect(handle.zoom.mock.calls).toEqual([[KEY_STEP.zoom], [1 / KEY_STEP.zoom]]);
    sceneKeyCommand(key('Home'), true)?.(handle);
    expect(handle.resetView).toHaveBeenCalledOnce();
  });

  it('turn instead of moving when panning is off, and leave other keys and shortcuts alone', () => {
    const handle = spyHandle();
    sceneKeyCommand(key('ArrowUp', { shiftKey: true }), false)?.(handle);
    expect(handle.pan).not.toHaveBeenCalled();
    expect(handle.orbit).toHaveBeenCalledWith(0, -KEY_STEP.orbit);
    expect(sceneKeyCommand(key('Tab'), true)).toBeNull();
    expect(sceneKeyCommand(key('ArrowLeft', { ctrlKey: true }), true)).toBeNull();
    expect(sceneKeyCommand(key('+', { metaKey: true }), true)).toBeNull();
  });

  it('are said in the description, after the caller’s', () => {
    expect(sceneDescription(undefined, true)).toBe(t('ui.threeD.scene.keys'));
    expect(sceneDescription(undefined, false)).toBe(t('ui.threeD.scene.keysNoPan'));
    expect(sceneDescription(t('gallery.threeD.scene3D.description'), true)).toBe(
      t('ui.threeD.scene.described', {
        description: t('gallery.threeD.scene3D.description'),
        keys: t('ui.threeD.scene.keys'),
      }),
    );
  });
});

describe('the View group', () => {
  it('is disabled until there is a camera, then drives it', () => {
    expect(sceneViewGroup(null).items.every((item) => item.disabled === true)).toBe(true);
    const handle = spyHandle();
    const items = sceneViewGroup(handle).items;
    expect(items.map((item) => item.label)).toEqual([
      t('ui.threeD.scene.resetView'),
      t('ui.threeD.scene.zoomIn'),
      t('ui.threeD.scene.zoomOut'),
    ]);
    for (const item of items) item.onClick();
    expect(handle.resetView).toHaveBeenCalledOnce();
    expect(handle.zoom.mock.calls).toEqual([[KEY_STEP.zoom], [1 / KEY_STEP.zoom]]);
  });
});
