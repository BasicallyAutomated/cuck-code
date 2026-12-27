/**
 * The CLI's strings: the copy module src/copy/en/cli.ts, filled by key with typed parameters.
 *
 *   say('errors.noRoot', { path })   // "the project folder /x does not exist"
 *
 * `{app}` and `{command}` are filled from the brand for every string.
 */
import { cli } from '../../../src/copy/en/cli.ts';
import type { LeafPaths, ParamNames, ValueAt } from '../../../src/copy/types.ts';
import { APP_NAME, COMMAND } from './brand.ts';
import { TRANSLATED, localeFromEnv, type CliLocale } from './locales/index.ts';

export type CliCopy = typeof cli;
export type CopyKey = LeafPaths<CliCopy>;
type Params<K extends CopyKey> = Readonly<
  Record<Exclude<ParamNames<ValueAt<CliCopy, K>>, 'app' | 'command'>, string | number>
>;

/** The language the CLI speaks (es and pt carry the `/init` copy, A2.26; anything else reads in English). */
let current: CliLocale = localeFromEnv(process.env);

/** Sets the language from an environment (the entry does this once per run). */
export function setCopyLocale(env: Readonly<Record<string, string | undefined>>): CliLocale {
  current = localeFromEnv(env);
  return current;
}

export function copyLocale(): CliLocale {
  return current;
}

function walk(root: unknown, key: string): string | null {
  let node: unknown = root;
  for (const segment of key.split('.')) {
    if (typeof node !== 'object' || node === null) return null;
    node = (node as Readonly<Record<string, unknown>>)[segment];
  }
  return typeof node === 'string' ? node : null;
}

function lookup(key: string): string {
  const translated = current === 'en' ? null : walk(TRANSLATED[current], key);
  const found = translated ?? walk(cli, key);
  if (found === null) throw new Error(`cli copy: no string at ${key}`);
  return found;
}

/** Fills `{name}` placeholders (unknown ones stay as they are). */
export function fill(template: string, params: Readonly<Record<string, string | number>>): string {
  return template.replaceAll(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

export function say<K extends CopyKey>(
  key: K,
  ...params: [keyof Params<K>] extends [never] ? [] : [Params<K>]
): string {
  return fill(lookup(key), { app: APP_NAME, command: COMMAND, ...params[0] });
}

export { cli };
