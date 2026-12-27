/**
 * The document editor (Wave 2, Documents): Split view with a saved status, Edit view with a failed save and Retry,
 * and a read-only editor. The previews here are plain paragraphs; the app passes its markdown pipeline instead.
 */
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import { DocumentEditor, Grid, Stack, Text } from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import styles from '../gallery.module.css';

/** A stand-in preview: one paragraph per block of text. */
function plainPreview(markdown: string) {
  return (
    <Stack gap="3">
      {markdown
        .split(/\n{2,}/)
        .filter((block) => block.trim() !== '')
        .map((block, index) => (
          <Text key={index} as="p">
            {block}
          </Text>
        ))}
    </Stack>
  );
}

const noop = (): void => undefined;

export function EditorSection() {
  const [split, setSplit] = useState<string>(t('gallery.documentEditor.sample'));
  const [edit, setEdit] = useState<string>(t('gallery.documentEditor.sample'));
  return (
    <GallerySection name="editor" title={t('gallery.documentEditor.title')}>
      <Specimen caption={t('gallery.documentEditor.splitCaption')}>
        <div className={styles['editor-frame']}>
          <DocumentEditor
            label={t('gallery.documentEditor.label')}
            value={split}
            onChange={setSplit}
            renderPreview={plainPreview}
            defaultMode="split"
            saveState="saved"
          />
        </div>
      </Specimen>
      <Grid minColumn="md" gap="6">
        <Specimen caption={t('gallery.documentEditor.editCaption')}>
          <div className={styles['editor-frame']}>
            <DocumentEditor
              label={t('gallery.documentEditor.label')}
              value={edit}
              onChange={setEdit}
              renderPreview={plainPreview}
              saveState="error"
              onRetrySave={noop}
            />
          </div>
        </Specimen>
        <Specimen caption={t('gallery.documentEditor.readOnlyCaption')}>
          <div className={styles['editor-frame']}>
            <DocumentEditor
              label={t('gallery.documentEditor.label')}
              value={t('gallery.documentEditor.shortSample')}
              onChange={noop}
              readOnly
            />
          </div>
        </Specimen>
      </Grid>
    </GallerySection>
  );
}
