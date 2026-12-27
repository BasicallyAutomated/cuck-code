/**
 * The composer's options menu on a session that runs on Claude Code (`CodeSession.engine`, 2026-11-22): the
 * Model row offers Claude Code's own models and "Claude Code's default", says which account the session runs as, and
 * offers no Auto and no routing rows (main-turn routing never applies to a turn on Claude Code); a server older than
 * the `models` field still gets Claude Code's aliases. The control: the same menu on this app's agent keeps Auto and
 * the routing rows.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CodeSessionEngine } from '../../../../src/api/contract/index.ts';
import { CLAUDE_CODE_MODELS } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { AgentOptions } from '../../../../src/features/code/views/tools/AgentOptions.tsx';
import {
  TestProviders,
  createFakeLayoutController,
  createFakePlatform,
  createTestServices,
} from '../../shell/harness.tsx';

afterEach(cleanup);

const CLAUDE: CodeSessionEngine = {
  kind: 'claude-code',
  account: { id: 'acct-1', label: 'Studio Max' },
  models: CLAUDE_CODE_MODELS,
};

function renderOptions(engine: CodeSessionEngine | undefined) {
  const apiHandle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  const services = createTestServices({ api: apiHandle.client, apiHandle, platform: createFakePlatform() });
  const onChoice = vi.fn();
  render(
    <TestProviders services={services} layout={createFakeLayoutController('expanded')}>
      <AgentOptions
        api={apiHandle.client}
        choice={{ modelId: null, effort: null }}
        onChoice={onChoice}
        mode="ask"
        modes={['plan', 'ask']}
        onModeChange={() => undefined}
        running={false}
        routing={[{ kind: 'switch', id: 'routing', label: 'Routing row', checked: true, onChange: () => undefined }]}
        {...(engine === undefined ? {} : { engine })}
      />
    </TestProviders>,
  );
  return {
    onChoice,
    dispose: () => {
      apiHandle.dispose();
    },
  };
}

/** Opens the menu (its trigger names the model) and the Model row's list. */
async function openModels(model: string): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole('button', { name: t('ui.composerMenu.triggerWithModel', { model }) }));
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${t('code.agent.options.model')}`) }));
  return screen.findByRole('radiogroup', { name: t('code.agent.options.model') });
}

describe('AgentOptions on a session that runs on Claude Code', () => {
  it('offers Claude Code’s models, says the account, and has no Auto or routing', async () => {
    const view = renderOptions(CLAUDE);
    const defaultName = t('code.agent.options.claudeCodeDefault');
    expect(screen.queryByText('Routing row')).toBeNull();
    // The menu's button names the harness (Claude Code), so the person sees which models they pick from.
    const group = await openModels(t('code.agent.harness.claudeCode'));
    const radios = [...group.querySelectorAll('[role="radio"]')].map(
      (radio) => radio.querySelector('[class*="option-name"]')?.textContent ?? '',
    );
    // The aliases say they are the newest of their family; each version is named as it is (Fable among them).
    expect(radios).toEqual([
      defaultName,
      ...CLAUDE_CODE_MODELS.map((model) =>
        model.kind === 'version' ? model.name : t('code.agent.options.claudeLatest', { name: model.name }),
      ),
    ]);
    expect(radios).toContain(t('code.agent.options.claudeLatest', { name: 'Fable' }));
    expect(radios).toContain('Opus 4.6');
    expect(radios).not.toContain(t('code.agent.options.automatic'));
    expect(screen.getByText(t('code.agent.options.runsOnClaudeCode', { account: 'Studio Max' }))).toBeTruthy();
    fireEvent.click(
      screen.getByRole('radio', {
        name: new RegExp(`^${t('code.agent.options.claudeLatest', { name: 'Opus' }).replace(/[()]/g, '\\$&')}`),
      }),
    );
    expect(view.onChoice).toHaveBeenCalledWith({ modelId: 'opus' });
    view.dispose();
  });

  // 2026-11-28 — the model Claude Code said it ran on names
  // the menu's button when no version is picked.
  it('names the model Claude Code last ran on (an alias or the default shows what it is today)', async () => {
    const view = renderOptions({ ...CLAUDE, reportedModel: 'claude-opus-5-5' });
    expect(
      await screen.findByRole('button', {
        name: t('ui.composerMenu.triggerWithModel', {
          model: t('code.agent.options.claudeCodePill', { model: 'Opus 5.5' }),
        }),
      }),
    ).toBeTruthy();
    view.dispose();
  });

  it('names the modes as Claude Code does (Manual, Plan mode, Auto mode, Bypass permissions)', async () => {
    const view = renderOptions(CLAUDE);
    fireEvent.click(
      screen.getByRole('button', {
        name: t('ui.composerMenu.triggerWithModel', { model: t('code.agent.harness.claudeCode') }),
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${t('code.agent.options.mode')}(?!l)`) }));
    expect(
      await screen.findByRole('radio', { name: new RegExp(`^${t('code.agent.options.claudeModes.plan')}`) }),
    ).toBeTruthy();
    expect(screen.getByRole('radio', { name: new RegExp(`^${t('code.agent.options.claudeModes.ask')}`) })).toBeTruthy();
    expect(screen.queryByRole('radio', { name: new RegExp(`^${t('ui.code.chrome.mode.plan')}$`) })).toBeNull();
    view.dispose();
  });

  it('a server older than `models` (no list): Claude Code’s own aliases are offered', async () => {
    const view = renderOptions({ kind: 'claude-code', account: { id: 'acct-1', label: 'Studio Max' } });
    const group = await openModels(t('code.agent.harness.claudeCode'));
    for (const model of CLAUDE_CODE_MODELS) expect(group.textContent).toContain(model.name);
    expect(group.textContent).not.toContain(t('code.agent.options.automatic'));
    view.dispose();
  });

  it('on this app’s agent (the control) keeps Auto and the routing rows', async () => {
    const view = renderOptions({ kind: 'agent' });
    const group = await openModels(t('code.agent.options.automatic'));
    expect(group.textContent).toContain(t('code.agent.options.automatic'));
    expect(group.textContent).not.toContain(t('code.agent.options.claudeCodeDefault'));
    fireEvent.click(screen.getByRole('button', { name: t('ui.composerMenu.back') }));
    expect(await screen.findByText('Routing row')).toBeTruthy();
    view.dispose();
  });
});

describe('AgentOptions’ effort levels', () => {
  /** The Effort row's choices, as the person sees them. */
  async function efforts(model: string): Promise<string[]> {
    fireEvent.click(screen.getByRole('button', { name: t('ui.composerMenu.triggerWithModel', { model }) }));
    const [row] = await screen.findAllByRole('group', { name: t('code.agent.options.effort') });
    return [...(row?.querySelectorAll('button') ?? [])].map((segment) => segment.textContent.trim());
  }

  it('offers None (no thinking) on this app’s agent, and not on Claude Code, which has no such level', async () => {
    // 2026-12-11.
    const agent = renderOptions({ kind: 'agent' });
    expect(await efforts(t('code.agent.options.automatic'))).toContain(t('code.agent.options.efforts.none'));
    agent.dispose();
    cleanup();
    const claude = renderOptions(CLAUDE);
    const levels = await efforts(t('code.agent.harness.claudeCode'));
    expect(levels).not.toContain(t('code.agent.options.efforts.none'));
    expect(levels).toContain(t('code.agent.options.efforts.low'));
    claude.dispose();
  });
});
