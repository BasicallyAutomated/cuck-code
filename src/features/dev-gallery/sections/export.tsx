/**
 * The "Export" gallery section, made by pnpm new:component --section export.
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  Button,
  ExportDialog,
  ExportFormatPicker,
  PrintBlock,
  PrintHeader,
  PrintLayout,
  PrintMessage,
  PrintPage,
  PrintToolbar,
  Stack,
  type ExportOptionItem,
  type ExportFormatSpec,
  type PrintToolbarProps,
} from '@cuckcode/ui';

type Format = 'markdown' | 'json' | 'pdf';
type Include = 'metadata' | 'attachments' | 'thinking';

const FORMATS: readonly ExportFormatSpec<Format>[] = (['markdown', 'json', 'pdf'] as const).map((id) => ({
  id,
  label: t(`exporting.formats.${id}.label`),
  description: t(`exporting.formats.${id}.description`),
}));

function useIncludes(): [ExportOptionItem<Include>[], (id: Include, checked: boolean) => void] {
  const [checked, setChecked] = useState<Readonly<Record<Include, boolean>>>({
    metadata: true,
    attachments: true,
    thinking: false,
  });
  const items = (['metadata', 'attachments', 'thinking'] as const).map((id) => ({
    id,
    label: t(`exporting.options.${id}.label`),
    description: t(`exporting.options.${id}.description`),
    checked: checked[id],
  }));
  return [
    items,
    (id, value) => {
      setChecked((current) => ({ ...current, [id]: value }));
    },
  ];
}

function ExportDialogDemo() {
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<Format>('markdown');
  const [items, onChange] = useIncludes();
  return (
    <Stack gap="2" align="start">
      <Button
        icon="export"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('exporting.action')}
      </Button>
      <ExportDialog
        open={open}
        onOpenChange={setOpen}
        title={t('exporting.dialog.conversationTitle')}
        description={t('exporting.dialog.description')}
        formatLabel={t('exporting.dialog.format')}
        formats={FORMATS}
        format={format}
        onFormatChange={setFormat}
        options={format === 'json' ? [] : items}
        optionsLabel={t('exporting.dialog.include')}
        onOptionChange={onChange}
        action={{ label: format === 'pdf' ? t('exporting.actions.print') : t('exporting.actions.download') }}
        onSubmit={() => {
          setOpen(false);
        }}
      />
    </Stack>
  );
}

function FormatPickerDemo() {
  const [format, setFormat] = useState<Format>('markdown');
  return (
    <ExportFormatPicker label={t('exporting.dialog.format')} formats={FORMATS} value={format} onChange={setFormat} />
  );
}

const TOOLBAR: PrintToolbarProps = {
  back: { label: t('exporting.print.back'), onClick: () => undefined },
  hint: t('exporting.print.hint'),
  actions: [{ id: 'print', label: t('exporting.print.save'), icon: 'print', primary: true, onClick: () => undefined }],
};

function SampleMessages() {
  return (
    <>
      <PrintMessage author={t('exporting.file.author.user')} authorKind="user" time={t('gallery.export.sample.time')}>
        {t('gallery.export.sample.question')}
      </PrintMessage>
      <PrintMessage
        author={t('exporting.file.author.assistant')}
        authorKind="assistant"
        time={t('gallery.export.sample.time')}
        meta={t('exporting.file.model', { model: t('gallery.export.sample.model') })}
        parts={
          <PrintBlock
            label={t('exporting.file.sources')}
            ordered
            items={[{ id: 'source-1', content: t('gallery.export.sample.source') }]}
          />
        }
      >
        {t('gallery.export.sample.answer')}
      </PrintMessage>
    </>
  );
}

export function ExportSection() {
  return (
    <GallerySection name="export" title={t('gallery.export.title')}>
      <Specimen caption={t('gallery.export.exportDialog.caption')}>
        <ExportDialogDemo />
      </Specimen>
      <Specimen caption={t('gallery.export.exportFormatPicker.caption')}>
        <FormatPickerDemo />
      </Specimen>
      <Specimen caption={t('gallery.export.printLayout.caption')}>
        <PrintLayout toolbar={TOOLBAR} label={t('gallery.export.printLayout.label')}>
          <PrintHeader
            headingLevel={2}
            eyebrow={t('exporting.print.eyebrow.conversation')}
            title={t('gallery.export.sample.title')}
            meta={[t('gallery.export.sample.exported'), t('gallery.export.sample.count')]}
          />
          <SampleMessages />
        </PrintLayout>
      </Specimen>
      <Specimen caption={t('gallery.export.printToolbar.caption')}>
        <PrintToolbar {...TOOLBAR} />
      </Specimen>
      <Specimen caption={t('gallery.export.printPage.caption')}>
        <PrintPage label={t('gallery.export.printPage.label')}>
          <PrintHeader
            headingLevel={2}
            eyebrow={t('exporting.print.eyebrow.document')}
            title={t('gallery.export.sample.title')}
          />
        </PrintPage>
      </Specimen>
      <Specimen caption={t('gallery.export.printHeader.caption')}>
        <PrintHeader
          headingLevel={2}
          eyebrow={t('exporting.print.eyebrow.conversation')}
          title={t('gallery.export.sample.longTitle')}
          meta={[t('gallery.export.sample.exported'), t('gallery.export.sample.count')]}
        />
      </Specimen>
      <Specimen caption={t('gallery.export.printMessage.caption')}>
        <SampleMessages />
      </Specimen>
      <Specimen caption={t('gallery.export.printBlock.caption')}>
        <Stack gap="2">
          <PrintBlock label={t('exporting.file.thinking')} meta={t('gallery.export.sample.duration')}>
            {t('gallery.export.sample.thinking')}
          </PrintBlock>
          <PrintBlock label={t('exporting.file.toolCall', { name: t('gallery.export.sample.tool') })} variant="code">
            {t('gallery.export.sample.toolInput')}
          </PrintBlock>
          <PrintBlock
            label={t('exporting.file.toolResult')}
            meta={t('exporting.file.toolFailed')}
            variant="code"
            tone="danger"
          >
            {t('gallery.export.sample.toolOutput')}
          </PrintBlock>
          <PrintBlock
            label={t('exporting.file.attachments')}
            items={[
              { id: 'a', content: t('gallery.export.sample.fileA') },
              { id: 'b', content: t('gallery.export.sample.fileB') },
            ]}
          />
        </Stack>
      </Specimen>
      {/* @gen:specimens:export */}
    </GallerySection>
  );
}
