/**
 * SampleApp: some of the gallery's sample app (./apps-sample-data.ts) live in an AppView over in-memory data
 * (useAppPreviewData), its picture painted by the gallery and its 3D model the mock's generated lamp.
 */
import type { ReactNode } from 'react';
import type { BlockAppDocument } from '../../../api/contract/index.ts';
import { t } from '../../../copy/index.ts';
import { AppView, useAppPreviewData } from '@cuckcode/ui';
import { sampleModelLoader } from '../sample-model.ts';
import { useSampleImages } from '../sample-images.ts';
import { SAMPLE_IMAGE_URL, sampleDocument, sampleRecords, type SampleBlockId } from './apps-sample-data.ts';

/**
 * Some of the sample's blocks (by id; all when `ids` is absent), live over in-memory data. `models` false: the app
 * runs without a model loader (model blocks say 3D cannot be shown here).
 */
export function SampleApp({
  ids,
  models = true,
  children,
}: {
  readonly ids?: readonly SampleBlockId[];
  readonly models?: boolean;
  readonly children?: ReactNode;
}) {
  const full = sampleDocument();
  const document: BlockAppDocument =
    ids === undefined ? full : { ...full, blocks: full.blocks.filter((block) => ids.some((id) => id === block.id)) };
  const data = useAppPreviewData(document, sampleRecords());
  const [picture = ''] = useSampleImages(1);
  return (
    <>
      <AppView
        document={document}
        label={t('gallery.apps.appView.label')}
        {...data}
        images={{ [SAMPLE_IMAGE_URL]: picture }}
        {...(models ? { loadModel: sampleModelLoader } : {})}
        headingLevel={3}
      />
      {children}
    </>
  );
}
