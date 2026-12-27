/**
 * HandBackCard (A2.42): a refused command offered back names its rule, shows the exact command, and offers Run and
 * Copy in one row; Run hands the host exactly the part (its command and hash); Copy puts exactly the command on the
 * clipboard (the UiProvider host's one clipboard path); after it ran, one line and no Run.
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { UiHostContext } from '@cuckcode/ui/internal/UiProvider/host.ts';
import type { UiHost } from '@cuckcode/ui/internal/types.ts';
import { HandBackCard, type HandBackCardPart } from './HandBackCard.tsx';

afterEach(cleanup);

const PART: HandBackCardPart = {
  type: 'hand_back',
  id: 'hb-1',
  kind: 'run',
  command: 'pnpm test -- --run',
  cwd: null,
  sessionId: 's-1',
  refusal: { ruleId: 'mode.plan', rule: 'Plan reads and plans; it changes nothing except the plan.' },
  argsHash: '3931baab2ec8246b5476fd076bf92e042964324dbb051d5345c3d601b267efe4',
  status: 'offered',
  result: null,
  createdAt: '2026-11-16T09:00:00.000Z',
  ranAt: null,
};

function draw(part: HandBackCardPart, onRun: ((part: HandBackCardPart) => void) | null) {
  const copied: string[] = [];
  const host: UiHost = {
    openExternal: () => Promise.resolve(true),
    copyText: (text) => {
      copied.push(text);
      return Promise.resolve(true);
    },
  };
  render(
    <UiHostContext value={host}>
      <HandBackCard part={part} onRun={onRun} />
    </UiHostContext>,
  );
  return copied;
}

describe('HandBackCard', () => {
  it('names the refusing rule and its words, and shows the exact command', () => {
    draw(PART, () => undefined);
    expect(screen.getByText(t('ui.chat.handBack.titleRun'))).toBeInTheDocument();
    expect(screen.getByText(/Refused by mode\.plan:/u)).toHaveTextContent(PART.refusal?.rule ?? '');
    expect(screen.getAllByText(PART.command).length).toBeGreaterThan(0);
    expect(screen.getByText(t('ui.chat.handBack.explain'))).toBeInTheDocument();
  });

  it('Run hands the host exactly the part; Copy puts exactly the command on the clipboard', async () => {
    const user = userEvent.setup();
    const ran: HandBackCardPart[] = [];
    const copied = draw(PART, (part) => ran.push(part));
    await user.click(screen.getByRole('button', { name: t('ui.chat.handBack.run') }));
    expect(ran).toEqual([PART]);
    await user.click(screen.getByRole('button', { name: t('ui.chat.handBack.copy') }));
    expect(copied).toEqual([PART.command]);
    expect(await screen.findByRole('button', { name: t('ui.chat.handBack.copied') })).toBeInTheDocument();
  });

  it('without a host that can run it, offers Copy only and says so', () => {
    draw(PART, null);
    expect(screen.queryByRole('button', { name: t('ui.chat.handBack.run') })).toBeNull();
    expect(screen.getByRole('button', { name: t('ui.chat.handBack.copy') })).toBeInTheDocument();
    expect(screen.getByText(t('ui.chat.handBack.copyOnly'))).toBeInTheDocument();
  });

  it('after it ran: one line, approved once, and no Run', () => {
    draw(
      { ...PART, status: 'succeeded', result: { exitCode: 0, output: 'ok\n', durationMs: 5 }, ranAt: PART.createdAt },
      () => undefined,
    );
    expect(screen.getByText(t('ui.chat.handBack.ran'))).toBeInTheDocument();
    expect(screen.getByText(t('ui.chat.handBack.once'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('ui.chat.handBack.run') })).toBeNull();
  });
});
