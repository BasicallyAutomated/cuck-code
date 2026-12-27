/**
 * The model dropdowns in Lab › Models stay open (2026-11-24: one popped up for a split second, then went away).
 * A native <select>'s popup closes when its element is replaced, loses focus, or its option list is rewritten, so the
 * test opens each picker (focus it, as a click does) and, for 1.5 s, asserts the same element stays focused with an
 * untouched DOM subtree; then picks a model and checks it saved.
 */
import 'virtual:brand-tokens.css';
import 'virtual:brand-fonts';
import '@cuckcode/ui/internal/styles/index.css';
import { useEffect, useState } from 'react';
import { Select } from '@cuckcode/ui';
import { afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../src/copy/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { ModelsView } from '../../../src/features/lab/models/ModelsView.tsx';
import { createTestQueryClient, createTestServices, TestProviders } from '../../unit/shell/harness.tsx';

const handles: ApiClientHandle[] = [];
let queryClient = createTestQueryClient();
afterEach(async () => {
  await cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

async function open() {
  await page.viewport(1280, 900);
  const apiHandle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(apiHandle);
  queryClient = createTestQueryClient();
  await render(
    <TestProviders services={createTestServices({ api: apiHandle.client, apiHandle, queryClient })}>
      <ModelsView />
    </TestProviders>,
  );
}

/** Focus `select` and watch it for `ms`: it must stay the focused, connected element and its subtree untouched. */
async function staysOpen(select: HTMLSelectElement, ms: number): Promise<string[]> {
  select.focus();
  const events: string[] = [];
  // React re-applies a controlled select's selection (`option.selected = true`) on EVERY re-render, even an
  // unchanged one, and that closes the native popup in Chromium and WebKit: count those writes.
  const proto = HTMLOptionElement.prototype;
  const original = Object.getOwnPropertyDescriptor(proto, 'selected');
  if (original?.set === undefined) throw new Error('no option.selected setter');
  Object.defineProperty(proto, 'selected', {
    ...original,
    set(this: HTMLOptionElement, value: boolean) {
      events.push('option.selected write');
      original.set?.call(this, value);
    },
  });
  const watch = new MutationObserver((records) => {
    for (const r of records) events.push(`${r.type}:${(r.target as Partial<HTMLElement>).tagName ?? ''}`);
  });
  watch.observe(select, { childList: true, subtree: true, attributes: true, characterData: true });
  // Data that refetches (a poll, a delta) re-renders the screen with new array identities.
  for (let i = 0; i < 3; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, ms / 3));
    await queryClient.invalidateQueries();
  }
  Object.defineProperty(proto, 'selected', original);
  watch.disconnect();
  expect(select.isConnected).toBe(true);
  expect(document.activeElement).toBe(select);
  return events;
}

/** A screen that re-renders on a timer (a poll, a delta, a toast) with fresh option arrays, as the real app does. */
function Ticking() {
  const [tick, setTick] = useState(0);
  const [value, setValue] = useState('b');
  useEffect(() => {
    const timer = setInterval(() => {
      setTick((n) => n + 1);
    }, 100);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return (
    <div data-tick={tick}>
      <Select
        label={t('aiAccounts.models.ladder.text', { value: 'Model' })}
        value={value}
        options={['a', 'b', 'c'].map((id) => ({
          value: id,
          group: t('aiAccounts.models.ladder.text', { value: 'Vendor' }),
          label: t('aiAccounts.models.ladder.text', { value: `Model ${id}` }),
        }))}
        onChange={setValue}
      />
    </div>
  );
}

describe('a Select whose screen re-renders', () => {
  it('keeps its native popup: a re-render writes nothing to the options', async () => {
    await render(<Ticking />);
    const select = document.querySelector('select');
    if (select === null) throw new Error('no select');
    expect(await staysOpen(select, 1000)).toEqual([]);
  });

  it('still saves a pick', async () => {
    await render(<Ticking />);
    const select = page.getByRole('combobox', { name: 'Model' });
    await userEvent.selectOptions(select, 'c');
    await expect.element(select).toHaveValue('c');
  });
});

describe('Lab › Models pickers stay open', () => {
  it('the chain entry picker', async () => {
    await open();
    await expect.element(page.getByText('Chains', { exact: false }).first()).toBeVisible();
    const add = page.getByRole('button', { name: 'Add a model' }).first();
    await expect.element(add).toBeEnabled();
    await userEvent.click(add);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const select = document.querySelector<HTMLSelectElement>('[role="dialog"] select');
    if (select === null) throw new Error('no select in dialog');
    expect(await staysOpen(select, 1500)).toEqual([]);
  });

  it('the routing mode pickers', async () => {
    await open();
    await new Promise((resolve) => setTimeout(resolve, 300));
    // A disabled select cannot take focus: a chain entry's effort picker is disabled on purpose for a model without
    // effort control (it says why), so only the selects a person can open are watched.
    const selects = [...document.querySelectorAll<HTMLSelectElement>('select:not(:disabled)')];
    expect(selects.length).toBeGreaterThan(1);
    for (const select of selects) expect(await staysOpen(select, 1500)).toEqual([]);
  });
});
