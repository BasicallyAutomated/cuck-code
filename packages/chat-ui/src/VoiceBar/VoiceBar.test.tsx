import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CopyText, VoiceBarPhase } from '@cuckcode/ui/internal/types.ts';
import { t } from '../../../../src/copy/index.ts';
import { VoiceBar } from './VoiceBar.tsx';

afterEach(cleanup);

function bar(phase: VoiceBarPhase, extra: { problem?: CopyText; readAloud?: boolean } = {}) {
  const handlers = {
    onSend: vi.fn(),
    onCancel: vi.fn(),
    onTalk: vi.fn(),
    onStopReading: vi.fn(),
    onClose: vi.fn(),
    onReadAloud: vi.fn(),
  };
  render(
    <VoiceBar
      phase={phase}
      label={t('code.voice.bar')}
      status={t(`code.voice.status.${phase}`)}
      problem={extra.problem ?? null}
      startedAt={Date.now()}
      level={() => 0.4}
      sendLabel={t('code.voice.send')}
      onSend={handlers.onSend}
      cancelLabel={t('code.voice.cancel')}
      onCancel={handlers.onCancel}
      talkLabel={t('code.voice.talk')}
      onTalk={handlers.onTalk}
      stopReadingLabel={t('code.voice.stopReading')}
      onStopReading={handlers.onStopReading}
      {...(extra.readAloud === undefined
        ? {}
        : { readAloud: { label: t('code.voice.readAloud'), on: extra.readAloud, onChange: handlers.onReadAloud } })}
      closeLabel={t('code.voice.close')}
      onClose={handlers.onClose}
    />,
  );
  return handlers;
}

describe('VoiceBar', () => {
  it('while listening: the status, the clock, Cancel and Send', async () => {
    const handlers = bar('listening');
    expect(screen.getByRole('group', { name: t('code.voice.bar') })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(t('code.voice.status.listening'));
    expect(screen.getByText('0:00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('code.voice.send') }));
    expect(handlers.onSend).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole('button', { name: t('code.voice.cancel') }));
    expect(handlers.onCancel).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: t('code.voice.talk') })).toBeNull();
  });

  it('between turns: Talk, the read-aloud toggle as a pressed button, and Close', async () => {
    const handlers = bar('ready', { readAloud: false });
    await userEvent.click(screen.getByRole('button', { name: t('code.voice.talk') }));
    expect(handlers.onTalk).toHaveBeenCalledOnce();
    const toggle = screen.getByRole('button', { name: t('code.voice.readAloud') });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(toggle);
    expect(handlers.onReadAloud).toHaveBeenCalledWith(true);
    await userEvent.click(screen.getByRole('button', { name: t('code.voice.close') }));
    expect(handlers.onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: t('code.voice.send') })).toBeNull();
  });

  it('a problem shows in place of the status, and Talk stays to try again', () => {
    bar('ready', { problem: t('code.voice.problem.refused') });
    expect(screen.getByRole('status')).toHaveTextContent(t('code.voice.problem.refused'));
    expect(screen.getByRole('button', { name: t('code.voice.talk') })).toBeEnabled();
  });

  it('while a reply is read: Stop reading; no read-aloud toggle where the device cannot speak', async () => {
    const handlers = bar('speaking');
    await userEvent.click(screen.getByRole('button', { name: t('code.voice.stopReading') }));
    expect(handlers.onStopReading).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: t('code.voice.readAloud') })).toBeNull();
  });
});
