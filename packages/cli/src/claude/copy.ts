/** The launcher's strings (src/copy/en/cli-claude.ts), filled like the CLI's own (`say` in ../copy.ts). */
import { cliClaude } from '../../../../src/copy/en/cli-claude.ts';
import type { LeafPaths, ParamNames, ValueAt } from '../../../../src/copy/types.ts';
import { APP_NAME, COMMAND } from '../brand.ts';
import { fill } from '../copy.ts';

type ClaudeCopy = typeof cliClaude;
export type ClaudeCopyKey = LeafPaths<ClaudeCopy>;
type Params<K extends ClaudeCopyKey> = Readonly<
  Record<Exclude<ParamNames<ValueAt<ClaudeCopy, K>>, 'app' | 'command'>, string | number>
>;

function lookup(key: string): string {
  let node: unknown = cliClaude;
  for (const segment of key.split('.')) node = (node as Readonly<Record<string, unknown>>)[segment];
  if (typeof node !== 'string') throw new Error(`cli copy: no string at ${key}`);
  return node;
}

export function sayClaude<K extends ClaudeCopyKey>(
  key: K,
  ...params: [keyof Params<K>] extends [never] ? [] : [Params<K>]
): string {
  return fill(lookup(key), { app: APP_NAME, command: COMMAND, ...params[0] });
}
