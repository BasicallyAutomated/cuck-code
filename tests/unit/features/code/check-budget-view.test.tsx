/**
 * The check budget's panel (A2b.16) in its four states against the in-process mock backend: populated (every check
 * with its switch and its measured cost, the unpriced kind named and never $0, the suggestion that changes nothing
 * until accepted), empty (the presets offered), error with a retry, and loading; and the crew's per-task line.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CheckKind, CheckPlanView } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { CheckBudgetPanel } from '../../../../src/features/code/views/check-budget/CheckBudgetView.tsx';
import { CrewCheckLine } from '../../../../src/features/code/views/check-budget/CrewChecks.tsx';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import { generateCheckPlans } from '../../../../src/mocks/check-budget.mock.ts';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { createFakePlatform, createTestServices, TestProviders } from '../../shell/harness.tsx';
import type {
  CheckKind as PureKind,
  CheckPreset as PurePreset,
  CheckSwitch as PureSwitch,
} from '@cuckcode/agent-runtime/checks';
import type { CheckPreset, CheckSwitch } from '../../../../src/api/contract/index.ts';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function open(variant?: 'empty' | 'error' | 'loading') {
  const scenario: MockScenario = {
    global: 'populated',
    endpoints: variant === undefined ? {} : { getCheckBudget: { variant } },
  };
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(handle);
  render(
    <TestProviders
      services={createTestServices({ api: handle.client, apiHandle: handle, platform: createFakePlatform() })}
    >
      <CheckBudgetPanel projectId={SAMPLE_PROJECT_ID} />
    </TestProviders>,
  );
}

const row = (kind: CheckKind): HTMLElement => {
  const found = document.querySelector<HTMLElement>(`[data-ui="check-row"][data-kind="${kind}"]`);
  if (found === null) throw new Error(`no row for ${kind}`);
  return found;
};

describe('check budget panel', () => {
  it('populated: every check with its switch and measured cost; unknown prices named, never $0', async () => {
    open();
    expect(await screen.findByRole('region', { name: t('checkBudget.title') })).toBeInTheDocument();
    await expect.poll(() => document.querySelectorAll('[data-ui="check-row"]').length).toBe(7);
    expect(within(row('reviewer')).getByText(/\$0\.4128/)).toBeInTheDocument();
    const research = row('research').querySelector('[data-ui="check-spend"]');
    expect(research).toHaveAttribute('data-state', 'unpriced');
    expect(research?.textContent).toContain('open-model-x');
    expect(row('research').textContent).not.toContain('$0');
    expect(row('mutation').querySelector('[data-ui="check-spend"]')).toHaveAttribute('data-state', 'notMeasured');
    expect(within(row('research')).getByText(t('checkBudget.preset.from.session'))).toBeInTheDocument();
  });

  it('a suggestion changes nothing until accepted; accepting switches that check off', async () => {
    open();
    const suggestion = await screen.findByText(
      t('checkBudget.suggestions.body', { kind: t('checkBudget.kind.supervisor'), runs: '31' }),
      { exact: false },
    );
    expect(suggestion).toBeInTheDocument();
    expect(row('supervisor').textContent).toContain(t('checkBudget.preset.from.preset'));
    fireEvent.click(screen.getByRole('button', { name: t('checkBudget.suggestions.accept') }));
    await expect.poll(() => document.querySelector('[data-ui="check-suggestion"]')).toBeNull();
    expect(row('supervisor').textContent).toContain(t('checkBudget.preset.from.project'));
  });

  it('empty offers the presets; error retries; loading is busy', async () => {
    open('empty');
    expect(await screen.findByText(t('checkBudget.empty.title'))).toBeInTheDocument();
    expect(screen.getByRole('group', { name: t('checkBudget.preset.label') })).toBeInTheDocument();
    cleanup();
    open('error');
    expect(await screen.findByText(t('checkBudget.errorTitle'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry|try again/i })).toBeInTheDocument();
    cleanup();
    open('loading');
    expect(await screen.findByRole('region', { name: t('checkBudget.regionLabel') })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });
});

describe('crew check line', () => {
  const [sink, docs] = generateCheckPlans() as [CheckPlanView, CheckPlanView];

  it('says the risk and why, and what runs and is skipped', () => {
    render(
      <TestProviders services={createTestServices({ platform: createFakePlatform() })}>
        <CrewCheckLine plan={sink} />
        <CrewCheckLine plan={docs} />
      </TestProviders>,
    );
    const [high, low] = [...document.querySelectorAll<HTMLElement>('[data-ui="crew-checks"]')];
    expect(high?.dataset['risk']).toBe('high');
    expect(high?.textContent).toContain(
      t('checkBudget.crew.reason.tripwire', { detail: 'single sink for ledger rows' }),
    );
    expect(high?.textContent).toContain(t('checkBudget.kind.mutation'));
    expect(low?.textContent).toContain(t('checkBudget.crew.reason.small_change'));
    expect(low?.textContent).toContain(t('checkBudget.crew.skips', { kinds: '' }).trim());
  });

  it('names what a risky action requires', () => {
    const pushed: CheckPlanView = {
      ...docs,
      checks: docs.checks.map((check) =>
        check.kind === 'reviewer' ? { ...check, required: true, requiredBy: 'push', cause: 'required_action' } : check,
      ),
    };
    render(
      <TestProviders services={createTestServices({ platform: createFakePlatform() })}>
        <CrewCheckLine plan={pushed} />
      </TestProviders>,
    );
    expect(document.body.textContent).toContain(
      t('checkBudget.crew.required', { kind: t('checkBudget.kind.reviewer'), by: t('checkBudget.crew.by.push') }),
    );
  });
});

// The contract's kinds and presets mirror the pure package's (a compile-time check).
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

describe('the contract mirrors the pure package', () => {
  it('has the same kinds, presets and switches', () => {
    const mirrored: [Same<CheckKind, PureKind>, Same<CheckPreset, PurePreset>, Same<CheckSwitch, PureSwitch>] = [
      true,
      true,
      true,
    ];
    expect(mirrored).toEqual([true, true, true]);
  });
});
