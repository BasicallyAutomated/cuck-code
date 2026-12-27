/**
 * The app's binding of the UI kit's strings adapter (packages/ui/src/adapters/strings.ts) to its copy catalog:
 * the kit asks for `namespace` + `key`, the catalog answers `namespace.key`. The kit holds no English; this is where
 * its text comes from in the app (AutoHUB's LLM Chat binds `next-intl`, the plugin `kit.useT`).
 */
import type { StringsAdapter } from '@cuckcode/ui';
import { DIRECTION, LOCALE, t } from '../copy/index.ts';

/** The catalog's `t` without its per-key typing: the kit's keys are checked against the same catalog by scripts/ui-strings.ts. */
type UntypedT = (key: string, params?: Readonly<Record<string, string | number>>) => string;

export const appStrings: StringsAdapter = {
  locale: LOCALE,
  direction: DIRECTION,
  t: (namespace, key, params) => (t as UntypedT)(`${namespace}.${key}`, params),
};
