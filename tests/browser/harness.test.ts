/**
 * Self-tests for the perf/a11y harness in real engines (Chromium on the host; Firefox/WebKit in the
 * Playwright container). The slices' append-only and frame-budget specs rely on these being exact.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_DATA_UI_QUERY, findUnstampedElements } from '../harness/dataUi.ts';
import { observeMutationScope } from '../harness/mutationScope.ts';
import { createRafSampler } from '../harness/rafSampler.ts';
import { installVisibilityControl, type VisibilityControl } from '../harness/visibility.ts';

const nextFrame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));

async function frames(count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) await nextFrame();
}

/** Minimal DOM builder for fixtures (svg gets the SVG namespace so it is a real SVGElement). */
function h(tag: string, attributes: Readonly<Record<string, string>> = {}, ...children: (Node | string)[]): Element {
  const element =
    tag === 'svg' ? document.createElementNS('http://www.w3.org/2000/svg', 'svg') : document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.append(...children);
  return element;
}

function mount(...children: Node[]): HTMLElement {
  const host = document.createElement('div');
  host.id = 'fixture';
  host.append(...children);
  document.body.append(host);
  return host;
}

function byId(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`#${id} missing`);
  return element;
}

afterEach(() => {
  document.getElementById('fixture')?.remove();
});

describe('observeMutationScope', () => {
  const feed = (): Node[] => [
    h('div', { id: 'spacer', style: 'height: 10px' }),
    h(
      'section',
      { id: 'feed' },
      h('article', { id: 'm1' }, h('p', { id: 'm1-text' }, 'old')),
      h('article', { id: 'm2' }, h('p', { id: 'm2-text' }, 'streaming')),
    ),
  ];

  it('ignores text and child changes inside the allowed article', () => {
    const root = mount(...feed());
    const scope = observeMutationScope({ root, allowed: '#m2' });
    const text = byId('m2-text');
    (text.firstChild as Text).appendData(' more');
    text.append(document.createElement('strong'));
    byId('m2').setAttribute('aria-busy', 'true');

    const report = scope.stop();
    expect(report.violations).toEqual([]);
    expect(report.observed).toBe(3);
  });

  it('reports text, child and attribute changes outside the allowed article', () => {
    const root = mount(...feed());
    const scope = observeMutationScope({ root, allowed: byId('m2') });
    (byId('m1-text').firstChild as Text).data = 'rewritten';
    byId('feed').append(document.createElement('article'));
    byId('m1').setAttribute('data-x', '1');

    const { violations } = scope.stop();
    expect(violations.map(({ type, attributeName }) => ({ type, attributeName }))).toEqual([
      { type: 'characterData', attributeName: null },
      { type: 'childList', attributeName: null },
      { type: 'attributes', attributeName: 'data-x' },
    ]);
    expect(violations[0]?.target).toContain('article#m1');
    expect(violations[1]).toMatchObject({ addedNodes: 1, removedNodes: 0 });
  });

  it('honours the attribute allowlist per element and attribute', () => {
    const root = mount(...feed());
    const scope = observeMutationScope({
      root,
      allowed: '#m2',
      attributeAllowlist: [{ target: '#spacer', attributes: ['style'] }, { target: byId('feed') }],
    });
    byId('spacer').style.height = '20px';
    byId('feed').setAttribute('aria-busy', 'true');
    byId('spacer').className = 'moved';

    const { violations } = scope.stop();
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({ type: 'attributes', attributeName: 'class' });
  });

  it('allows updates inside the allowed article whose node is replaced later in the same task', () => {
    const root = mount(...feed());
    const scope = observeMutationScope({ root, allowed: '#m2' });
    const tail = byId('m2-text');
    (tail.firstChild as Text).appendData(' more');
    tail.replaceWith(h('p', { id: 'm2-rekeyed' }, 'streaming more'));

    const report = scope.stop();
    expect(report.violations).toEqual([]);
    expect(report.observed).toBe(2);
  });

  it('follows removals nested inside subtrees that leave the allowed article', () => {
    const root = mount(...feed());
    const scope = observeMutationScope({ root, allowed: byId('m2') });
    const block = h('div', { id: 'block' }, h('p', { id: 'inner' }, 'text'));
    byId('m2').append(block);
    // Text update, then the paragraph leaves its (soon detached) block, then the block leaves the article.
    (byId('inner').firstChild as Text).appendData('!');
    const inner = byId('inner');
    inner.remove();
    (inner.firstChild as Text).appendData('?');
    block.remove();

    expect(scope.stop().violations).toEqual([]);
  });

  it('still reports nodes moved out of the allowed article before they change', () => {
    const root = mount(...feed());
    const scope = observeMutationScope({ root, allowed: '#m2' });
    const text = byId('m2-text');
    byId('m1').append(text);
    (text.firstChild as Text).appendData(' moved');

    const { violations } = scope.stop();
    expect(violations.map(({ type }) => type)).toEqual(['childList', 'characterData']);
    expect(violations[1]?.target).toContain('article#m1');
  });

  it('reports pending records on demand and stops observing after stop()', () => {
    const root = mount(...feed());
    const scope = observeMutationScope({ root, allowed: '#m2' });
    byId('m1-text').textContent = 'a';
    expect(scope.report().violations).toHaveLength(1);

    scope.stop();
    byId('m1-text').textContent = 'b';
    expect(scope.report().violations).toHaveLength(1);
  });
});

describe('createRafSampler', () => {
  it('records one delta per frame with consistent percentiles', async () => {
    const sampler = createRafSampler();
    sampler.start();
    expect(sampler.running).toBe(true);
    await frames(12);
    const stats = sampler.stop();

    expect(sampler.running).toBe(false);
    expect(stats.frames).toBeGreaterThanOrEqual(10);
    expect(stats.deltas).toHaveLength(stats.frames - 1);
    expect(stats.p50).toBeGreaterThan(0);
    expect(stats.p95).toBeGreaterThanOrEqual(stats.p50);
    expect(stats.max).toBeGreaterThanOrEqual(stats.p95);
    expect(stats.durationMs).toBeGreaterThan(0);
    expect(stats.budgetMs).toBe(16.7);
  });

  it('counts dropped and long frames when the main thread is blocked', async () => {
    const sampler = createRafSampler();
    sampler.start();
    await frames(3);
    const blockUntil = performance.now() + 120;
    while (performance.now() < blockUntil) {
      // Busy-wait: simulates a long task that misses several frames.
    }
    await frames(3);
    const stats = sampler.stop();

    expect(stats.max).toBeGreaterThanOrEqual(100);
    expect(stats.longFrames).toBeGreaterThanOrEqual(1);
    // 120 ms ≈ 7 budgets → at least 5 frames dropped even with engine timer jitter.
    expect(stats.dropped).toBeGreaterThanOrEqual(5);
  });

  it('returns zeros when no frame ran', () => {
    const sampler = createRafSampler({ budgetMs: 8.3 });
    sampler.start();
    expect(sampler.stop()).toMatchObject({ frames: 0, deltas: [], p50: 0, p95: 0, max: 0, dropped: 0, budgetMs: 8.3 });
  });
});

describe('installVisibilityControl', () => {
  let visibility: VisibilityControl | null = null;
  afterEach(() => {
    visibility?.uninstall();
    visibility = null;
  });

  it('hides the document and suspends new animation frames until shown', async () => {
    visibility = installVisibilityControl();
    const events: string[] = [];
    const onChange = (): void => {
      events.push(document.visibilityState);
    };
    document.addEventListener('visibilitychange', onChange);
    const sampler = createRafSampler();
    sampler.start();
    await frames(3);

    visibility.hide();
    expect(document.hidden).toBe(true);
    const suspended = sampler.stop().frames;
    sampler.start();
    // Real time passes, but no frame callback may run while hidden.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sampler.stop().frames).toBe(0);
    expect(visibility.deferredFrames).toBeGreaterThan(0);

    sampler.start();
    visibility.show();
    await frames(3);
    expect(sampler.stop().frames).toBeGreaterThanOrEqual(3);
    document.removeEventListener('visibilitychange', onChange);
    expect(suspended).toBeGreaterThanOrEqual(3);
    expect(events).toEqual(['hidden', 'visible']);
    expect(document.visibilityState).toBe('visible');
  });

  it('keeps frames requested while hidden cancellable, before and after show()', async () => {
    visibility = installVisibilityControl();
    const ran: string[] = [];
    visibility.hide();
    const cancelledWhileHidden = requestAnimationFrame(() => ran.push('hidden-cancel'));
    const cancelledAfterShow = requestAnimationFrame(() => ran.push('shown-cancel'));
    requestAnimationFrame(() => ran.push('kept'));
    cancelAnimationFrame(cancelledWhileHidden);
    visibility.show();
    cancelAnimationFrame(cancelledAfterShow);
    await frames(3);

    expect(ran).toEqual(['kept']);
  });

  it('restores the native behaviour on uninstall', async () => {
    const control = installVisibilityControl();
    control.hide();
    control.uninstall();
    expect(document.hidden).toBe(false);
    expect(Object.getOwnPropertyDescriptor(document, 'visibilityState')).toBeUndefined();
    await expect(nextFrame()).resolves.toBeGreaterThan(0);
  });
});

describe('findUnstampedElements', () => {
  it('flags library-bypassing buttons and svgs outside message content', () => {
    mount(
      h('button', { 'data-ui': 'pressable', type: 'button' }, 'ok'),
      h('button', { id: 'raw', type: 'button' }, 'raw'),
      h('div', { role: 'button', 'aria-label': 'fake' }),
      h('svg', { 'data-ui': 'icon' }),
      h('svg', { id: 'inline-svg' }),
      h('div', { 'data-message-content': '' }, h('button', { type: 'button' }, 'in message'), h('svg')),
    );
    const offenders = findUnstampedElements(DEFAULT_DATA_UI_QUERY);
    expect(offenders).toHaveLength(3);
    expect(offenders[0]).toContain('<button#raw> "raw"');
    expect(offenders[1]).toContain('role=button');
    expect(offenders[2]).toContain('<svg#inline-svg>');
  });
});
