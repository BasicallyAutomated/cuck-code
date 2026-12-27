/**
 * Arabic catalog (config/locales.ts: `ar`, partial, dev surfaces only): the right-to-left check. The shell,
 * settings, the common states and errors are translated; every other key shows in English (src/copy/index.ts
 * falls back per key). Loaded lazily (src/copy/catalogs.ts). Translator notes: docs/recipes/add-a-language.md.
 */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';
import { errors } from './errors.ts';
import { settings } from './settings.ts';
import { shell } from './shell.ts';
import { states } from './states.ts';
import { platform } from './platform.ts';
// @gen:copy-imports

export const ar = {
  errors,
  settings,
  shell,
  states,
  platform,
  // @gen:copy-modules
} as const satisfies Translation<Catalog>;
