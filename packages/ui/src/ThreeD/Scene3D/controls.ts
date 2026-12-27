/**
 * A 3D view's controls besides the pointer (light: no 3D code): the keys on its surface, the View toolbar group
 * (Reset view, Zoom in, Zoom out) and the description that says the keys. The door draws the group disabled while
 * the engine loads; the view wires it to the camera (Scene3DHandle).
 *
 * Keys (the surface has focus; no modifier but Shift): ←/→ turn around, ↑/↓ turn over, Shift+arrows move the
 * target (when panning is on), + / = and − / _ zoom, Home and 0 reset the view.
 */
import { t } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';
import type { Scene3DHandle, ToolbarGroupSpec } from '../../types.ts';

/** One key press's step: 15° of turn, 5% of the distance sideways, a quarter closer or farther. */
export const KEY_STEP = { orbit: Math.PI / 12, pan: 0.05, zoom: 1.25 } as const;

/** The View buttons' keys, as `aria-keyshortcuts` names them. */
export const VIEW_SHORTCUTS: Readonly<Record<'resetKey' | 'zoomInKey' | 'zoomOutKey', string>> = {
  resetKey: 'Home',
  zoomInKey: '+',
  zoomOutKey: '-',
};

/** What a key does to the camera; null for keys the view leaves alone. */
export type SceneCommand = (handle: Scene3DHandle) => void;

export interface SceneKey {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
}

export function sceneKeyCommand(event: SceneKey, pan: boolean): SceneCommand | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  const { orbit, zoom } = KEY_STEP;
  const move = event.shiftKey && pan;
  switch (event.key) {
    case 'ArrowLeft':
      return move
        ? (handle) => {
            handle.pan(-KEY_STEP.pan, 0);
          }
        : (handle) => {
            handle.orbit(-orbit, 0);
          };
    case 'ArrowRight':
      return move
        ? (handle) => {
            handle.pan(KEY_STEP.pan, 0);
          }
        : (handle) => {
            handle.orbit(orbit, 0);
          };
    case 'ArrowUp':
      return move
        ? (handle) => {
            handle.pan(0, KEY_STEP.pan);
          }
        : (handle) => {
            handle.orbit(0, -orbit);
          };
    case 'ArrowDown':
      return move
        ? (handle) => {
            handle.pan(0, -KEY_STEP.pan);
          }
        : (handle) => {
            handle.orbit(0, orbit);
          };
    case '+':
    case '=':
      return (handle) => {
        handle.zoom(zoom);
      };
    case '-':
    case '_':
      return (handle) => {
        handle.zoom(1 / zoom);
      };
    case 'Home':
    case '0':
      return (handle) => {
        handle.resetView();
      };
    default:
      return null;
  }
}

/** A toolbar group with every item disabled (a view that is loading, failed or paused). */
export function disabledGroup(group: ToolbarGroupSpec): ToolbarGroupSpec {
  return { ...group, items: group.items.map((item) => ({ ...item, disabled: true })) };
}

/** The View group: Reset view, Zoom in, Zoom out (disabled while there is no camera yet). */
export function sceneViewGroup(handle: Scene3DHandle | null): ToolbarGroupSpec {
  const disabled = handle === null;
  return {
    id: 'view',
    label: t('ui.threeD.scene.view'),
    items: [
      {
        id: 'reset',
        label: t('ui.threeD.scene.resetView'),
        icon: 'resetView',
        shortcut: VIEW_SHORTCUTS.resetKey,
        disabled,
        onClick: () => handle?.resetView(),
      },
      {
        id: 'zoomIn',
        label: t('ui.threeD.scene.zoomIn'),
        icon: 'zoomIn',
        shortcut: VIEW_SHORTCUTS.zoomInKey,
        disabled,
        onClick: () => handle?.zoom(KEY_STEP.zoom),
      },
      {
        id: 'zoomOut',
        label: t('ui.threeD.scene.zoomOut'),
        icon: 'zoomOut',
        shortcut: VIEW_SHORTCUTS.zoomOutKey,
        disabled,
        onClick: () => handle?.zoom(1 / KEY_STEP.zoom),
      },
    ],
  };
}

/** The surface's description: the caller's, then the keys (an application surface must say its keys). */
export function sceneDescription(description: CopyText | undefined, pan: boolean): CopyText {
  const keys = pan ? t('ui.threeD.scene.keys') : t('ui.threeD.scene.keysNoPan');
  return description === undefined ? keys : t('ui.threeD.scene.described', { description, keys });
}
