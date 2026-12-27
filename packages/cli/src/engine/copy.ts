/** The engine commands' strings (src/copy/en/cli-engine.ts), filled like the CLI's own (`say` in ../copy.ts). */
import { cliEngine } from '../../../../src/copy/en/cli-engine.ts';
import type { LeafPaths, ParamNames, ValueAt } from '../../../../src/copy/types.ts';
import { APP_NAME, COMMAND } from '../brand.ts';
import { fill } from '../copy.ts';

type EngineCopy = typeof cliEngine;
export type EngineCopyKey = LeafPaths<EngineCopy>;
type Params<K extends EngineCopyKey> = Readonly<
  Record<Exclude<ParamNames<ValueAt<EngineCopy, K>>, 'app' | 'command'>, string | number>
>;

function lookup(key: string): string {
  let node: unknown = cliEngine;
  for (const segment of key.split('.')) node = (node as Readonly<Record<string, unknown>>)[segment];
  if (typeof node !== 'string') throw new Error(`cli copy: no string at ${key}`);
  return node;
}

export function sayEngine<K extends EngineCopyKey>(
  key: K,
  ...params: [keyof Params<K>] extends [never] ? [] : [Params<K>]
): string {
  return fill(lookup(key), { app: APP_NAME, command: COMMAND, ...params[0] });
}
