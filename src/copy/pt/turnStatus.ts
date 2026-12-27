/** Portuguese: the `turnStatus` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const turnStatus = {
  toolRunning: 'Executando {tool}: {target} · {elapsed}',
} as const satisfies Translation<Catalog['turnStatus']>;
