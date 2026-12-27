import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { resetAnnouncerForTests, subscribeAnnouncements } from '../../Announcer/store.ts';
import type { VoiceTranscriptTurn } from '../../types.ts';
import { VoiceTranscript } from './VoiceTranscript.tsx';

afterEach(cleanup);

const LABEL = t('gallery.voiceMode.voiceTranscript.label');
const USER = t('gallery.voiceMode.voiceTranscript.user1');
const REPLY = t('gallery.voiceMode.voiceTranscript.assistant1');

describe('VoiceTranscript', () => {
  it('is a focusable region of turns, each with who spoke', () => {
    const turns: VoiceTranscriptTurn[] = [
      { id: 'u', speaker: 'user', text: USER },
      { id: 'a', speaker: 'assistant', text: REPLY, interrupted: true },
    ];
    render(<VoiceTranscript label={LABEL} turns={turns} />);
    const region = screen.getByRole('region', { name: LABEL });
    expect(region).toHaveAttribute('tabindex', '0');
    const items = within(region).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent(t('ui.voice.you'));
    expect(items[1]).toHaveTextContent(t('ui.voice.assistant'));
    expect(items[1]).toHaveTextContent(t('ui.voice.interrupted'));
  });

  it('shows the empty line without turns', () => {
    render(<VoiceTranscript label={LABEL} turns={[]} empty={t('gallery.voiceMode.voiceTranscript.empty')} />);
    expect(screen.getByText(t('gallery.voiceMode.voiceTranscript.empty'))).toBeInTheDocument();
  });

  it('announces an assistant turn once it has finished, never while it streams, never the user', () => {
    resetAnnouncerForTests();
    const listener = vi.fn();
    const off = subscribeAnnouncements(listener);
    const { rerender } = render(
      <VoiceTranscript
        label={LABEL}
        turns={[
          { id: 'u', speaker: 'user', text: USER },
          { id: 'a', speaker: 'assistant', text: REPLY, streaming: true },
        ]}
      />,
    );
    expect(listener).not.toHaveBeenCalled();
    const done: VoiceTranscriptTurn[] = [
      { id: 'u', speaker: 'user', text: USER },
      { id: 'a', speaker: 'assistant', text: REPLY },
    ];
    act(() => {
      rerender(<VoiceTranscript label={LABEL} turns={done} />);
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ message: t('ui.voice.said', { name: t('ui.voice.assistant'), text: REPLY }) }),
    );
    act(() => {
      rerender(<VoiceTranscript label={LABEL} turns={[...done]} />);
    });
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });
});
