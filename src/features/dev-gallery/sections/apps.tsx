/**
 * The "Apps" gallery section, made by pnpm new:component --section apps: the app runtime (AppView and each block over
 * the sample app, ./apps-sample.tsx), the builder and its parts, and AppTile. Specimens go above the anchor;
 * pnpm component:remove deletes the section again with its last specimen.
 */
import { useMemo, useState } from 'react';
import {
  APP_BLOCK_SPECS,
  validateAppDocument,
  type AppBlock,
  type AppFieldValue,
  type AppValue,
  type BlockAppDocument,
} from '../../../api/contract/index.ts';
import { t } from '../../../copy/index.ts';
import {
  AppBlockPicker,
  AppBuilder,
  AppDataPanel,
  AppFieldControl,
  AppIssueList,
  AppJsonEditor,
  AppOutline,
  AppPropertiesPanel,
  AppPropertyField,
  AppTile,
  Stack,
  Text,
  useAppHistory,
  type AppVariableValue,
} from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import { sampleModelLoader } from '../sample-model.ts';
import { SampleApp } from './apps-sample.tsx';
import { sampleDocument } from './apps-sample-data.ts';
import { CodeFrameSpecimen } from './apps-code-frame.tsx';

function BuilderSpecimen() {
  const history = useAppHistory(sampleDocument());
  return <AppBuilder history={history} label={t('gallery.apps.appBuilder.label')} loadModel={sampleModelLoader} />;
}

/** The outline and the selected block's properties, over a document kept here. */
function EditorPartsSpecimen() {
  const [document, setDocument] = useState<BlockAppDocument>(sampleDocument);
  const [selectedId, setSelectedId] = useState<string | null>('chart');
  const selected = document.blocks.find((block) => block.id === selectedId) ?? null;
  return (
    <Stack gap="6">
      <AppOutline
        document={document}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onMove={() => undefined}
        onDuplicate={() => undefined}
        onDelete={() => undefined}
      />
      {selected === null ? null : (
        <AppPropertiesPanel
          block={selected}
          document={document}
          path={`blocks[${String(document.blocks.indexOf(selected))}]`}
          onChange={(next) => {
            setDocument({ ...document, blocks: document.blocks.map((block) => (block.id === next.id ? next : block)) });
          }}
        />
      )}
    </Stack>
  );
}

function PropertyFieldSpecimen() {
  const document = sampleDocument();
  const [value, setValue] = useState<AppValue>({ kind: 'expression', expression: 'pots * size' });
  const block: AppBlock = { id: 'soil', type: 'stat', label: t('gallery.apps.sample.blocks.statSoil'), value };
  return (
    <AppPropertyField
      name="value"
      entry={APP_BLOCK_SPECS.stat.props.value}
      value={value}
      block={block}
      document={document}
      onChange={(next) => {
        setValue(next as AppValue);
      }}
    />
  );
}

function FieldControlSpecimen() {
  const document = sampleDocument();
  const field = document.collections?.[0]?.fields[1];
  const variable = document.variables?.[0];
  const [value, setValue] = useState<AppFieldValue>(null);
  const [count, setCount] = useState<AppVariableValue>(3);
  if (field === undefined || variable === undefined) return null;
  return (
    <Stack gap="3">
      <AppFieldControl kind="field" field={field} value={value} onChange={setValue} />
      <AppFieldControl kind="variable" variable={variable} value={count} onChange={setCount} />
    </Stack>
  );
}

function DataPanelSpecimen() {
  const [document, setDocument] = useState<BlockAppDocument>(sampleDocument);
  return <AppDataPanel document={document} onChange={setDocument} />;
}

function JsonSpecimen() {
  const [document, setDocument] = useState<BlockAppDocument>(sampleDocument);
  return (
    <AppJsonEditor
      document={document}
      onApply={(next) => {
        if (next.kind === 'blocks') setDocument(next);
      }}
    />
  );
}

function IssueListSpecimen() {
  const broken = useMemo(() => {
    const document = sampleDocument();
    return {
      ...document,
      blocks: document.blocks.map((block) => (block.id === 'chart' ? { ...block, collection: 'plant' } : block)),
    };
  }, []);
  const result = validateAppDocument(broken);
  return <AppIssueList issues={result.ok ? [] : result.issues} document={broken} onSelectBlock={() => undefined} />;
}

function PickerSpecimen() {
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <Stack gap="2">
      <AppBlockPicker onPick={setPicked} />
      {picked === null ? null : <Text size="sm">{t('gallery.apps.appBlockPicker.picked', { type: picked })}</Text>}
    </Stack>
  );
}

export function AppsSection() {
  return (
    <GallerySection name="apps" title={t('gallery.apps.title')}>
      <Specimen caption={t('gallery.apps.appView.caption')}>
        <SampleApp ids={['heading', 'text', 'figures', 'chart', 'form', 'table']} />
      </Specimen>
      <Specimen caption={t('gallery.apps.appBlockList.caption')}>
        <SampleApp ids={['calculator']} />
      </Specimen>
      <Specimen caption={t('gallery.apps.appHeadingBlock.caption')}>
        <SampleApp ids={['heading']} />
      </Specimen>
      <Specimen caption={t('gallery.apps.appTextBlock.caption')}>
        <SampleApp ids={['text']} />
      </Specimen>
      <Specimen caption={t('gallery.apps.appImageBlock.caption')}>
        <SampleApp ids={['image']} />
      </Specimen>
      <Specimen caption={t('gallery.apps.appFormBlock.caption')}>
        <SampleApp ids={['form']} />
      </Specimen>
      <Specimen caption={t('gallery.apps.appInputBlock.caption')}>
        <SampleApp ids={['calculator']} />
      </Specimen>
      <Specimen caption={t('gallery.apps.appTableBlock.caption')}>
        <SampleApp ids={['table']} />
      </Specimen>
      <Specimen caption={t('gallery.apps.appListBlock.caption')}>
        <SampleApp ids={['list']} />
      </Specimen>
      <Specimen caption={t('gallery.apps.appChartBlock.caption')}>
        <SampleApp ids={['chart']} />
      </Specimen>
      <Specimen caption={t('gallery.apps.appStatBlock.caption')}>
        <SampleApp ids={['figures']} />
      </Specimen>
      <Specimen caption={t('gallery.apps.appButtonBlock.caption')}>
        <SampleApp ids={['calculator']} />
      </Specimen>
      <Specimen caption={t('gallery.apps.appTabsBlock.caption')}>
        <SampleApp ids={['tabs']} />
      </Specimen>
      <Specimen caption={t('gallery.apps.appCardBlock.caption')}>
        <SampleApp ids={['calculator']} />
      </Specimen>
      <Specimen caption={t('gallery.apps.appGridBlock.caption')}>
        <SampleApp ids={['figures']} />
      </Specimen>
      <Specimen caption={t('gallery.apps.appFieldControl.caption')}>
        <FieldControlSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.apps.appTile.caption')}>
        <Stack as="ul" gap="3">
          <AppTile
            title={t('gallery.apps.appTile.title')}
            description={t('gallery.apps.appTile.description')}
            kind="blocks"
            to="#apps"
            meta={t('gallery.apps.appTile.meta')}
            shared
            actions={[{ id: 'edit', label: t('gallery.apps.appTile.edit'), onSelect: () => undefined }]}
          />
          <AppTile
            title={t('gallery.apps.appTile.codeTitle')}
            kind="code"
            to="#apps"
            meta={t('gallery.apps.appTile.meta')}
          />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.apps.appBuilder.caption')}>
        <BuilderSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.apps.appOutline.caption')}>
        <EditorPartsSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.apps.appPropertyField.caption')}>
        <PropertyFieldSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.apps.appBlockPicker.caption')}>
        <PickerSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.apps.appDataPanel.caption')}>
        <DataPanelSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.apps.appJsonEditor.caption')}>
        <JsonSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.apps.appIssueList.caption')}>
        <IssueListSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.apps.appCodeFrame.caption')}>
        <CodeFrameSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.apps.appModelBlock.caption')}>
        <SampleApp ids={['model']} />
      </Specimen>
      <Specimen caption={t('gallery.apps.appModelBlock.unavailableCaption')}>
        <SampleApp ids={['model']} models={false} />
      </Specimen>
      {/* @gen:specimens:apps */}
    </GallerySection>
  );
}
