/**
 * A2b.18's walk: the live progress board at a desktop (1280 × 800) and a phone (390 × 844) width, in light and in dark,
 * against the in-process mock backend. Populated: the counts as the plan file gives them, the lanes with the quiet one
 * named in words and a badge (never colour alone), the blocked lines with what each waits on, the open questions with
 * their recommendation and the lines each moves; nothing scrolls sideways, the text keeps its contrast, and the wave
 * and phase counts sit side by side on a desktop and stack on a phone. Answering a question through the page removes it
 * and moves the line it blocked (the mock keeps the server's rule in miniature). Loading, error with Retry and empty
 * each draw their own state; a negative control shows a lane that is not quiet carries no Quiet badge.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { brand } from '#brand';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { en } from '../../../src/copy/en/index.ts';
import { Progress } from '../../../src/features/code/views/progress/Progress.tsx';
import { ProgressList } from '../../../src/features/code/views/progress/ProgressView.tsx';
import { generateProgressBoard, MOCK_QUESTION_ID } from '../../../src/mocks/progress.mock.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import type { MockScenario } from '../../../src/mocks/scenario.ts';
import { createLayoutController, type LayoutController } from '../../../src/lib/layout.ts';
import {
  createFakePlatform,
  createTestQueryClient,
  createTestServices,
  TestProviders,
} from '../../unit/shell/harness.tsx';

const copy = en.progress;
const handles: ApiClientHandle[] = [];
let layout: LayoutController | null = null;

afterEach(async () => {
  await cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
  layout?.dispose();
  layout = null;
  document.documentElement.style.removeProperty('color-scheme');
});

const SIZES = [
  { name: 'desktop', width: 1280, height: 800, stacked: false },
  { name: 'phone', width: 390, height: 844, stacked: true },
] as const;
const SCHEMES = ['light', 'dark'] as const;

const noSideways = async (): Promise<void> => {
  await expect.poll(() => document.documentElement.scrollWidth <= window.innerWidth + 1, { timeout: 2_000 }).toBe(true);
};

/** A colour as sRGB 0-255 through a canvas (the engine resolves `light-dark()` and `color-mix()` for us). */
function rgbaOf(color: string): readonly [number, number, number, number] {
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) throw new Error('no canvas');
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 0] = context.getImageData(0, 0, 1, 1).data;
  return [r, g, b, a];
}
const luminance = ([r, g, b]: readonly [number, number, number, number]): number => {
  const channel = (value: number): number => {
    const v = value / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};
function backdropOf(element: Element): string {
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    const color = getComputedStyle(node).backgroundColor;
    if (rgbaOf(color)[3] > 250) return color;
  }
  return getComputedStyle(document.body).backgroundColor;
}
const contrastOf = (element: Element): number => {
  const fore = luminance(rgbaOf(getComputedStyle(element).color));
  const back = luminance(rgbaOf(backdropOf(element)));
  return (Math.max(fore, back) + 0.05) / (Math.min(fore, back) + 0.05);
};

describe.each(SIZES.flatMap((size) => SCHEMES.map((scheme) => ({ ...size, scheme }))))(
  'the progress board at $name width, $scheme',
  ({ width, height, stacked, scheme }) => {
    const draw = async (scenario: MockScenario) => {
      await page.viewport(width, height);
      layout = createLayoutController(brand.breakpoints);
      await expect.poll(() => document.documentElement.dataset['layout']).toBe(stacked ? 'compact' : 'expanded');
      document.documentElement.style.setProperty('color-scheme', scheme);
      const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
      handles.push(handle);
      const services = createTestServices({
        api: handle.client,
        apiHandle: handle,
        platform: createFakePlatform(),
        queryClient: createTestQueryClient(),
      });
      await render(
        <TestProviders services={services}>
          <ProgressList projectId={SAMPLE_PROJECT_ID} />
        </TestProviders>,
      );
    };
    const lane = (id: string): HTMLElement => {
      const found = document.querySelector<HTMLElement>(`[data-ui="progress-lane"][data-lane-id="${id}"]`);
      if (found === null) throw new Error(`no lane ${id}`);
      return found;
    };

    it('populated: the counts, the quiet lane in words, what is blocked and the open questions', async () => {
      await draw({ global: 'populated', endpoints: {} });
      await expect.element(page.getByRole('region', { name: copy.title })).toBeVisible();
      // The counts are the plan's: 6 of 11 done, 5 left, 3 blocked, per wave and per phase.
      await expect.element(page.getByText('6 of 11 lines done')).toBeVisible();
      expect(document.body.textContent).toContain('5 left, 3 blocked');
      expect(document.querySelectorAll('[data-ui="progress-group"]')).toHaveLength(6);
      expect(document.querySelector('[data-ui="progress-group"][data-key="W3"]')?.textContent).toContain(
        '2 done, 3 left, 3 blocked',
      );
      // The quiet lane says so in words and a badge; the live one does not.
      expect(lane('lane-budget').dataset['quiet']).toBe('true');
      expect(lane('lane-budget').textContent).toContain(copy.lanes.quiet);
      expect(lane('lane-budget').textContent).toContain('Nothing seen for over 20 minutes.');
      expect(lane('lane-budget').textContent).toContain('47 min ago');
      expect(lane('lane-board').dataset['quiet']).toBe('false');
      expect(lane('lane-board').textContent).not.toContain(copy.lanes.quiet);
      expect(lane('lane-board').textContent).toContain('Now: edit_file: server/features/progress/board.ts');
      // Each blocked line says what it waits on, by kind.
      const blocked = (id: string) => document.querySelector(`[data-ui="progress-blocked-line"][data-line-id="${id}"]`);
      expect(blocked('A2b.16')?.textContent).toContain(copy.kind.question);
      expect(blocked('A2b.17')?.textContent).toContain(copy.kind.machine);
      expect(blocked('A2b.17')?.textContent).toContain(copy.state.offline);
      expect(blocked('A3.20')?.textContent).toContain(copy.kind.lane);
      // The open question: recommendation and the lines it moves.
      const question = document.querySelector(`[data-ui="progress-question"][data-question-id="${MOCK_QUESTION_ID}"]`);
      expect(question?.textContent).toContain('Recommended: Balanced');
      expect(question?.textContent).toContain('Answering moves: A2b.16');
      // Layout: nothing sideways; waves and phases beside each other on a desktop, stacked on a phone.
      await noSideways();
      const sections = [...document.querySelectorAll<HTMLElement>('[data-ui="progress-board"] > div > section')];
      expect(sections).toHaveLength(2);
      const waves = sections[0]?.getBoundingClientRect();
      const phases = sections[1]?.getBoundingClientRect();
      if (waves === undefined || phases === undefined) throw new Error('no wave and phase sections');
      if (stacked) expect(phases.top).toBeGreaterThanOrEqual(waves.bottom - 1);
      else expect(phases.left).toBeGreaterThanOrEqual(waves.right - 1);
      for (const item of document.querySelectorAll('[data-ui="progress-board"] li')) {
        expect(item.getBoundingClientRect().right).toBeLessThanOrEqual(width + 1);
      }
      // The scheme really is the one asked for, and the text on its backdrop keeps AA contrast.
      const page_ = document.createElement('div');
      page_.style.background = 'var(--cc-color-bg)';
      document.body.append(page_);
      const bg = luminance(rgbaOf(getComputedStyle(page_).backgroundColor));
      page_.remove();
      expect(scheme === 'dark' ? bg < 0.25 : bg > 0.5).toBe(true);
      const texts = [lane('lane-budget').querySelector('p, span'), question?.querySelector('p') ?? null];
      for (const element of texts) {
        if (element === null) throw new Error('no text to measure');
        expect(contrastOf(element)).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('answering a question writes through the page: it leaves the list and its line leaves the blocked ones', async () => {
      await draw({ global: 'populated', endpoints: {} });
      await expect.element(page.getByText('Which check preset is the default for a new project?')).toBeVisible();
      expect(document.querySelector('[data-line-id="A2b.16"][data-ui="progress-blocked-line"]')).not.toBeNull();
      await userEvent.click(page.getByRole('button', { name: copy.questions.submit }).first());
      await expect.poll(() => document.querySelector(`[data-question-id="${MOCK_QUESTION_ID}"]`)).toBeNull();
      await expect
        .poll(() => document.querySelector('[data-ui="progress-blocked-line"][data-line-id="A2b.16"]'))
        .toBeNull();
      // Another line and the other question are untouched.
      expect(document.querySelector('[data-ui="progress-blocked-line"][data-line-id="A2b.17"]')).not.toBeNull();
      expect(document.querySelector('[data-question-id="batch-1-q2"]')).not.toBeNull();
      await noSideways();
    });

    it('loading, error with Retry, and empty each draw their own state', async () => {
      await draw({ global: null, endpoints: { getCodeProgress: { variant: 'loading' } } });
      await expect.element(page.getByRole('region', { name: copy.regionLabel })).toHaveAttribute('aria-busy', 'true');
      await cleanup();
      await draw({ global: null, endpoints: { getCodeProgress: { variant: 'error' } } });
      await expect.element(page.getByText(copy.errorTitle).first()).toBeVisible();
      await expect.element(page.getByRole('button', { name: /retry|try again/i })).toBeVisible();
      await cleanup();
      await draw({ global: null, endpoints: { getCodeProgress: { variant: 'empty' } } });
      await expect.element(page.getByText(copy.empty.title)).toBeVisible();
      await noSideways();
    });

    it('negative control: a lane that is not quiet carries no Quiet badge, and a quiet one does', async () => {
      await page.viewport(width, height);
      document.documentElement.style.setProperty('color-scheme', scheme);
      const board = generateProgressBoard();
      const calm = { ...board, lanes: board.lanes.map((entry) => ({ ...entry, quiet: false })) };
      const noop = () => undefined;
      const props = (b: typeof board) => ({
        view: { plans: [b.plan], board: b },
        answering: null,
        onSelectPlan: noop,
        onAnswer: noop,
      });
      const calmDraw = await render(<Progress {...props(calm)} />);
      expect(document.body.textContent).not.toContain(copy.lanes.quiet);
      await calmDraw.unmount();
      await render(<Progress {...props(board)} />);
      expect(document.body.textContent).toContain(copy.lanes.quiet);
    });
  },
);
