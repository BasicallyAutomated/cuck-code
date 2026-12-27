/**
 * Picking single Codex chats: a project lists each rollout as a chat (its thread id, the person's first words), and a
 * bundle asked for some threads reads only those rollouts. Negative control: with no pick it holds both.
 * Fixture rollouts in the shape codex 0.171.0 writes (see ./import.test.ts); not a real history.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppServices } from '../../../core/module.ts';
import { parseBundleFiles } from '../../claude-transfer/bundle.ts';
import { CODEX_IMPORT, setPlainCodexHome } from './import.ts';

const A = '01a22a00-0000-7000-8000-00000000000a';
const B = '01a22a00-0000-7000-8000-00000000000b';

const rollout = (thread: string, cwd: string, words: string, day: number): string =>
  [
    { type: 'session_meta', payload: { id: thread, cwd } },
    {
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: words }],
        internal_chat_message_metadata_passthrough: { turn_id: `${thread}-t`, content_item_kinds: ['user.text'] },
      },
    },
    {
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: `Answer to ${words}` }],
        internal_chat_message_metadata_passthrough: { turn_id: `${thread}-t`, content_item_kinds: ['unknown'] },
      },
    },
    { type: 'event_msg', payload: { type: 'task_complete', turn_id: `${thread}-t` } },
  ]
    .map((line, n) => JSON.stringify({ timestamp: new Date(Date.UTC(2026, 10, day, 9, 0, n)).toISOString(), ...line }))
    .join('\n') + '\n';

let scratch = '';
let project = '';
const services = { config: {}, now: () => new Date('2026-12-09T12:00:00Z') } as unknown as AppServices;

beforeAll(async () => {
  scratch = await mkdtemp(path.join(tmpdir(), 'codex-pick-'));
  project = path.join(scratch, 'work', 'shop');
  await mkdir(path.join(project, '.git'), { recursive: true });
  const day = path.join(scratch, '.codex', 'sessions', '2026', '11', '29');
  await mkdir(day, { recursive: true });
  await writeFile(path.join(day, `rollout-2026-11-28T09-00-00-${A}.jsonl`), rollout(A, project, 'first question', 28));
  await writeFile(
    path.join(day, `rollout-2026-11-29T09-00-00-${B}.jsonl`),
    rollout(B, project, 'second   question', 29),
  );
  setPlainCodexHome(path.join(scratch, '.codex'));
});

afterAll(async () => {
  setPlainCodexHome(null);
  await rm(scratch, { recursive: true, force: true });
});

const threadsOf = async (chats?: readonly string[]) => {
  const bundle = await CODEX_IMPORT.bundleOf(services, project, project, chats);
  return parseBundleFiles(bundle.files)
    .transcripts.map((transcript) => transcript.sessionId)
    .sort();
};

describe('picking single Codex chats', () => {
  it('lists each rollout as a chat with the person’s first words', async () => {
    const found = await CODEX_IMPORT.discover(services);
    const shop = found.projects.find((one) => one.key === project);
    expect(shop?.chatList?.map((chat) => [chat.id, chat.title]).sort()).toEqual([
      [A, 'first question'],
      [B, 'second question'],
    ]);
  });

  it('bundles only the picked thread', async () => {
    expect(await threadsOf([A])).toEqual([A]);
    expect(await threadsOf([A, 'not-a-thread'])).toEqual([A]);
  });

  it('negative control: with no pick it bundles both', async () => {
    expect(await threadsOf()).toEqual([A, B]);
  });
});
