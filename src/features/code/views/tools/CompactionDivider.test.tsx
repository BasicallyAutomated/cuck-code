/**
 * The compaction divider is drawn from the session's history on both layouts: the desk's divider after a reply
 * (`compactionsOf`) and the phone's timeline entry (`timelineOf` + ProgressTimeline's `renderCompaction`).
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ProgressTimeline, timelineOf } from '@cuckcode/chat-ui';
import type { Message } from '../../../../api/contract/index.ts';
import { t } from '../../../../copy/index.ts';
import { TestProviders, createTestServices } from '../../../../../tests/unit/shell/harness.tsx';
import { compactionsOf } from '../../state/agent.ts';
import { CompactionDivider } from './CompactionDivider.tsx';

afterEach(cleanup);

const at = '2026-11-24T12:00:00.000Z';
const reply: Message = {
  id: 'r1',
  conversationId: 's',
  role: 'assistant',
  content: 'done',
  status: 'complete',
  position: 2,
  createdAt: at,
  parts: [
    { type: 'compaction', at, tokensBefore: 12000, tokensAfter: 3000, focus: 'the API', trigger: 'manual' },
    { type: 'compaction', at, tokensBefore: null, tokensAfter: null, focus: null, trigger: 'automatic' },
  ],
};

const wrap = (node: React.ReactNode) => <TestProviders services={createTestServices()}>{node}</TestProviders>;

describe('the compaction divider from history', () => {
  it('desktop: one divider per compaction part, with the counts, the focus and the plain wording', () => {
    render(
      wrap(
        <>
          {compactionsOf(reply).map((part, index) => (
            <CompactionDivider key={index} part={part} />
          ))}
        </>,
      ),
    );
    expect(screen.getAllByRole('separator')).toHaveLength(2);
    expect(
      screen.getByText(new RegExp(t('code.agent.options.compactDivider', { before: '12.0k', after: '3.0k' }))),
    ).toBeTruthy();
    expect(
      screen.getByText(new RegExp(t('code.agent.options.compactDividerFocus', { focus: 'the API' }))),
    ).toBeTruthy();
    expect(screen.getByText(t('code.agent.options.compactDividerPlain'))).toBeTruthy();
  });

  it('phone: the timeline carries the compaction entries and draws them', () => {
    const entries = timelineOf([reply]);
    expect(entries.filter((entry) => entry.kind === 'compaction')).toHaveLength(2);
    render(
      wrap(
        <ProgressTimeline
          entries={entries}
          onAction={() => undefined}
          renderCompaction={(entry) => <CompactionDivider part={entry.part} />}
        />,
      ),
    );
    expect(screen.getAllByRole('separator')).toHaveLength(2);
    expect(screen.getByText(t('code.agent.options.compactDividerPlain'))).toBeTruthy();
  });

  it("Claude Code's own compaction says so, with the numbers it reported (and only the size before when it gave no after)", () => {
    const part = (tokensAfter: number | null) =>
      ({
        type: 'compaction',
        at,
        tokensBefore: 539_000,
        tokensAfter,
        focus: null,
        trigger: 'automatic',
        engine: 'claude-code',
      }) as const;
    render(
      wrap(
        <>
          <CompactionDivider part={part(41_000)} />
          <CompactionDivider part={part(null)} />
        </>,
      ),
    );
    const both = t('code.agent.options.compactDividerClaudeCode', { before: '539.0k', after: '41.0k' });
    expect(screen.getByText(both)).toBeTruthy();
    expect(screen.getByText(t('code.agent.options.compactDividerClaudeCodeBefore', { before: '539.0k' }))).toBeTruthy();
    // Never drawn as this app's own estimate.
    expect(screen.queryByText(t('code.agent.options.compactDivider', { before: '539.0k', after: '41.0k' }))).toBeNull();
  });
});
