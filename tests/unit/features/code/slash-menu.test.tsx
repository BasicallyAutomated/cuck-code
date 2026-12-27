/**
 * "/" in a Code chat's composer opens ONE list (one-chat step 7, owner decision D3): the commands this chat offers,
 * in the person's naming style with what each does, and the saved prompts under them. Before, "/" did nothing in a
 * Code composer, and in the Chat tab it listed saved prompts only. Picking a command puts `/alias ` in the field;
 * `/prompt <title>` sent from the field puts that saved prompt's text there instead of sending anything.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { commands, NAMING_STYLES, type CommandId } from '@cuckcode/ui/commands';
import { t } from '../../../../src/copy/index.ts';
import { ComposerArea } from '../../../../src/features/code/views/ComposerArea.tsx';
import { SEED_PROMPTS } from '../../../../src/mocks/agents.mock.ts';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { chat: { promptInsert: true } }),
);

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function setup() {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  const onSend = vi.fn();
  const setMode = vi.fn(() => true);
  render(
    <TestProviders services={createTestServices({ api: handle.client, apiHandle: handle })}>
      <ComposerArea
        label={t('code.chats.composerLabel')}
        placeholder={t('code.chats.placeholder')}
        draftKey="slash"
        onSend={onSend}
        onStop={vi.fn()}
        commands={{ mode: setMode }}
        running={false}
        disabled={false}
        options={null}
      />
    </TestProviders>,
  );
  const field = screen.getByRole('textbox', { name: new RegExp(t('code.chats.composerLabel')) });
  return { field, onSend, setMode };
}

const list = (): string => document.querySelector('[data-ui="suggestion-popup"]')?.textContent ?? '';
/** A command's row, in whichever naming style applies (`/safeword` or `/stop`). */
const aliases = (id: CommandId): readonly string[] =>
  NAMING_STYLES.map((style) => `/${commands.aliasFor(id, style) ?? ''}`);
const listed = (id: CommandId): boolean => aliases(id).some((alias) => list().includes(alias));

describe('"/" in a Code chat’s composer', () => {
  it('lists the commands it offers and the saved prompts, in one list', async () => {
    const { field } = setup();
    fireEvent.change(field, { target: { value: '/' } });
    const prompt = SEED_PROMPTS[0];
    await waitFor(() => {
      expect(list()).toContain(prompt?.title);
    });
    // The commands it offers (its Stop, /mode, /prompt), never one it does not (/loop).
    expect(listed('run.stop')).toBe(true);
    expect(listed('mode.select')).toBe(true);
    expect(listed('prompt.insert')).toBe(true);
    expect(listed('loop.run')).toBe(false);
  });

  it('picking a command puts it in the field, ready for its words', async () => {
    const { field, setMode } = setup();
    fireEvent.change(field, { target: { value: '/mo' } });
    await waitFor(() => {
      expect(listed('mode.select')).toBe(true);
    });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => {
      expect(aliases('mode.select').map((alias) => `${alias} `)).toContain((field as HTMLTextAreaElement).value);
    });
    fireEvent.change(field, { target: { value: '/mode plan' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(setMode).toHaveBeenCalledWith('plan');
  });

  it('/prompt <title> puts that saved prompt’s text in the field and sends nothing', async () => {
    const { field, onSend } = setup();
    const prompt = SEED_PROMPTS[0];
    if (prompt === undefined) throw new Error('no seed prompt');
    // The first "/" fetches the prompts.
    fireEvent.change(field, { target: { value: '/' } });
    await waitFor(() => {
      expect(list()).toContain(prompt.title);
    });
    fireEvent.change(field, { target: { value: `/prompt ${prompt.title}` } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(field).toHaveValue(prompt.body);
    expect(onSend).not.toHaveBeenCalled();
  });
});
