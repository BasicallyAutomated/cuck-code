/**
 * Files and people (Wave 2): FileTile in both layouts (a folder, an image with its preview, documents; each with
 * its actions menu) and DropOverlay around a plain area. Drag files from the desktop over the area to see the
 * overlay; the specimen announces what it received.
 */
import { t } from '../../../copy/index.ts';
import { formatCount, pluralForm } from '../../../app/shell/index.ts';
import { DropOverlay, FileTile, Grid, Menu, Stack, Text, useAnnounce, type MenuItemSpec } from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import { useSampleImages } from '../sample-images.ts';

/** File types: machine values, not copy. */
const MIME = {
  jpg: 'image/jpeg',
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;

const KB = 1000;
const MB = KB * KB;

const noop = (): void => undefined;

function actions(name: string) {
  const items: readonly MenuItemSpec[] = [
    { id: 'open', label: t('gallery.filesPeople.fileTile.open'), icon: 'arrowRight', onSelect: noop },
    { id: 'rename', label: t('gallery.filesPeople.fileTile.rename'), icon: 'edit', onSelect: noop },
    { id: 'separator', separator: true },
    { id: 'delete', label: t('gallery.filesPeople.fileTile.delete'), icon: 'trash', danger: true, onSelect: noop },
  ];
  return <Menu label={t('gallery.filesPeople.fileTile.actions', { name })} icon="more" items={items} align="end" />;
}

function Tiles({ layout }: { readonly layout: 'tile' | 'row' }) {
  const [photo] = useSampleImages(1);
  const folder = t('gallery.filesPeople.fileTile.folderName');
  const image = t('gallery.filesPeople.fileTile.imageName');
  const pdf = t('gallery.filesPeople.fileTile.pdfName');
  const sheet = t('gallery.filesPeople.fileTile.sheetName');
  const updated = t('gallery.filesPeople.fileTile.updated');
  const tiles = [
    <FileTile
      key="folder"
      layout={layout}
      kind="folder"
      name={folder}
      detail={t('gallery.filesPeople.fileTile.items')}
      onOpen={noop}
      actions={actions(folder)}
    />,
    <FileTile
      key="image"
      layout={layout}
      kind="file"
      name={image}
      mimeType={MIME.jpg}
      sizeBytes={2.9 * MB}
      detail={updated}
      {...(photo === undefined ? {} : { previewSrc: photo })}
      onOpen={noop}
      actions={actions(image)}
    />,
    <FileTile
      key="pdf"
      layout={layout}
      kind="file"
      name={pdf}
      mimeType={MIME.pdf}
      sizeBytes={3.4 * MB}
      detail={updated}
      onOpen={noop}
      actions={actions(pdf)}
    />,
    <FileTile
      key="sheet"
      layout={layout}
      kind="file"
      name={sheet}
      mimeType={MIME.xlsx}
      sizeBytes={286 * KB}
      onOpen={noop}
      actions={actions(sheet)}
    />,
  ];
  return layout === 'tile' ? (
    <Grid minColumn="sm" gap="4">
      {tiles}
    </Grid>
  ) : (
    <Stack gap="1">{tiles}</Stack>
  );
}

function DropSpecimen() {
  const announce = useAnnounce();
  return (
    <DropOverlay
      label={t('gallery.filesPeople.dropOverlay.label')}
      onFiles={(files) => {
        const count = formatCount(files.length);
        announce(t(`gallery.filesPeople.dropOverlay.received.${pluralForm(files.length)}`, { count }));
      }}
    >
      <Stack padding="8" align="center">
        <Text tone="muted">{t('gallery.filesPeople.dropOverlay.content')}</Text>
      </Stack>
    </DropOverlay>
  );
}

export function FilesPeopleSection() {
  return (
    <GallerySection name="files-people" title={t('gallery.filesPeople.title')}>
      <Stack gap="6">
        <Specimen caption={t('gallery.filesPeople.fileTile.tiles')}>
          <Tiles layout="tile" />
        </Specimen>
        <Specimen caption={t('gallery.filesPeople.fileTile.rows')}>
          <Tiles layout="row" />
        </Specimen>
        <Specimen caption={t('gallery.filesPeople.dropOverlay.caption')}>
          <DropSpecimen />
        </Specimen>
      </Stack>
    </GallerySection>
  );
}
