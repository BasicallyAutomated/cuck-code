/**
 * Backlog phone-steps-actionable: at 360 × 740 the cards that replace a phone's one-line steps (a review hunk, a
 * hand-back, a plan step; PhoneStepCards.tsx) keep every button a touch target tall (44 px), fit the width (a long
 * hunk line scrolls inside the card, the page never scrolls sideways) and show the hunk's lines. Real stylesheets.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import type { HandBackPart, ReviewHunkPart } from '../../../src/api/contract/index.ts';
import { PhoneStepCard, type PhoneStepCardsHost } from '../../../src/features/code/views/phone/PhoneStepCards.tsx';
import { createFakeLayoutController, createTestServices, TestProviders } from '../../unit/shell/harness.tsx';
import { MemoryRouter } from 'react-router';

afterEach(async () => {
  await cleanup();
});

const iso = '2026-12-09T10:00:00.000Z';
const long = `+${'const veryLongIdentifierName = anotherVeryLongFunctionCall(argumentOne, argumentTwo);'.repeat(3)}`;
const hunk: ReviewHunkPart = {
  type: 'review_hunk',
  id: 'h1',
  path: 'src/a.ts',
  hunk: { oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: [' keep', '-old', long] },
  by: 'person',
  verdict: 'pending',
  comment: null,
};
const handBack: HandBackPart = {
  type: 'hand_back',
  id: 'hb1',
  kind: 'run',
  command: 'pnpm install --frozen-lockfile --ignore-scripts --reporter=append-only',
  cwd: null,
  sessionId: 's1',
  refusal: null,
  argsHash: 'abc',
  status: 'offered',
  result: null,
  createdAt: iso,
  ranAt: null,
};
const host: PhoneStepCardsHost = {
  edits: [
    {
      type: 'file_edit',
      id: 'e1',
      path: 'src/a.ts',
      action: 'modify',
      baseHash: null,
      hunks: [],
      status: 'pending',
      summary: 'Edit a',
      resultHash: null,
    },
  ],
  busyIds: new Set(),
  onReview: vi.fn(),
  onOpenPlan: vi.fn(),
};

describe('the step cards at 360 × 740', () => {
  it('keep every button 44 px tall and never scroll the page sideways', async () => {
    await page.viewport(360, 740);
    await render(
      <TestProviders services={createTestServices()} layout={createFakeLayoutController('compact')}>
        <MemoryRouter>
          <PhoneStepCard part={hunk} host={host} />
          <PhoneStepCard part={handBack} host={host} />
          <PhoneStepCard
            part={{
              type: 'plan_step',
              id: 'ps1',
              planId: 'p',
              stepId: '1',
              title: 'Split the parser',
              status: 'pending',
              files: ['src/parser.ts'],
              laneId: null,
            }}
            host={host}
          />
        </MemoryRouter>
      </TestProviders>,
    );
    await expect
      .poll(() => document.querySelectorAll('[data-ui="phone-review-hunk"] button').length)
      .toBeGreaterThan(1);
    const buttons = [...document.querySelectorAll<HTMLElement>('[data-ui^="phone-"] button')];
    expect(buttons.length).toBeGreaterThanOrEqual(5);
    for (const button of buttons) {
      expect(button.getBoundingClientRect().height, button.textContent).toBeGreaterThanOrEqual(43.5);
    }
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
    const lines = document.querySelector<HTMLElement>('[data-ui="phone-review-hunk"] pre');
    expect(lines?.textContent).toContain('veryLongIdentifierName');
    expect(lines === null ? 0 : lines.scrollWidth).toBeGreaterThan(lines === null ? 0 : lines.clientWidth);
  });
});
