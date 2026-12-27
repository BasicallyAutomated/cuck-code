/**
 * The chat kit (packages/chat-ui/src): message frames in an assistant and a messenger conversation, dividers, typing,
 * reactions and the emoji picker, mentions, quotes, threads, delivery, and audio. Fixed dates and a fixed "now" keep
 * the screenshots stable; the audio is a short tone made here (blob: URL), and the recorder records a pretend
 * microphone.
 */
import { useMemo, useRef, useState } from 'react';
import { t } from '../../../copy/index.ts';
import {
  Box,
  Grid,
  Inline,
  MediaTransport,
  MentionSuggest,
  Stack,
  SuggestionPopup,
  Text,
  TextArea,
  VideoPlayer,
  applyMention,
  findMentionQuery,
  useCaretAnchor,
  useMentionSuggest,
  useSuggestionList,
  type ChatPerson,
  type MentionCandidate,
  type MentionQuery,
  type PromptCandidate,
  type MessageGroupItem,
  type ReactionData,
  type VoiceRecorderAdapter,
  type VoiceRecording,
} from '@cuckcode/ui';
import {
  AppCard,
  AudioPlayer,
  ContextMeter,
  DaySeparator,
  DeliveryStatus,
  EmojiPicker,
  MessageFrame,
  MessageGroup,
  PromptSuggest,
  QuotedMessage,
  ReactionBar,
  ReplyPreview,
  EditingBar,
  VoiceBar,
  ThreadSummaryChip,
  TypingIndicator,
  UnreadDivider,
  VoiceRecorder,
  applyPrompt,
  findSlashQuery,
  usePromptSuggest,
  type SlashQuery,
} from '@cuckcode/chat-ui';
import { SAMPLE_VIDEO } from '../../../mocks/sample-video.ts';
import { SAMPLE_CAPTIONS_VTT } from '../../../mocks/video.mock.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import { useSampleImages } from '../sample-images.ts';

/** "Now" for every relative date here, and the day the sample messages were sent. */
const NOW = new Date('2026-03-14T15:00:00');
const at = (hours: number, minutes: number, daysAgo = 0): string =>
  new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - daysAgo, hours, minutes).toISOString();

const ROBIN_NAME = t('gallery.chatKit.people.robin');
const ROBIN: MentionCandidate = { id: 'p-robin', name: ROBIN_NAME, handle: t('gallery.chatKit.handles.robin') };
const SAM: MentionCandidate = {
  id: 'p-sam',
  name: t('gallery.chatKit.people.sam'),
  handle: t('gallery.chatKit.handles.sam'),
};
const ADA: MentionCandidate = {
  id: 'p-ada',
  name: t('gallery.chatKit.people.ada'),
  handle: t('gallery.chatKit.handles.ada'),
};
const KAI: MentionCandidate = {
  id: 'p-kai',
  name: t('gallery.chatKit.people.kai'),
  handle: t('gallery.chatKit.handles.kai'),
};
const PEOPLE: readonly MentionCandidate[] = [ROBIN, SAM, ADA, KAI];
const READERS: readonly ChatPerson[] = [ROBIN, SAM, ADA, KAI];

const REACTIONS: readonly ReactionData[] = [
  { emoji: '👍', count: 3, reactedByMe: true, reactors: [ROBIN.name, SAM.name] },
  { emoji: '🎉', count: 1, reactedByMe: false, reactors: [ADA.name] },
  { emoji: '👀', count: 2, reactedByMe: false },
];

interface SampleMessage extends MessageGroupItem {
  readonly text: string;
  readonly incoming: boolean;
}

const MESSENGER: readonly SampleMessage[] = [
  { id: 'm1', authorId: ROBIN.id, time: at(9, 2), incoming: true, text: t('gallery.chatKit.messages.morning') },
  { id: 'm2', authorId: 'me', time: at(9, 4), incoming: false, text: t('gallery.chatKit.messages.shipped') },
  { id: 'm3', authorId: 'me', time: at(9, 5), incoming: false, text: t('gallery.chatKit.messages.checks') },
  { id: 'm4', authorId: ROBIN.id, time: at(9, 7), incoming: true, text: t('gallery.chatKit.messages.great') },
];

/** A short, quiet tone as a WAV file (mono, 8 kHz, 8-bit): enough to try play, seek and speed. */
function toneUrl(seconds: number): string {
  const rate = 8000;
  const samples = rate * seconds;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, 'data');
  view.setUint32(40, samples, true);
  for (let i = 0; i < samples; i++) {
    const swell = 0.5 + 0.5 * Math.sin((i / rate) * Math.PI * 0.8);
    bytes[44 + i] = 128 + Math.round(18 * swell * Math.sin((i / rate) * 2 * Math.PI * 330));
  }
  return URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
}

/** Loudness samples for the waveform: a calm swell. */
const PEAKS = Array.from(
  { length: 36 },
  (_, i) => 0.25 + 0.6 * Math.abs(Math.sin(i * 0.45)) * (0.6 + 0.4 * Math.cos(i * 0.2)),
);

/** A pretend microphone: starts after a beat, breathes a level, and hands back a short tone. */
function pretendMicrophone(): VoiceRecorderAdapter {
  let started = 0;
  return {
    start: () =>
      new Promise((resolve) => {
        setTimeout(() => {
          started = performance.now();
          resolve();
        }, 300);
      }),
    stop: () => {
      const durationMs = performance.now() - started;
      const seconds = Math.max(1, Math.round(durationMs / 1000));
      return Promise.resolve<VoiceRecording>({
        blob: new Blob([], { type: 'audio/wav' }),
        mimeType: 'audio/wav',
        durationMs: seconds * 1000,
      });
    },
    cancel: () => undefined,
    level: () => 0.35 + 0.3 * Math.sin(performance.now() / 180) + 0.15 * Math.sin(performance.now() / 47),
  };
}

const TAGS = ['launch', 'research', 'design', 'billing'] as const;

/** A "#tag" before the caret (the generic SuggestionPopup with a trigger of its own). */
function findTag(text: string, caret: number): { readonly query: string; readonly start: number } | null {
  const before = text.slice(0, caret);
  const hash = before.lastIndexOf('#');
  if (hash === -1) return null;
  const query = before.slice(hash + 1);
  if (/\s/u.test(query) || (hash > 0 && !/\s/u.test(before.charAt(hash - 1)))) return null;
  return { query, start: hash };
}

function TagDemo() {
  const [text, setText] = useState('');
  const [tag, setTag] = useState<{ readonly query: string; readonly start: number } | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const anchor = useCaretAnchor(field);
  const matches = useMemo(
    () =>
      tag === null
        ? []
        : TAGS.filter((name) => t(`gallery.chatKit.suggestionPopup.tags.${name}`).startsWith(tag.query)),
    [tag],
  );
  const close = () => {
    setTag(null);
  };
  const pick = (index: number) => {
    const name = matches[index];
    if (tag === null || name === undefined) return;
    const inserted = `#${t(`gallery.chatKit.suggestionPopup.tags.${name}`)} `;
    const caret = field.current?.selectionEnd ?? text.length;
    setText(text.slice(0, tag.start) + inserted + text.slice(caret));
    setTag(null);
  };
  const list = useSuggestionList({
    open: tag !== null,
    count: matches.length,
    resetKey: matches,
    onSelect: pick,
    onClose: close,
  });
  return (
    <>
      <TextArea
        ref={field}
        label={t('gallery.chatKit.suggestionPopup.field')}
        placeholder={t('gallery.chatKit.suggestionPopup.placeholder')}
        value={text}
        onChange={(value) => {
          setText(value);
          setTag(findTag(value, field.current?.selectionEnd ?? value.length));
        }}
        onKeyDown={list.onKeyDown}
        {...list.fieldProps}
      />
      <SuggestionPopup
        open={tag !== null}
        listId={list.listId}
        activeIndex={list.activeIndex}
        label={t('gallery.chatKit.suggestionPopup.label')}
        options={matches.map((name) => ({ id: name, content: t(`gallery.chatKit.suggestionPopup.tags.${name}`) }))}
        onSelect={pick}
        onClose={close}
        anchor={anchor}
        emptyText={t('gallery.chatKit.suggestionPopup.empty')}
      />
    </>
  );
}

const PROMPT_IDS = ['summarize', 'review', 'tone'] as const;

function PromptDemo() {
  const [text, setText] = useState('');
  const [slash, setSlash] = useState<SlashQuery | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const anchor = useCaretAnchor(field);
  const candidates = useMemo<PromptCandidate[]>(() => {
    if (slash === null) return [];
    const query = slash.query.toLowerCase();
    return PROMPT_IDS.map((id) => ({
      id,
      title: t(`gallery.chatKit.promptSuggest.prompts.${id}.title`),
      preview: t(`gallery.chatKit.promptSuggest.prompts.${id}.body`),
    })).filter((prompt) => prompt.title.toLowerCase().includes(query));
  }, [slash]);
  const close = () => {
    setSlash(null);
  };
  const pick = (candidate: PromptCandidate) => {
    if (slash === null) return;
    const next = applyPrompt(text, slash, candidate.preview);
    setText(next.text);
    setSlash(null);
    requestAnimationFrame(() => {
      field.current?.setSelectionRange(next.caret, next.caret);
    });
  };
  const suggest = usePromptSuggest({ open: slash !== null, candidates, onSelect: pick, onClose: close });
  return (
    <>
      <TextArea
        ref={field}
        label={t('gallery.chatKit.promptSuggest.field')}
        placeholder={t('gallery.chatKit.promptSuggest.placeholder')}
        value={text}
        onChange={(value) => {
          setText(value);
          setSlash(findSlashQuery(value, field.current?.selectionEnd ?? value.length));
        }}
        onKeyDown={suggest.onKeyDown}
        {...suggest.fieldProps}
      />
      <PromptSuggest
        open={slash !== null}
        candidates={candidates}
        activeIndex={suggest.activeIndex}
        listId={suggest.listId}
        onSelect={pick}
        onClose={close}
        anchor={anchor}
      />
    </>
  );
}

function MentionDemo() {
  const [text, setText] = useState('');
  const [mention, setMention] = useState<MentionQuery | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const anchor = useCaretAnchor(field);
  const candidates = useMemo(() => {
    if (mention === null) return [];
    const query = mention.query.toLowerCase();
    return PEOPLE.filter((person) => person.handle.startsWith(query) || person.name.toLowerCase().includes(query));
  }, [mention]);
  const open = mention !== null;
  const pick = (candidate: MentionCandidate) => {
    if (mention === null) return;
    const next = applyMention(text, mention, candidate.handle);
    setText(next.text);
    setMention(null);
    requestAnimationFrame(() => {
      field.current?.setSelectionRange(next.caret, next.caret);
    });
  };
  const suggest = useMentionSuggest({
    open,
    candidates,
    onSelect: pick,
    onClose: () => {
      setMention(null);
    },
  });
  return (
    <>
      <TextArea
        ref={field}
        label={t('gallery.chatKit.mentionField')}
        placeholder={t('gallery.chatKit.mentionPlaceholder')}
        value={text}
        onChange={(value) => {
          setText(value);
          setMention(findMentionQuery(value, field.current?.selectionEnd ?? value.length));
        }}
        onKeyDown={suggest.onKeyDown}
        {...suggest.fieldProps}
      />
      <MentionSuggest
        open={open}
        candidates={candidates}
        activeIndex={suggest.activeIndex}
        listId={suggest.listId}
        onSelect={pick}
        onClose={() => {
          setMention(null);
        }}
        anchor={anchor}
      />
    </>
  );
}

function ReactionsDemo() {
  const [reactions, setReactions] = useState(REACTIONS);
  const [recent, setRecent] = useState<readonly string[]>(['🙏', '🔥']);
  const toggle = (emoji: string) => {
    setReactions((current) =>
      current.flatMap((reaction) => {
        if (reaction.emoji !== emoji) return [reaction];
        const count = reaction.count + (reaction.reactedByMe ? -1 : 1);
        return count === 0 ? [] : [{ ...reaction, count, reactedByMe: !reaction.reactedByMe }];
      }),
    );
  };
  const add = (emoji: string) => {
    setRecent((current) => [emoji, ...current.filter((item) => item !== emoji)].slice(0, 8));
    if (reactions.some((reaction) => reaction.emoji === emoji)) {
      if (!reactions.some((reaction) => reaction.emoji === emoji && reaction.reactedByMe)) toggle(emoji);
      return;
    }
    setReactions((current) => [...current, { emoji, count: 1, reactedByMe: true }]);
  };
  return <ReactionBar reactions={reactions} onToggle={toggle} onAdd={add} recentEmoji={recent} />;
}

function AudioDemo() {
  const src = useMemo(() => toneUrl(12), []);
  return (
    <Stack gap="2">
      <AudioPlayer src={src} label={t('gallery.chatKit.audioLabel')} duration={12} peaks={PEAKS} />
      <AudioPlayer src={src} label={t('gallery.chatKit.audioLabel')} duration={12} />
    </Stack>
  );
}

function TransportDemo() {
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(4);
  return (
    <Box surface="sunken" radius="pill" padding="1">
      <Inline gap="2" align="center" wrap>
        <MediaTransport
          playing={playing}
          onToggle={() => {
            setPlaying(!playing);
          }}
          position={position}
          duration={12}
          onSeek={setPosition}
          rate={1}
          onRateCycle={() => undefined}
          peaks={PEAKS}
        />
      </Inline>
    </Box>
  );
}

/** The sample video as a blob: URL and its captions, made once per mount (CSP media-src: self and blob:). */
function useSampleVideo(): { readonly video: string; readonly captions: string } {
  const [urls] = useState(() => {
    const binary = atob(SAMPLE_VIDEO.base64);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return {
      video: URL.createObjectURL(new Blob([bytes], { type: SAMPLE_VIDEO.mimeType })),
      captions: URL.createObjectURL(new Blob([SAMPLE_CAPTIONS_VTT], { type: 'text/vtt' })),
    };
  });
  return urls;
}

function VideoDemo() {
  const { video, captions } = useSampleVideo();
  const [poster] = useSampleImages(1);
  return (
    <Stack gap="3">
      <VideoPlayer
        src={video}
        label={t('gallery.chatKit.videoPlayer.label')}
        duration={SAMPLE_VIDEO.durationMs / 1000}
        width={SAMPLE_VIDEO.width}
        height={SAMPLE_VIDEO.height}
        {...(poster === undefined ? {} : { poster })}
        captions={[{ src: captions, language: 'en', label: t('gallery.chatKit.videoPlayer.captionsLanguage') }]}
      />
      <VideoPlayer
        src={video}
        label={t('gallery.chatKit.videoPlayer.plainLabel')}
        duration={SAMPLE_VIDEO.durationMs / 1000}
      />
    </Stack>
  );
}

function RecorderDemo() {
  const [adapter] = useState(pretendMicrophone);
  const [recorded, setRecorded] = useState<{ readonly src: string; readonly seconds: number } | null>(null);
  return (
    <Stack gap="2">
      <VoiceRecorder
        adapter={adapter}
        onRecorded={(recording) => {
          const seconds = recording.durationMs / 1000;
          setRecorded({ src: toneUrl(seconds), seconds });
        }}
      />
      {recorded === null ? null : (
        <AudioPlayer src={recorded.src} label={t('gallery.chatKit.audioLabel')} duration={recorded.seconds} />
      )}
    </Stack>
  );
}

const noop = () => undefined;

export function ChatKitSection() {
  const you = t('gallery.chatKit.people.you');
  const assistant = t('gallery.chatKit.people.assistant');
  return (
    <GallerySection name="chat-kit" title={t('gallery.chatKit.title')}>
      <Specimen caption={t('gallery.chatKit.captions.assistant')}>
        <Box surface="bg" radius="container" padding="3">
          <Stack gap="2">
            <MessageFrame variant="user" author={you} time={at(14, 2)}>
              <Text as="p">{t('gallery.chatKit.messages.question')}</Text>
            </MessageFrame>
            <MessageFrame variant="assistant" author={assistant} time={at(14, 3)}>
              <Text as="p">{t('gallery.chatKit.messages.answer')}</Text>
            </MessageFrame>
            <MessageFrame variant="user" author={you} time={at(14, 5)}>
              <Text as="p">{t('gallery.chatKit.messages.followUp')}</Text>
            </MessageFrame>
            <MessageFrame variant="assistant" author={assistant} time={at(14, 6)} mark="accent">
              <Text as="p">{t('gallery.chatKit.messages.latest')}</Text>
            </MessageFrame>
          </Stack>
        </Box>
      </Specimen>
      <Specimen caption={t('gallery.chatKit.captions.messenger')}>
        <Box surface="bg" radius="container" padding="3">
          <Stack gap="2">
            <DaySeparator date={at(9, 0)} now={NOW} />
            <MessageGroup items={MESSENGER}>
              {(message, { groupStart, groupEnd }) =>
                message.incoming ? (
                  <MessageFrame
                    variant="incoming"
                    author={ROBIN_NAME}
                    avatar={{ initials: t('gallery.chatKit.initials.robin') }}
                    groupStart={groupStart}
                    time={message.time}
                    {...(groupEnd && message.id === 'm4'
                      ? {
                          reactions: <ReactionsDemo />,
                          quote: (
                            <QuotedMessage author={you} excerpt={t('gallery.chatKit.messages.checks')} onJump={noop} />
                          ),
                        }
                      : {})}
                  >
                    <Text as="p">{message.text}</Text>
                  </MessageFrame>
                ) : (
                  <MessageFrame
                    variant="outgoing"
                    author={you}
                    groupStart={groupStart}
                    time={message.time}
                    {...(groupEnd ? { footer: <DeliveryStatus status="read" readBy={[ROBIN]} /> } : {})}
                  >
                    <Text as="p">{message.text}</Text>
                  </MessageFrame>
                )
              }
            </MessageGroup>
            <UnreadDivider count={2} />
            <TypingIndicator people={[SAM.name]} />
          </Stack>
        </Box>
      </Specimen>
      <Grid gap="4" minColumn="md">
        <Specimen caption={t('gallery.chatKit.captions.compact')}>
          <Box surface="bg" radius="container" padding="3">
            <Stack gap="1">
              <MessageFrame variant="user" author={you} time={at(14, 2)} density="compact" showTimestamp={false}>
                <Text as="p">{t('gallery.chatKit.messages.question')}</Text>
              </MessageFrame>
              <MessageFrame
                variant="assistant"
                author={assistant}
                time={at(14, 3)}
                density="compact"
                showTimestamp={false}
              >
                <Text as="p">{t('gallery.chatKit.messages.answer')}</Text>
              </MessageFrame>
            </Stack>
          </Box>
        </Specimen>
        <Specimen caption={t('gallery.chatKit.captions.dividers')}>
          <Stack gap="1">
            <DaySeparator date={at(10, 0)} now={NOW} />
            <DaySeparator date={at(10, 0, 1)} now={NOW} />
            <DaySeparator date={at(10, 0, 3)} now={NOW} />
            <DaySeparator date={at(10, 0, 40)} now={NOW} />
            <UnreadDivider />
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.chatKit.captions.typing')}>
          <Stack gap="2">
            <TypingIndicator people={[ROBIN.name]} />
            <TypingIndicator people={[ROBIN.name, SAM.name, ADA.name]} />
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.chatKit.captions.editing')}>
          <EditingBar
            title={t('gallery.chatKit.editing.title')}
            description={t('gallery.chatKit.editing.description')}
            cancelLabel={t('gallery.chatKit.editing.cancel')}
            onCancel={noop}
          />
        </Specimen>
        <Specimen caption={t('gallery.chatKit.captions.voice')}>
          <Stack gap="2">
            {(['listening', 'ready'] as const).map((phase) => (
              <VoiceBar
                key={phase}
                phase={phase}
                label={t('gallery.chatKit.voice.label')}
                status={t(`gallery.chatKit.voice.${phase}`)}
                level={() => 0.45}
                sendLabel={t('gallery.chatKit.voice.send')}
                onSend={noop}
                cancelLabel={t('gallery.chatKit.voice.cancel')}
                onCancel={noop}
                talkLabel={t('gallery.chatKit.voice.talk')}
                onTalk={noop}
                stopReadingLabel={t('gallery.chatKit.voice.stopReading')}
                onStopReading={noop}
                readAloud={{ label: t('gallery.chatKit.voice.readAloud'), on: phase === 'ready', onChange: noop }}
                closeLabel={t('gallery.chatKit.voice.close')}
                onClose={noop}
              />
            ))}
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.chatKit.captions.thread')}>
          <ThreadSummaryChip
            thread={{ replyCount: 3, lastReplyAt: at(14, 55) }}
            participants={[ROBIN, SAM, ADA]}
            onOpen={noop}
            now={NOW}
          />
        </Specimen>
        <Specimen caption={t('gallery.chatKit.captions.quotes')}>
          <Stack gap="2">
            <ReplyPreview author={ROBIN.name} excerpt={t('gallery.chatKit.messages.longQuote')} onCancel={noop} />
            <QuotedMessage author={SAM.name} excerpt={t('gallery.chatKit.messages.longQuote')} onJump={noop} />
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.chatKit.captions.delivery')}>
          <Stack gap="1">
            <DeliveryStatus status="sending" />
            <DeliveryStatus status="sent" />
            <DeliveryStatus status="delivered" />
            <DeliveryStatus status="read" readBy={READERS} />
            <DeliveryStatus status="failed" onRetry={noop} />
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.chatKit.captions.audio')}>
          <AudioDemo />
        </Specimen>
        <Specimen caption={t('gallery.chatKit.captions.recorder')}>
          <RecorderDemo />
        </Specimen>
        <Specimen caption={t('gallery.chatKit.captions.mention')}>
          <MentionDemo />
        </Specimen>
        <Specimen caption={t('gallery.chatKit.captions.emoji')}>
          <EmojiPicker onSelect={noop} recent={['🙏', '🔥', '👍']} />
        </Specimen>
        <Specimen caption={t('gallery.chatKit.mediaTransport.caption')}>
          <TransportDemo />
        </Specimen>
        <Specimen caption={t('gallery.chatKit.videoPlayer.caption')}>
          <VideoDemo />
        </Specimen>
        <Specimen caption={t('gallery.chatKit.appCard.caption')}>
          <AppCard
            title={t('gallery.chatKit.appCard.title')}
            action="created"
            summary={t('gallery.chatKit.appCard.summary')}
            onOpen={noop}
            link={{ to: '#apps', label: t('gallery.chatKit.appCard.link') }}
          />
        </Specimen>
        <Specimen caption={t('gallery.chatKit.suggestionPopup.caption')}>
          <TagDemo />
        </Specimen>
        <Specimen caption={t('gallery.chatKit.promptSuggest.caption')}>
          <PromptDemo />
        </Specimen>
        <Specimen caption={t('gallery.chatKit.contextMeter.caption')}>
          <Stack gap="3" align="start">
            <ContextMeter usedTokens={24_300} contextWindow={200_000} inputTokens={61_200} outputTokens={9_840} />
            <ContextMeter
              usedTokens={172_400}
              contextWindow={200_000}
              inputTokens={410_000}
              outputTokens={38_500}
              cost={{ amountMicros: 1_284_500, currency: 'USD' }}
              placement="header"
            />
            <ContextMeter
              usedTokens={194_100}
              contextWindow={200_000}
              cost={{ amountMicros: 2_031_000, currency: 'USD' }}
            />
          </Stack>
        </Specimen>
        {/* @gen:specimens:chat-kit */}
      </Grid>
    </GallerySection>
  );
}
