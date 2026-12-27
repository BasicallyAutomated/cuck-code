/**
 * Which model `--model`, the `model` setting and `/model` name (overnight 2026-11-19). A code session's model is
 * resolved by the routing catalogue (`listModelCatalogue`: `anthropic/claude-haiku-5-5`, …), NOT the chat picker's
 * `listModels` (whose local default is the test model `fake/echo`). The server pins a model only when the id is a
 * catalogue id; anything else used to be dropped without a word and the router's default (Sonnet) answered instead.
 * So the CLI resolves the person's words to a catalogue id first — the full id, the id without its vendor, the
 * display name, or a part of exactly one id (`haiku`) — and refuses a name that matches none, listing what does.
 *
 * The mock backend has no catalogue: there `listModels` stays the list.
 */
import type { SdkClient } from '../../sdk/src/index.ts';

export interface CliModel {
  readonly id: string;
  readonly name: string;
  /** False when no key this machine has can pay for it (a call would fail for want of an account). */
  readonly available: boolean;
}

export interface CliModelList {
  readonly models: readonly CliModel[];
  /** The catalogue's list (true) or the chat picker's (false: the mock backend). */
  readonly catalogue: boolean;
}

/** The models a session may name. */
export async function cliModels(client: Pick<SdkClient, 'api'>, mock: boolean): Promise<CliModelList> {
  if (!mock) {
    try {
      const listed = await client.api.listModelCatalogue();
      const models = listed.models
        .filter((model) => model.capabilities.includes('tools'))
        .map((model) => ({ id: model.id, name: model.displayName, available: model.available }));
      if (models.length > 0) return { models, catalogue: true };
    } catch {
      // An engine without the models module: the picker's list below.
    }
  }
  const listed = await client.api.listModels();
  return {
    models: listed.models.map((model) => ({ id: model.id, name: model.name, available: true })),
    catalogue: false,
  };
}

/** The model a person’s word names (an id, the id less its `vendor/`, the display name, a part of one id), or null. */
export function findModel(list: CliModelList, wanted: string): CliModel | null {
  const word = wanted.trim().toLowerCase();
  if (word === '') return null;
  const exact = list.models.find((model) => model.id.toLowerCase() === word);
  if (exact !== undefined) return exact;
  const tail = list.models.filter((model) => model.id.toLowerCase().replace(/^[^/]+\//, '') === word);
  if (tail.length === 1) return tail[0] ?? null;
  const named = list.models.filter((model) => model.name.toLowerCase() === word);
  if (named.length === 1) return named[0] ?? null;
  // Last: a part of one id only (`haiku`, `opus`); a part of two or more names none.
  const part = list.models.filter((model) => model.id.toLowerCase().includes(word));
  return part.length === 1 ? (part[0] ?? null) : null;
}

/** The list as one line: available models first, the others marked. */
export function modelListLine(list: CliModelList, noKey: string): string {
  const ordered = [...list.models].sort((a, b) => Number(b.available) - Number(a.available));
  return ordered.map((model) => (model.available ? model.id : `${model.id} (${noKey})`)).join(', ');
}
