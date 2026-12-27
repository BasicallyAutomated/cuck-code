/**
 * Chat kit, assistant parts: reasoning, tool calls, citations and sources, attachments, versions, feedback, the
 * model picker and the message action row. Every specimen is interactive (its state lives here), so keyboard and
 * screen-reader behaviour can be tried in place.
 */
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import {
  AttachmentChip,
  AttachmentTile,
  Grid,
  Inline,
  Stack,
  Text,
  type CitationSource,
  type FeedbackValue,
  type ModelOption,
} from '@cuckcode/ui';
import {
  BranchNavigator,
  CitationChip,
  FeedbackButtons,
  MessageActions,
  ModelPicker,
  SourceList,
  ThinkingBlock,
  ToolCallCard,
} from '@cuckcode/chat-ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import { useSampleImages } from '../sample-images.ts';
import { ComposerSample } from './composer-sample.tsx';

/** File types and version ids: machine values, not copy. */
const MIME = { pdf: 'application/pdf', png: 'image/png', zip: 'application/zip', markdown: 'text/markdown' } as const;
const VERSION_IDS = ['v1', 'v2', 'v3'] as const;

const KB = 1000;
const MB = KB * KB;

/** Tool arguments and results are JSON the model and the tool exchange: data, not copy. */
const TOOL_JSON = {
  weather: JSON.stringify({ lat: 38.72, lon: -9.14, units: 'metric' }),
  search: JSON.stringify({ from: '2026-10-15', to: '2026-10-16', free: true }),
  searchResult: JSON.stringify({ slots: [{ start: '15:00', end: '16:00' }], count: 1 }),
  send: JSON.stringify({ to: ['sam@example.com'], slot: '15:00' }),
};

function sources(): readonly CitationSource[] {
  return [
    {
      id: 's1',
      title: t('gallery.assistantParts.sources.first'),
      url: t('gallery.assistantParts.sources.firstUrl'),
      snippet: t('gallery.assistantParts.sources.firstSnippet'),
    },
    {
      id: 's2',
      title: t('gallery.assistantParts.sources.second'),
      url: t('gallery.assistantParts.sources.secondUrl'),
    },
  ];
}

function models(): readonly ModelOption[] {
  return [
    {
      id: 'swift',
      name: t('gallery.assistantParts.models.swift'),
      description: t('gallery.assistantParts.models.swiftDescription'),
      badges: [{ label: t('gallery.assistantParts.models.fast'), tone: 'success' }],
    },
    {
      id: 'glide',
      name: t('gallery.assistantParts.models.glide'),
      description: t('gallery.assistantParts.models.glideDescription'),
    },
    {
      id: 'soar',
      name: t('gallery.assistantParts.models.soar'),
      description: t('gallery.assistantParts.models.soarDescription'),
      badges: [{ label: t('gallery.assistantParts.models.beta'), tone: 'warning' }],
      disabledReason: t('gallery.assistantParts.models.soarReason'),
    },
  ];
}

function ThinkingSpecimen() {
  return (
    <Specimen caption={t('gallery.assistantParts.thinkingCaption')}>
      <Stack gap="3">
        <ThinkingBlock status="streaming" latestLine={t('gallery.assistantParts.thinkingLatest')}>
          <Text as="p">{t('gallery.assistantParts.thinkingBody')}</Text>
        </ThinkingBlock>
        <ThinkingBlock status="complete" durationMs={12_400}>
          <Text as="p">{t('gallery.assistantParts.thinkingBody')}</Text>
        </ThinkingBlock>
        <ThinkingBlock status="complete" durationMs={84_000} defaultOpen>
          <Text as="p">{t('gallery.assistantParts.thinkingBody')}</Text>
        </ThinkingBlock>
      </Stack>
    </Specimen>
  );
}

function ToolSpecimen() {
  return (
    <Specimen caption={t('gallery.assistantParts.toolCaption')}>
      <Stack gap="2">
        <ToolCallCard name={t('gallery.assistantParts.toolWeather')} status="running" input={TOOL_JSON.weather} />
        <ToolCallCard
          name={t('gallery.assistantParts.toolSearch')}
          status="done"
          durationMs={1_240}
          input={TOOL_JSON.search}
          output={TOOL_JSON.searchResult}
          defaultOpen
        />
        <ToolCallCard
          name={t('gallery.assistantParts.toolSend')}
          status="error"
          durationMs={380}
          input={TOOL_JSON.send}
        />
      </Stack>
    </Specimen>
  );
}

function CitationSpecimen() {
  const list = sources();
  const [first, second] = list;
  return (
    <Specimen caption={t('gallery.assistantParts.citationCaption')}>
      <Stack gap="3">
        <Text as="p">
          {t('gallery.assistantParts.citationText')}
          {first === undefined ? null : <CitationChip index={1} source={first} />}{' '}
          {t('gallery.assistantParts.citationText2')}
          {second === undefined ? null : <CitationChip index={2} source={second} />}
        </Text>
        <SourceList sources={list} />
      </Stack>
    </Specimen>
  );
}

function AttachmentChipSpecimen({ image }: { readonly image: string | undefined }) {
  const [removed, setRemoved] = useState<readonly string[]>([]);
  const remove = (id: string) => () => {
    setRemoved((current) => [...current, id]);
  };
  const shown = (id: string): boolean => !removed.includes(id);
  return (
    <Specimen caption={t('gallery.assistantParts.attachmentChipCaption')}>
      <Inline gap="2" wrap>
        {shown('report') ? (
          <AttachmentChip
            file={{ name: t('gallery.assistantParts.fileReport'), mimeType: MIME.pdf, sizeBytes: 2.4 * MB }}
            onRemove={remove('report')}
          />
        ) : null}
        {shown('photo') ? (
          <AttachmentChip
            file={{ name: t('gallery.assistantParts.filePhoto'), mimeType: MIME.png, sizeBytes: 840 * KB }}
            {...(image === undefined ? {} : { previewSrc: image })}
            progress={0.45}
            onRemove={remove('photo')}
          />
        ) : null}
        {shown('archive') ? (
          <AttachmentChip
            file={{ name: t('gallery.assistantParts.fileArchive'), mimeType: MIME.zip, sizeBytes: 31 * MB }}
            error={t('gallery.assistantParts.uploadFailed')}
            onRetry={() => undefined}
            onRemove={remove('archive')}
          />
        ) : null}
      </Inline>
    </Specimen>
  );
}

function AttachmentTileSpecimen({ images }: { readonly images: readonly string[] }) {
  const photo = (id: string, index: number) => ({
    id,
    file: {
      name: t('gallery.assistantParts.filePhoto'),
      mimeType: MIME.png,
      sizeBytes: 840 * KB,
      width: 320,
      height: 240,
    },
    ...(images[index] === undefined ? {} : { previewSrc: images[index] }),
  });
  return (
    <Specimen caption={t('gallery.assistantParts.attachmentTileCaption')}>
      <Stack gap="4">
        <AttachmentTile attachments={[photo('one', 0)]} />
        <AttachmentTile
          onOpen={() => undefined}
          attachments={[
            photo('p1', 0),
            photo('p2', 1),
            photo('p3', 2),
            photo('p4', 3),
            photo('p5', 4),
            photo('p6', 0),
            {
              id: 'notes',
              file: { name: t('gallery.assistantParts.fileNotes'), mimeType: MIME.markdown, sizeBytes: 12 * KB },
            },
            {
              id: 'report',
              file: { name: t('gallery.assistantParts.fileReport'), mimeType: MIME.pdf, sizeBytes: 2.4 * MB },
            },
          ]}
        />
      </Stack>
    </Specimen>
  );
}

function ConversationControlsSpecimen() {
  const [version, setVersion] = useState(1);
  const [feedback, setFeedback] = useState<FeedbackValue | null>('down');
  const [reason, setReason] = useState<string | null>('unhelpful');
  return (
    <>
      <Specimen caption={t('gallery.assistantParts.branchCaption')}>
        <BranchNavigator versions={{ ids: VERSION_IDS, index: version }} onChange={setVersion} />
      </Specimen>
      <Specimen caption={t('gallery.assistantParts.feedbackCaption')}>
        <FeedbackButtons value={feedback} onChange={setFeedback} reason={reason} onReasonChange={setReason} />
      </Specimen>
    </>
  );
}

function ModelSpecimen() {
  const [model, setModel] = useState('swift');
  const list = models();
  return (
    <Specimen caption={t('gallery.assistantParts.modelCaption')}>
      <Stack gap="3">
        <ModelPicker
          label={t('gallery.assistantParts.modelLabel')}
          value={model}
          models={list}
          onChange={setModel}
          placement="header"
        />
      </Stack>
    </Specimen>
  );
}

/** The one-line composer with its one options menu (A2.40). */
function ComposerSpecimen() {
  return (
    <Specimen caption={t('gallery.assistantParts.composer.caption')}>
      <ComposerSample />
    </Specimen>
  );
}

function ActionsSpecimen() {
  const [feedback, setFeedback] = useState<FeedbackValue | null>('up');
  const more = [
    { id: 'share', label: t('gallery.assistantParts.share'), icon: 'link' as const, onSelect: () => undefined },
    { id: 'delete', label: t('gallery.assistantParts.delete'), danger: true, onSelect: () => undefined },
  ];
  return (
    <Specimen caption={t('gallery.assistantParts.actionsCaption')}>
      <Stack gap="2">
        <MessageActions
          copyText={t('gallery.assistantParts.thinkingBody')}
          onRegenerate={() => undefined}
          onEdit={() => undefined}
          feedback={{ value: feedback, onChange: setFeedback }}
          moreItems={more}
          overflow="inline"
        />
        <MessageActions
          copyText={t('gallery.assistantParts.thinkingBody')}
          onRegenerate={() => undefined}
          onEdit={() => undefined}
          feedback={{ value: feedback, onChange: setFeedback }}
          moreItems={more}
          overflow="menu"
        />
      </Stack>
    </Specimen>
  );
}

export function AssistantPartsSection() {
  const images = useSampleImages(5);
  return (
    <GallerySection name="assistant-parts" title={t('gallery.sections.assistantParts')}>
      <Grid gap="6" minColumn="md">
        <ThinkingSpecimen />
        <ToolSpecimen />
        <CitationSpecimen />
        <ModelSpecimen />
        <ComposerSpecimen />
        <AttachmentChipSpecimen image={images[1]} />
        <AttachmentTileSpecimen images={images} />
        <ConversationControlsSpecimen />
        <ActionsSpecimen />
        {/* @gen:specimens:assistant-parts */}
      </Grid>
    </GallerySection>
  );
}
