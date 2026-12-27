/**
 * A2b.11's walk: the subagent timeline with six nested subagents, at a desktop (1280 × 800) and a phone (390 × 844)
 * width, in its four states. Populated: one swimlane per subagent in tree order, a child indented past its parent,
 * each segment placed on the one shared clock (when it ran, waited and finished, read back from the drawn boxes),
 * said in words for assistive technology, and the overlap counted; at phone width each lane sits under its name and
 * nothing scrolls sideways (html[data-layout] kept by the app's own layout controller from the brand's breakpoints). Loading, error (with Retry) and empty each draw their own state. The history is folded
 * from crew lists exactly as the live view folds them (`observe`), so the walk draws what the panel would.
 */
import { brand } from '#brand';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import type { SubagentStatus } from '../../../src/api/contract/index.ts';
import { en } from '../../../src/copy/en/index.ts';
import { observe, type CrewHistory, type TimelineMember } from '../../../src/features/code/views/timeline/history.ts';
import { Timeline } from '../../../src/features/code/views/timeline/Timeline.tsx';
import { createLayoutController, type LayoutController } from '../../../src/lib/layout.ts';

// The app's own layout controller keeps html[data-layout] in step with the viewport, as the shell's does.
let layout: LayoutController | null = null;
beforeEach(() => {
  layout = createLayoutController(brand.breakpoints);
});
afterEach(async () => {
  await cleanup();
  layout?.dispose();
  layout = null;
});

const T0 = Date.parse('2026-11-15T10:00:00.000Z');
const at = (seconds: number): number => T0 + seconds * 1000;
const iso = (seconds: number): string => new Date(at(seconds)).toISOString();

type Spec = readonly [id: string, parent: string | null, title: string, start: number];
const SPECS: readonly Spec[] = [
  ['explore', null, 'Map the parser', 0],
  ['code-a', 'explore', 'Fix the lexer', 10],
  ['verify-a', 'code-a', 'Run the lexer tests', 40],
  ['code-b', 'explore', 'Fix the reader', 20],
  ['verify-b', 'code-b', 'Run the reader tests', 50],
  ['research', null, 'Read the spec', 5],
];

function member(id: string, status: SubagentStatus, end: number | null): TimelineMember {
  const spec = SPECS.find((entry) => entry[0] === id);
  if (spec === undefined) throw new Error(id);
  return {
    subagentId: id,
    parentId: spec[1],
    title: spec[2],
    role: id.startsWith('verify') ? 'verifier' : id.startsWith('research') ? 'researcher' : 'coder',
    status,
    startedAt: iso(spec[3]),
    endedAt: end === null ? null : iso(end),
  };
}

/** Six subagents seen at four moments: working, one waiting, some done, one failed, one stopped. */
function crew(): { members: readonly TimelineMember[]; history: CrewHistory; now: number } {
  let history: CrewHistory = new Map();
  const snapshots: readonly (readonly [number, readonly TimelineMember[]])[] = [
    [15, [member('explore', 'working', null), member('code-a', 'working', null), member('research', 'working', null)]],
    [
      45,
      [
        member('explore', 'waiting_on_you', null),
        member('code-a', 'working', null),
        member('verify-a', 'working', null),
        member('code-b', 'waiting_for_machine', null),
        member('research', 'done', 30),
      ],
    ],
    [
      70,
      [
        member('explore', 'working', null),
        member('code-a', 'done', 65),
        member('verify-a', 'failed', 60),
        member('code-b', 'working', null),
        member('verify-b', 'working', null),
        member('research', 'done', 30),
      ],
    ],
  ];
  let members: readonly TimelineMember[] = [];
  for (const [seconds, list] of snapshots) {
    history = observe(history, list, at(seconds));
    members = list;
  }
  const last = [...members.filter((entry) => entry.subagentId !== 'verify-b'), member('verify-b', 'stopped', 80)];
  history = observe(history, last, at(80));
  return { members: last, history, now: at(100) };
}

const SIZES = [
  { name: 'desktop', width: 1280, height: 800, stacked: false },
  { name: 'phone', width: 390, height: 844, stacked: true },
] as const;

const rowOf = (id: string): HTMLElement => {
  const row = document.querySelector<HTMLElement>(`[data-ui="timeline-row"][data-subagent-id="${id}"]`);
  if (row === null) throw new Error(`no row for ${id}`);
  return row;
};

describe.each(SIZES)('the subagent timeline at $name width (A2b.11)', ({ width, height, stacked }) => {
  it('populated: six nested swimlanes on one clock, in words too', async () => {
    await page.viewport(width, height);
    await expect.poll(() => document.documentElement.dataset['layout']).toBe(stacked ? 'compact' : 'expanded');
    const { members, history, now } = crew();
    await render(<Timeline state={{ kind: 'ready', members, history, now }} />);
    await expect.element(page.getByRole('region', { name: en.code.timeline.label })).toBeVisible();
    const rows = [...document.querySelectorAll<HTMLElement>('[data-ui="timeline-row"]')];
    expect(rows.map((row) => row.dataset['subagentId'])).toEqual([
      'explore',
      'code-a',
      'verify-a',
      'code-b',
      'verify-b',
      'research',
    ]);
    expect(rows.map((row) => row.dataset['depth'])).toEqual(['0', '1', '2', '1', '2', '0']);
    const indent = (id: string): number => rowOf(id).querySelector('div')?.getBoundingClientRect().left ?? 0;
    const title = (id: string): number =>
      rowOf(id).querySelector('div > *')?.getBoundingClientRect().left ?? Number.NaN;
    expect(title('verify-a')).toBeGreaterThan(title('code-a'));
    expect(title('code-a')).toBeGreaterThan(title('explore'));
    expect(indent('research')).toBe(indent('explore'));

    // The clock: 0 s to 100 s. Each segment's box sits where its times say, on every lane alike.
    const track = (id: string): DOMRect => {
      const element = rowOf(id).children[1];
      if (element === undefined) throw new Error('no track');
      return element.getBoundingClientRect();
    };
    const segments = (id: string) =>
      [...rowOf(id).querySelectorAll<HTMLElement>('[data-state]')].map((element) => ({
        state: element.dataset['state'],
        left: (element.getBoundingClientRect().left - track(id).left) / track(id).width,
        width: element.getBoundingClientRect().width / track(id).width,
        text: element.textContent,
      }));
    const explore = segments('explore');
    expect(explore.map((segment) => segment.state)).toEqual(['running', 'waiting', 'running']);
    expect(explore[1]?.left).toBeCloseTo(0.45, 2);
    expect(explore[1]?.width).toBeCloseTo(0.25, 2);
    expect(explore[1]?.text).toBe('Waiting from 0:45 to 1:10');
    expect(segments('code-b').map((segment) => segment.state)).toEqual(['waiting', 'running']);
    expect(segments('verify-a').map((segment) => segment.state)).toEqual(['running', 'failed']);
    expect(segments('verify-a')[1]?.left).toBeCloseTo(0.6, 2);
    expect(segments('verify-b').map((segment) => segment.state)).toEqual(['running', 'stopped']);
    expect(segments('research').map((segment) => segment.state)).toEqual(['running', 'done']);
    expect(segments('research')[0]?.left).toBeCloseTo(0.05, 2);
    expect(segments('research')[0]?.width).toBeCloseTo(0.25, 2);
    // The overlap is counted: at its peak (0:40 to 0:45, say) three subagents ran at once.
    expect(document.body.textContent).toContain('From 0:00 to 1:40');
    expect(document.body.textContent).toContain('3 ran at the same time');

    // Phone: each lane under its name, the track as wide as the row; nothing scrolls sideways.
    const label = rowOf('explore').children[0]?.getBoundingClientRect();
    if (stacked) {
      expect(track('explore').top).toBeGreaterThanOrEqual(label?.bottom ?? Number.POSITIVE_INFINITY);
      expect(track('explore').width).toBeGreaterThan(width * 0.8);
    } else {
      expect(track('explore').left).toBeGreaterThanOrEqual(label?.right ?? Number.POSITIVE_INFINITY);
    }
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    for (const row of rows) expect(row.getBoundingClientRect().right).toBeLessThanOrEqual(width);
  });

  it('negative control: a crew drawn from its last list alone loses when each one waited', async () => {
    await page.viewport(width, height);
    const { members, now } = crew();
    await render(<Timeline state={{ kind: 'ready', members, history: observe(new Map(), members, now), now }} />);
    const states = [...rowOf('explore').querySelectorAll<HTMLElement>('[data-state]')].map((el) => el.dataset['state']);
    expect(states).not.toEqual(['running', 'waiting', 'running']);
  });

  it('loading, error with Retry, and empty each draw their own state', async () => {
    await page.viewport(width, height);
    const loading = await render(<Timeline state={{ kind: 'loading' }} />);
    await expect.element(page.getByLabelText(en.code.timeline.loading)).toBeVisible();
    expect(document.querySelector('[data-ui="crew-timeline"]')).toBeNull();
    await loading.unmount();

    let retried = 0;
    const failed = await render(
      <Timeline
        state={{
          kind: 'error',
          error: { code: 'unavailable', message: 'The crew is not reachable.', requestId: 'req-1', retryable: true },
          onRetry: () => {
            retried += 1;
          },
        }}
      />,
    );
    await expect.element(page.getByRole('alert')).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: /retry|try again/i }));
    expect(retried).toBe(1);
    await failed.unmount();

    await render(<Timeline state={{ kind: 'ready', members: [], history: new Map(), now: at(0) }} />);
    await expect.element(page.getByText(en.code.timeline.empty.title)).toBeVisible();
    expect(document.querySelectorAll('[data-ui="timeline-row"]')).toHaveLength(0);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  });
});
