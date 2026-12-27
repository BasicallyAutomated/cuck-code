/** The serve command's strings (src/copy/en/cli-serve.ts), filled like the CLI's own (`say` in ../../copy.ts). */
import { cliServe } from '../../../../../src/copy/en/cli-serve.ts';
import type { LeafPaths, ParamNames, ValueAt } from '../../../../../src/copy/types.ts';
import { APP_NAME, COMMAND } from '../../brand.ts';
import { fill } from '../../copy.ts';

type ServeCopy = typeof cliServe;
export type ServeCopyKey = LeafPaths<ServeCopy>;
type Params<K extends ServeCopyKey> = Readonly<
  Record<Exclude<ParamNames<ValueAt<ServeCopy, K>>, 'app' | 'command'>, string | number>
>;

function lookup(key: string): string {
  let node: unknown = cliServe;
  for (const segment of key.split('.')) node = (node as Readonly<Record<string, unknown>>)[segment];
  if (typeof node !== 'string') throw new Error(`serve copy: no string at ${key}`);
  return node;
}

export function sayServe<K extends ServeCopyKey>(
  key: K,
  ...params: [keyof Params<K>] extends [never] ? [] : [Params<K>]
): string {
  return fill(lookup(key), { app: APP_NAME, command: COMMAND, ...params[0] });
}
