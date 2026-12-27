/** Spanish: the `plugins` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const plugins = {
  data: '{value}',
  notice: '{plugin}',
  failed: '{plugin} no pudo hacerlo. Inténtalo de nuevo o desactiva el plugin en Integraciones.',
  panelTitle: '{panel} · {plugin}',
  settingsBy: 'Del plugin {plugin}',
  paletteGroup: 'Plugins',
} as const satisfies Translation<Catalog['plugins']>;
