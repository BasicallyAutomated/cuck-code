import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandPart } from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import { resetAnnouncerForTests } from '../../Announcer/store.ts';
import { CommandCard } from './CommandCard.tsx';

beforeEach(resetAnnouncerForTests);
afterEach(cleanup);

const COMMAND = 'pnpm test';

function command(status: CommandPart['status'], patch: Partial<CommandPart> = {}): CommandPart {
  return {
    type: 'command',
    id: 'cmd-1',
    command: COMMAND,
    cwd: '.',
    streamId: 'stream-1',
    status,
    exitCode: null,
    output: '',
    durationMs: null,
    ...patch,
  };
}

const cardName = t('ui.code.parts.cardName', { kind: t('ui.code.parts.kind.command'), subject: COMMAND });
const statusOf = (card: HTMLElement): string | null =>
  card.querySelector('[data-ui="part-card-header"] [data-ui="status"]')?.textContent ?? null;
const outputName = t('ui.code.parts.command.output', { command: COMMAND });

describe('CommandCard', () => {
  it('while running: its status, where it runs, the live output, and Stop sends the stop action', async () => {
    const onAction = vi.fn();
    render(
      <CommandCard part={command('running', { output: 'old tail' })} output={'live line\n'} onAction={onAction} />,
    );
    const card = screen.getByRole('group', { name: cardName });
    expect(statusOf(card)).toBe(t('ui.code.parts.command.status.running'));
    expect(within(card).getByText(t('ui.code.parts.command.cwd', { cwd: '.' }))).toBeInTheDocument();
    // The live output wins over the part's own tail.
    const log = within(card).getByRole('region', { name: outputName });
    expect(log).toHaveTextContent('live line');
    expect(log).not.toHaveTextContent('old tail');
    await userEvent.setup().click(within(card).getByRole('button', { name: t('ui.code.parts.command.stop') }));
    expect(onAction).toHaveBeenCalledWith({ kind: 'stop' });
  });

  it('once it ended: the exit code, how long it took and its output tail; no Stop', () => {
    render(
      <CommandCard part={command('failed', { exitCode: 1, durationMs: 1840, output: 'FAIL src/math.test.ts' })} />,
    );
    const card = screen.getByRole('group', { name: cardName });
    expect(statusOf(card)).toBe(t('ui.code.parts.command.status.failed'));
    expect(within(card).getByText(t('ui.code.parts.command.exitCode', { code: '1' }))).toBeInTheDocument();
    expect(within(card).getByRole('region', { name: outputName })).toHaveTextContent('FAIL src/math.test.ts');
    expect(within(card).queryByRole('button', { name: t('ui.code.parts.command.stop') })).toBeNull();
  });

  it('read-only while running: no Stop without an action sink; Stop waits while busy', () => {
    const { rerender } = render(<CommandCard part={command('running')} />);
    expect(screen.queryByRole('button', { name: t('ui.code.parts.command.stop') })).toBeNull();
    rerender(<CommandCard part={command('running')} onAction={vi.fn()} busy />);
    const stop = screen.getByRole('button', { name: t('ui.code.parts.command.stop') });
    expect(stop).toHaveAttribute('aria-busy', 'true');
  });

  it('waiting for permission: the status in words and no output region yet', () => {
    render(<CommandCard part={command('pending')} onAction={vi.fn()} />);
    const card = screen.getByRole('group', { name: cardName });
    expect(statusOf(card)).toBe(t('ui.code.parts.command.status.pending'));
    expect(within(card).queryByRole('region')).toBeNull();
    expect(within(card).queryByRole('button')).toBeNull();
  });
});
