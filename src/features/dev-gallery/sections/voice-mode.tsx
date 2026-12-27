/**
 * The "Voice mode" gallery section, made by pnpm new:component --section voice-mode: the parts of voice mode
 * (VoiceSwell, VoiceStatus, VoiceTranscript, PushToTalkButton, SpeechControls) and the surfaces that hold them
 * (CoverSurface, VoiceStage), which open on a button so the section's screenshot stays the page. The swell's level is a
 * slow pretend voice.
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  Button,
  CoverSurface,
  Inline,
  PushToTalkButton,
  SegmentedControl,
  SpeechControls,
  Stack,
  Text,
  VoiceStage,
  VoiceStatus,
  VoiceSwell,
  VoiceTranscript,
  type VoiceTranscriptTurn,
} from '@cuckcode/ui';

/** A steady pretend level: what a screenshot sees is the same every run. */
const STEADY = (): number => 0.6;

/** A pretend voice: rises and falls about twice a second. */
const voiceLevel = (): number => 0.35 + 0.35 * Math.abs(Math.sin(performance.now() / 320));

const TURNS: readonly VoiceTranscriptTurn[] = [
  { id: 'u1', speaker: 'user', text: t('gallery.voiceMode.voiceTranscript.user1') },
  { id: 'a1', speaker: 'assistant', text: t('gallery.voiceMode.voiceTranscript.assistant1') },
  { id: 'u2', speaker: 'user', text: t('gallery.voiceMode.voiceTranscript.user2') },
  { id: 'a2', speaker: 'assistant', text: t('gallery.voiceMode.voiceTranscript.assistant2'), streaming: true },
];

const INTERRUPTED: readonly VoiceTranscriptTurn[] = [
  { id: 'cut', speaker: 'assistant', text: t('gallery.voiceMode.voiceTranscript.assistant2'), interrupted: true },
];

const VOICES = [
  {
    id: 'breeze',
    label: t('gallery.voiceMode.speechControls.voiceName', { name: t('gallery.voiceMode.speechControls.voiceA') }),
  },
  {
    id: 'harbour',
    label: t('gallery.voiceMode.speechControls.voiceName', { name: t('gallery.voiceMode.speechControls.voiceB') }),
  },
];

function CoverDemo() {
  const [tone, setTone] = useState<'calm' | 'stage' | null>(null);
  return (
    <Inline gap="2" wrap>
      <Button
        variant="secondary"
        onClick={() => {
          setTone('calm');
        }}
      >
        {t('gallery.voiceMode.coverSurface.openCalm')}
      </Button>
      <Button
        variant="secondary"
        onClick={() => {
          setTone('stage');
        }}
      >
        {t('gallery.voiceMode.coverSurface.openStage')}
      </Button>
      <CoverSurface
        open={tone !== null}
        onOpenChange={(open) => {
          if (!open) setTone(null);
        }}
        title={t('gallery.voiceMode.coverSurface.title')}
        detail={t('gallery.voiceMode.coverSurface.detail')}
        tone={tone ?? 'calm'}
        footer={
          <Button
            variant="primary"
            onClick={() => {
              setTone(null);
            }}
          >
            {t('gallery.voiceMode.coverSurface.done')}
          </Button>
        }
      >
        <Text>{t('gallery.voiceMode.coverSurface.body')}</Text>
      </CoverSurface>
    </Inline>
  );
}

function PushToTalkDemo() {
  const [held, setHeld] = useState(false);
  return (
    <Inline gap="4" align="center" wrap>
      <PushToTalkButton
        label={t('gallery.voiceMode.pushToTalkButton.label')}
        activeLabel={t('gallery.voiceMode.pushToTalkButton.activeLabel')}
        active={held}
        level={voiceLevel}
        onPressStart={() => {
          setHeld(true);
        }}
        onPressEnd={() => {
          setHeld(false);
        }}
      />
      <PushToTalkButton
        label={t('gallery.voiceMode.pushToTalkButton.label')}
        activeLabel={t('gallery.voiceMode.pushToTalkButton.activeLabel')}
        active
        onPressStart={() => undefined}
        onPressEnd={() => undefined}
      />
    </Inline>
  );
}

function SpeechControlsDemo() {
  const [paused, setPaused] = useState(false);
  const [rate, setRate] = useState(1);
  const [voice, setVoice] = useState('breeze');
  return (
    <Stack gap="3">
      <SpeechControls
        paused={paused}
        onPausedChange={setPaused}
        rate={rate}
        onRateChange={setRate}
        voices={VOICES}
        voice={voice}
        onVoiceChange={setVoice}
      />
      <SpeechControls paused onPausedChange={() => undefined} rate={1.25} onRateChange={() => undefined} />
    </Stack>
  );
}

function VoiceStageDemo() {
  const [open, setOpen] = useState(false);
  const [held, setHeld] = useState(false);
  const [mode, setMode] = useState<'push' | 'handsFree'>('push');
  const [paused, setPaused] = useState(false);
  const [rate, setRate] = useState(1);
  return (
    <>
      <Button
        variant="secondary"
        icon="voiceMode"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('gallery.voiceMode.voiceStage.open')}
      </Button>
      <VoiceStage
        open={open}
        onEnd={() => {
          setOpen(false);
        }}
        title={t('gallery.voiceMode.voiceStage.title')}
        activity={held ? 'hearing' : 'speaking'}
        level={voiceLevel}
        hint={t('gallery.voiceMode.voiceStage.hint')}
        turns={TURNS}
        transcriptLabel={t('gallery.voiceMode.voiceStage.transcript')}
        transcriptEmpty={t('gallery.voiceMode.voiceStage.empty')}
        controls={
          <>
            <SegmentedControl
              label={t('gallery.voiceMode.voiceStage.mode')}
              value={mode}
              options={[
                { value: 'push', label: t('gallery.voiceMode.voiceStage.push') },
                { value: 'handsFree', label: t('gallery.voiceMode.voiceStage.handsFree') },
              ]}
              onChange={setMode}
            />
            <PushToTalkButton
              label={t('gallery.voiceMode.pushToTalkButton.label')}
              activeLabel={t('gallery.voiceMode.pushToTalkButton.activeLabel')}
              active={held}
              level={voiceLevel}
              onPressStart={() => {
                setHeld(true);
              }}
              onPressEnd={() => {
                setHeld(false);
              }}
            />
          </>
        }
        playback={<SpeechControls paused={paused} onPausedChange={setPaused} rate={rate} onRateChange={setRate} />}
      />
    </>
  );
}

export function VoiceModeSection() {
  return (
    <GallerySection name="voice-mode" title={t('gallery.voiceMode.title')}>
      <Specimen caption={t('gallery.voiceMode.voiceSwell.caption')}>
        <Stack gap="4">
          <VoiceSwell activity="speaking" level={STEADY} />
          <VoiceSwell activity="thinking" size="md" />
          <VoiceSwell activity="idle" size="md" />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.voiceMode.voiceStatus.caption')}>
        <Stack gap="4">
          <VoiceStatus activity="listening" hint={t('gallery.voiceMode.voiceStatus.hint')} />
          <VoiceStatus activity="thinking" />
          <VoiceStatus activity="paused" label={t('gallery.voiceMode.voiceStatus.override')} />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.voiceMode.voiceTranscript.caption')}>
        <Stack gap="4">
          <VoiceTranscript label={t('gallery.voiceMode.voiceTranscript.label')} turns={TURNS} />
          <VoiceTranscript label={t('gallery.voiceMode.voiceTranscript.label')} turns={INTERRUPTED} />
          <VoiceTranscript
            label={t('gallery.voiceMode.voiceTranscript.label')}
            turns={[]}
            empty={t('gallery.voiceMode.voiceTranscript.empty')}
          />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.voiceMode.pushToTalkButton.caption')}>
        <PushToTalkDemo />
      </Specimen>
      <Specimen caption={t('gallery.voiceMode.speechControls.caption')}>
        <SpeechControlsDemo />
      </Specimen>
      <Specimen caption={t('gallery.voiceMode.coverSurface.caption')}>
        <CoverDemo />
      </Specimen>
      <Specimen caption={t('gallery.voiceMode.voiceStage.caption')}>
        <VoiceStageDemo />
      </Specimen>
      {/* @gen:specimens:voice-mode */}
    </GallerySection>
  );
}
