/**
 * AppBuilder — the app editor (the props' JSDoc in ../../types.ts says when to use it). Controlled by `history`
 * (useAppHistory): every edit is `history.set`, one undo step; the caller saves `history.document`.
 *
 *  - Tools: Undo, Redo, Add block (AppBlockPicker: after the selected block, or inside it when it holds blocks), and
 *    whether the app is valid.
 *  - Panels: Blocks (AppOutline) and Data (AppDataPanel); the selected block's properties (AppPropertiesPanel); the
 *    preview (AppView over in-memory data, `useAppPreviewData`: what is added there is not saved) and JSON
 *    (AppJsonEditor). The issues (AppIssueList) sit above the preview; choosing one selects its block.
 *  - Expanded: three columns (blocks | properties | preview); medium and compact: one panel at a time, as tabs.
 *  - A code app has no blocks: JSON and the caller's `codePreview`.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { validateAppDocument, type AppBlockType, type AppIssue, type BlockAppDocument } from '../../contract/index.ts';
import { t } from '../../adapters/strings.ts';
import type { AppBuilderProps } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { Heading } from '../../Heading/Heading.tsx';
import { useLayoutClass } from '../../lib/layout-class.ts';
import { pluralForm } from '../../lib/count.ts';
import { SegmentedControl } from '../../SegmentedControl/SegmentedControl.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { Tabs } from '../../Tabs/Tabs.tsx';
import { Text } from '../../Text/Text.tsx';
import { Toolbar } from '../../Toolbar/Toolbar.tsx';
import { AppBlockPicker } from '../AppBlockPicker/AppBlockPicker.tsx';
import { AppDataPanel } from '../AppDataPanel/AppDataPanel.tsx';
import { AppIssueList } from '../AppIssueList/AppIssueList.tsx';
import { AppJsonEditor } from '../AppJsonEditor/AppJsonEditor.tsx';
import { AppOutline } from '../AppOutline/AppOutline.tsx';
import { AppPropertiesPanel } from '../AppPropertiesPanel/AppPropertiesPanel.tsx';
import { AppView } from '../AppView/AppView.tsx';
import { useAppPreviewData } from '../preview-data.ts';
import { APP_BLOCKS } from '../registry.ts';
import {
  blockPaths,
  duplicateBlock,
  findBlock,
  freshBlockId,
  insertBlock,
  isContainer,
  moveBlock,
  removeBlock,
  replaceBlock,
} from './edit.ts';
import styles from './AppBuilder.module.css';

type Panel = 'blocks' | 'data' | 'properties' | 'preview' | 'json';

const NO_ISSUES: readonly AppIssue[] = [];

export function AppBuilder({ history, label, registry = APP_BLOCKS, images, loadModel, codePreview }: AppBuilderProps) {
  const layout = useLayoutClass();
  const { document } = history;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>('blocks');
  const [side, setSide] = useState<'blocks' | 'data'>('blocks');
  const [view, setView] = useState<'preview' | 'json'>('preview');
  const preview = useAppPreviewData(document);
  const validation = useMemo(() => validateAppDocument(document), [document]);
  const issues = validation.ok ? NO_ISSUES : validation.issues;
  const blocks = document.kind === 'blocks' ? document : null;
  const selected = blocks === null || selectedId === null ? null : findBlock(blocks, selectedId);
  const expanded = layout === 'expanded';

  const edit = (next: BlockAppDocument): void => {
    history.set(next);
  };
  const add = (type: AppBlockType): void => {
    if (blocks === null) return;
    const block = registry[type].create(freshBlockId(blocks, type), blocks);
    const into = selected !== null && isContainer(selected);
    edit(insertBlock(blocks, block, into ? { intoId: selected.id } : { afterId: selected?.id ?? null }));
    setSelectedId(block.id);
    if (!expanded) setPanel('properties');
  };
  const selectBlock = (id: string): void => {
    setSelectedId(id);
    if (!expanded) setPanel('properties');
  };

  const tools = (
    <div className={styles['tools']}>
      <Toolbar
        label={t('ui.apps.builder.tools')}
        groups={[
          {
            id: 'history',
            label: t('ui.apps.builder.history'),
            items: [
              {
                id: 'undo',
                label: t('ui.apps.builder.undo'),
                icon: 'undo',
                disabled: !history.canUndo,
                onClick: history.undo,
              },
              {
                id: 'redo',
                label: t('ui.apps.builder.redo'),
                icon: 'redo',
                disabled: !history.canRedo,
                onClick: history.redo,
              },
            ],
          },
        ]}
      />
      {blocks === null ? null : <AppBlockPicker onPick={add} registry={registry} />}
      <span className={styles['status']} role="status">
        {issues.length === 0 ? (
          <Badge tone="success">{t('ui.apps.builder.valid')}</Badge>
        ) : (
          <Badge tone="danger">
            {pluralForm(issues.length) === 'one'
              ? t('ui.apps.builder.issues.one')
              : t('ui.apps.builder.issues.other', { count: issues.length })}
          </Badge>
        )}
      </span>
    </div>
  );

  const outline =
    blocks === null ? null : (
      <AppOutline
        document={blocks}
        selectedId={selectedId}
        onSelect={selectBlock}
        onMove={(id, direction) => {
          edit(moveBlock(blocks, id, direction));
        }}
        onDuplicate={(id) => {
          const result = duplicateBlock(blocks, id);
          edit(result.document);
          if (result.copyId !== null) setSelectedId(result.copyId);
        }}
        onDelete={(id) => {
          edit(removeBlock(blocks, id));
          setSelectedId(null);
        }}
        registry={registry}
      />
    );
  const data = blocks === null ? null : <AppDataPanel document={blocks} onChange={edit} />;
  const properties =
    blocks === null ? null : selected === null ? (
      <Text tone="muted">{t('ui.apps.builder.noSelection')}</Text>
    ) : (
      <AppPropertiesPanel
        key={selected.id}
        block={selected}
        document={blocks}
        path={blockPaths(blocks).get(selected.id) ?? ''}
        issues={issues}
        onChange={(next) => {
          edit(replaceBlock(blocks, selected.id, next));
        }}
      />
    );
  const issueList = (
    <AppIssueList issues={issues} document={document} {...(blocks === null ? {} : { onSelectBlock: selectBlock })} />
  );
  const previewView = (
    <Stack gap="3">
      <Text size="sm" tone="muted">
        {t('ui.apps.builder.previewNote')}
      </Text>
      <AppView
        document={document}
        label={t('ui.apps.builder.previewLabel')}
        {...preview}
        {...(images === undefined ? {} : { images })}
        {...(loadModel === undefined ? {} : { loadModel })}
        {...(codePreview === undefined ? {} : { code: codePreview })}
        registry={registry}
        headingLevel={3}
      />
    </Stack>
  );
  const json = <AppJsonEditor document={document} onApply={history.set} />;

  if (!expanded || blocks === null) {
    const tabs: { readonly value: Panel; readonly label: ReturnType<typeof t>; readonly panel: ReactNode }[] = [
      ...(blocks === null
        ? []
        : [
            { value: 'blocks' as const, label: t('ui.apps.builder.panels.blocks'), panel: outline },
            { value: 'properties' as const, label: t('ui.apps.builder.panels.properties'), panel: properties },
            { value: 'data' as const, label: t('ui.apps.builder.panels.data'), panel: data },
          ]),
      { value: 'preview', label: t('ui.apps.builder.panels.preview'), panel: previewView },
      { value: 'json', label: t('ui.apps.builder.panels.json'), panel: json },
    ];
    const current = tabs.some((tab) => tab.value === panel) ? panel : (tabs[0]?.value ?? 'preview');
    return (
      <section aria-label={label} className={styles['app-builder']} data-ui="app-builder">
        {tools}
        {issueList}
        <Tabs label={t('ui.apps.builder.panels.label')} value={current} onChange={setPanel} tabs={tabs} />
      </section>
    );
  }

  return (
    <section aria-label={label} className={styles['app-builder']} data-ui="app-builder">
      {tools}
      <div className={styles['columns']}>
        <div className={styles['column']}>
          <Tabs
            label={t('ui.apps.builder.panels.structure')}
            value={side}
            onChange={setSide}
            tabs={[
              { value: 'blocks', label: t('ui.apps.builder.panels.blocks'), panel: outline },
              { value: 'data', label: t('ui.apps.builder.panels.data'), panel: data },
            ]}
          />
        </div>
        <div className={styles['column']}>
          <Stack gap="3">
            <Heading level={2} size="sm">
              {t('ui.apps.builder.panels.properties')}
            </Heading>
            {properties}
          </Stack>
        </div>
        <div className={styles['column']}>
          <Stack gap="3">
            <SegmentedControl
              label={t('ui.apps.builder.view')}
              value={view}
              onChange={setView}
              options={[
                { value: 'preview', label: t('ui.apps.builder.panels.preview') },
                { value: 'json', label: t('ui.apps.builder.panels.json') },
              ]}
            />
            {issueList}
            {view === 'preview' ? previewView : json}
          </Stack>
        </div>
      </div>
    </section>
  );
}
