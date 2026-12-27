/**
 * The "Rich text" gallery section, made by pnpm new:component --section rich-text: the shared rich-text editor and
 * each of its parts (the toolbar, the "/" menu, the link editor, the status line, the paste sanitiser), with the
 * app's markdown format (the same worker as everywhere else) and stand-in images painted from the brand's tokens.
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useMemo, useRef, useState } from 'react';
import { markdownSourceEditor, useMarkdownFormat } from '../../../app/rich-text/index.ts';
import { t } from '../../../copy/index.ts';
import { base64ToBytes } from '../../../lib/base64.ts';
import {
  Button,
  cleanPastedHtml,
  createHtmlFormat,
  EditorStatusBar,
  Grid,
  RichTextEditor,
  RichTextLinkEditor,
  RichTextToolbar,
  richTextSlashCommands,
  richTextToolbar,
  SlashCommandMenu,
  Stack,
  Text,
  type MentionCandidate,
  type RichTextImages,
  type RichTextSlashCommand,
} from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import wordPaste from '../sample-word-paste.html?raw';
import { useSampleImages } from '../sample-images.ts';
import styles from '../gallery.module.css';

const noop = (): void => undefined;

const PEOPLE: readonly MentionCandidate[] = [
  { id: 'p-robin', name: t('gallery.richText.people.robin'), handle: t('gallery.richText.handles.robin') },
  { id: 'p-sam', name: t('gallery.richText.people.sam'), handle: t('gallery.richText.handles.sam') },
];

/** A data: URL → its bytes as a Blob (the stand-in for the media proxy's answer). */
function dataUrlBlob(url: string): Blob {
  const [head = '', body = ''] = url.split(',');
  const type = /^data:([^;]+)/.exec(head)?.[1] ?? 'image/png';
  return new Blob([base64ToBytes(body)], { type });
}

/** Images: every source "loads" as the first stand-in picture; uploads come back as it too. */
function useSampleRichTextImages(): RichTextImages {
  const [picture = ''] = useSampleImages(1);
  return useMemo(
    () => ({
      load: () => Promise.resolve(dataUrlBlob(picture)),
      autoLoad: () => true,
      upload: () => Promise.resolve({ src: 'https://images.example/upload.png' }),
    }),
    [picture],
  );
}

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] ?? char);

/** What Word puts on the clipboard (../sample-word-paste.html, abridged), with the catalog's words filled in. */
function wordSample(): string {
  const words: Readonly<Record<string, string>> = {
    heading: t('gallery.richText.pasteHeading'),
    bold: t('gallery.richText.pasteBold'),
    one: t('gallery.richText.pasteItems.one'),
    two: t('gallery.richText.pasteItems.two'),
    text: t('gallery.richText.pasteText'),
  };
  return wordPaste.replace(/\{\{(\w+)\}\}/g, (_, key: string) => escapeHtml(words[key] ?? ''));
}

function DocumentSpecimen() {
  const format = useMarkdownFormat();
  const images = useSampleRichTextImages();
  const [value, setValue] = useState<string>(t('gallery.richText.sample'));
  return (
    <div className={styles['editor-frame']}>
      <RichTextEditor
        label={t('gallery.richText.label')}
        value={value}
        onChange={setValue}
        format={format}
        placeholder={t('gallery.richText.placeholder')}
        sourceEditor={markdownSourceEditor}
        mentions={PEOPLE}
        images={images}
        // Footnote citations: "Cite a source" in the toolbar and the "/" menu.
        citations
        saveState="saved"
      />
    </div>
  );
}

function ReadOnlySpecimen() {
  const format = useMarkdownFormat();
  return (
    <RichTextEditor
      label={t('gallery.richText.label')}
      value={t('gallery.richText.readOnlySample')}
      onChange={noop}
      format={format}
      readOnly
    />
  );
}

function ComposerSpecimen() {
  const format = useMarkdownFormat();
  const [value, setValue] = useState('');
  return (
    <RichTextEditor
      label={t('gallery.richText.composerLabel')}
      value={value}
      onChange={setValue}
      format={format}
      variant="composer"
      toolbar={false}
      placeholder={t('gallery.richText.composerPlaceholder')}
      onSubmit={() => {
        setValue('');
      }}
    />
  );
}

function PasteSpecimen() {
  const format = useMemo(() => createHtmlFormat(), []);
  const [value, setValue] = useState(() => cleanPastedHtml(wordSample()));
  return (
    <RichTextEditor
      label={t('gallery.richText.label')}
      value={value}
      onChange={setValue}
      format={format}
      toolbar={false}
    />
  );
}

function SlashSpecimen() {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [picked, setPicked] = useState<RichTextSlashCommand | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const commands = richTextSlashCommands().slice(0, 6);
  return (
    <Stack gap="2">
      <Button
        ref={anchor}
        variant="secondary"
        size="sm"
        onClick={() => {
          setActive(0);
          setOpen(true);
        }}
      >
        {t('gallery.richText.open')}
      </Button>
      {picked === null ? null : <Text size="sm">{t('gallery.richText.picked', { name: picked.label })}</Text>}
      <SlashCommandMenu
        open={open}
        commands={commands}
        activeIndex={active}
        listId="gallery-slash"
        onSelect={(command) => {
          setPicked(command);
          setOpen(false);
        }}
        onClose={() => {
          setOpen(false);
        }}
        anchor={anchor}
      />
    </Stack>
  );
}

function LinkSpecimen() {
  const [open, setOpen] = useState(false);
  const [href, setHref] = useState('https://example.com/soil');
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <Stack gap="2">
      <Button
        ref={anchor}
        variant="secondary"
        size="sm"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('gallery.richText.open')}
      </Button>
      <Text size="sm">{t('gallery.richText.applied', { href })}</Text>
      <RichTextLinkEditor
        open={open}
        anchor={anchor}
        href={href}
        onApply={(next) => {
          setHref(next);
          setOpen(false);
        }}
        onRemove={() => {
          setOpen(false);
        }}
        onOpen={noop}
        onClose={() => {
          setOpen(false);
        }}
      />
    </Stack>
  );
}

export function RichTextSection() {
  const toolbarItems = richTextToolbar().filter((item) => item.group === 'text' || item.group === 'blocks');
  return (
    <GallerySection name="rich-text" title={t('gallery.richText.title')}>
      <Specimen caption={t('gallery.richText.documentCaption')}>
        <DocumentSpecimen />
      </Specimen>
      <Grid minColumn="md" gap="6">
        <Specimen caption={t('gallery.richText.readOnlyCaption')}>
          <ReadOnlySpecimen />
        </Specimen>
        <Specimen caption={t('gallery.richText.pasteCaption')}>
          <PasteSpecimen />
        </Specimen>
      </Grid>
      <Specimen caption={t('gallery.richText.composerCaption')}>
        <ComposerSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.richText.toolbarCaption')}>
        <RichTextToolbar
          label={t('ui.richText.toolbar')}
          items={toolbarItems}
          state={{ bold: { pressed: true }, italic: { pressed: false }, link: { disabled: true } }}
          onRun={noop}
        />
      </Specimen>
      <Grid minColumn="md" gap="6">
        <Specimen caption={t('gallery.richText.slashCaption')}>
          <SlashSpecimen />
        </Specimen>
        <Specimen caption={t('gallery.richText.linkCaption')}>
          <LinkSpecimen />
        </Specimen>
      </Grid>
      <Specimen caption={t('gallery.richText.statusCaption')}>
        <Stack gap="2">
          <EditorStatusBar text={t('gallery.richText.statusText')} saveState="saving" />
          <EditorStatusBar text={t('gallery.richText.statusText')} saveState="saved" />
          <EditorStatusBar text={t('gallery.richText.statusText')} saveState="offline" />
          <EditorStatusBar text={t('gallery.richText.statusText')} saveState="error" onRetry={noop} />
        </Stack>
      </Specimen>
      {/* @gen:specimens:rich-text */}
    </GallerySection>
  );
}
