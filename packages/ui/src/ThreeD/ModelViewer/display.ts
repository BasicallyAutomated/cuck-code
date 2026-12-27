/** ModelViewer's Display toolbar group (light: the door draws it disabled while the 3D chunk loads). */
import { t } from '../../adapters/strings.ts';
import type { ModelDisplay, ToolbarGroupSpec } from '../../types.ts';

/** The toggles' default: environment light and the floor grid on, wireframe off. */
export const DEFAULT_DISPLAY: ModelDisplay = { wireframe: false, environment: true, grid: true };

/** The Display group: wireframe, environment light, floor grid (disabled while the model loads: `onChange` null). */
export function displayGroup(display: ModelDisplay, onChange: ((next: ModelDisplay) => void) | null): ToolbarGroupSpec {
  const toggle = (key: keyof ModelDisplay) => () => onChange?.({ ...display, [key]: !display[key] });
  const disabled = onChange === null;
  return {
    id: 'display',
    label: t('ui.threeD.model.display'),
    items: [
      {
        id: 'wireframe',
        label: t('ui.threeD.model.wireframe'),
        icon: 'wireframe',
        pressed: display.wireframe,
        disabled,
        onClick: toggle('wireframe'),
      },
      {
        id: 'environment',
        label: t('ui.threeD.model.environment'),
        icon: 'lighting',
        pressed: display.environment,
        disabled,
        onClick: toggle('environment'),
      },
      {
        id: 'grid',
        label: t('ui.threeD.model.grid'),
        icon: 'gridFloor',
        pressed: display.grid,
        disabled,
        onClick: toggle('grid'),
      },
    ],
  };
}
