import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { Button } from '../../Button/Button.tsx';
import { VoiceStage } from './VoiceStage.tsx';

afterEach(cleanup);

describe('VoiceStage', () => {
  it('composes the status, the transcript and the slots in a full-screen dialog; End ends', async () => {
    const onEnd = vi.fn();
    render(
      <VoiceStage
        open
        onEnd={onEnd}
        title={t('gallery.voiceMode.voiceStage.title')}
        activity="listening"
        hint={t('gallery.voiceMode.voiceStage.hint')}
        turns={[{ id: 'u', speaker: 'user', text: t('gallery.voiceMode.voiceTranscript.user1') }]}
        transcriptLabel={t('gallery.voiceMode.voiceStage.transcript')}
        controls={<Button>{t('gallery.voiceMode.pushToTalkButton.label')}</Button>}
        playback={<span>{t('ui.voice.playback')}</span>}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: t('gallery.voiceMode.voiceStage.title') });
    expect(within(dialog).getByText(t('ui.voice.activity.listening'))).toBeInTheDocument();
    expect(
      within(dialog).getByRole('region', { name: t('gallery.voiceMode.voiceStage.transcript') }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: t('gallery.voiceMode.pushToTalkButton.label') }),
    ).toBeInTheDocument();
    const ends = within(dialog).getAllByRole('button', { name: t('ui.voice.end') });
    // The footer's End and the header's Close (named End too).
    expect(ends).toHaveLength(2);
    await userEvent.click(ends[0] as HTMLElement);
    expect(onEnd).toHaveBeenCalledTimes(1);
    await userEvent.keyboard('{Escape}');
    expect(onEnd).toHaveBeenCalledTimes(2);
  });
});
