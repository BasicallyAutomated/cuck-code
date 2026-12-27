/**
 * German catalog (config/locales.ts: `de`, complete). One module per English module, same keys, translated; the
 * dev-only `gallery` module is not translated (UNTRANSLATED_MODULES). Loaded lazily (src/copy/catalogs.ts).
 * Translator notes: docs/recipes/add-a-language.md.
 */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';
import { chat } from './chat.ts';
import { errors } from './errors.ts';
import { lab } from './lab.ts';
import { markdown } from './markdown.ts';
import { native } from './native.ts';
import { settings } from './settings.ts';
import { shell } from './shell.ts';
import { states } from './states.ts';
import { ui } from './ui.ts';
import { billing } from './billing.ts';
import { platform } from './platform.ts';
// @gen:copy-imports

export const de = {
  chat,
  errors,
  lab,
  markdown,
  native,
  settings,
  shell,
  states,
  ui,
  billing,
  platform,
  // @gen:copy-modules
} as const satisfies Translation<Catalog>;
