/**
 * The CLI's translated copy (A2.26: es and pt for the `/init` strings; and for `transfer`, `tree` and `tree inputs`). The English catalog (../../../../src/copy/en/cli.ts)
 * is the source and the fallback: a key a locale does not carry reads in English. A locale file is typed against the
 * English section it translates, so a missing or extra key is a compile error, and `locales.test.ts` also checks that
 * every placeholder survives translation.
 */
import type { cli } from '../../../../src/copy/en/cli.ts';
import { initEs } from './es.ts';
import { initPt } from './pt.ts';
import { transferEs } from './transfer-es.ts';
import { transferPt } from './transfer-pt.ts';
import { treeEs } from './tree-es.ts';
import { treeInputsEs } from './tree-inputs-es.ts';
import { treeInputsPt } from './tree-inputs-pt.ts';
import { treePt } from './tree-pt.ts';

type Widen<T> = T extends string ? string : { readonly [K in keyof T]: Widen<T[K]> };
/** The English section's shape with every string widened: same keys required, any text allowed. */
export type InitCopy = Widen<typeof cli.init>;
export type TransferCopy = Widen<typeof cli.transfer>;
export type TreeCopy = Widen<typeof cli.tree>;
export type TreeInputsCopy = Widen<typeof cli.treeInputs>;
export type CliLocale = 'en' | 'es' | 'pt';

export const CLI_LOCALES: readonly CliLocale[] = ['en', 'es', 'pt'];

/** The translated sections by locale (English is the catalog itself). */
export const TRANSLATED: Readonly<
  Record<
    'es' | 'pt',
    {
      readonly init: InitCopy;
      readonly transfer: TransferCopy;
      readonly tree: TreeCopy;
      readonly treeInputs: TreeInputsCopy;
    }
  >
> = {
  es: { init: initEs, transfer: transferEs, tree: treeEs, treeInputs: treeInputsEs },
  pt: { init: initPt, transfer: transferPt, tree: treePt, treeInputs: treeInputsPt },
};

/** The locale the environment asks for (`LC_ALL`, then `LC_MESSAGES`, then `LANG`): es or pt, else English. */
export function localeFromEnv(env: Readonly<Record<string, string | undefined>>): CliLocale {
  for (const name of ['LC_ALL', 'LC_MESSAGES', 'LANG']) {
    const value = env[name];
    if (value === undefined || value === '' || value === 'C' || value === 'POSIX') continue;
    const primary = value.toLowerCase().split(/[._@-]/)[0];
    return primary === 'es' || primary === 'pt' ? primary : 'en';
  }
  return 'en';
}
