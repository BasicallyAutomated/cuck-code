/**
 * AppOutline — an app's blocks as a Tree (the props' JSDoc in ../../types.ts says when to use it): each node the
 * block's kind and what tells it apart ("Table · Shelf"), layout blocks as parents (a tabs block's tabs are its
 * children, and choosing one selects the tabs block); under it a Toolbar acting on the selected block. Everything
 * starts expanded.
 */
import type { AppBlock } from '../../contract/app-contract.generated.ts';
import { t } from '../../adapters/strings.ts';
import type { AppBlockRegistry, AppOutlineProps, TreeNode } from '../../types.ts';
import { EmptyState } from '../../EmptyState/EmptyState.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { Toolbar } from '../../Toolbar/Toolbar.tsx';
import { Tree } from '../../Tree/Tree.tsx';
import { findBlock } from '../AppBuilder/edit.ts';
import { blockDetail } from '../describe.ts';
import { APP_BLOCKS } from '../registry.ts';
import styles from './AppOutline.module.css';

/** The tab node ids: a tab is not a block, so its node id says whose tab it is (ids never hold ":", APP_ID_PATTERN). */
const TAB_NODE = (blockId: string, tabId: string): string => `${blockId}:${tabId}`;

function nodesOf(blocks: readonly AppBlock[], registry: AppBlockRegistry): TreeNode[] {
  return blocks.map((block): TreeNode => {
    const kind = registry[block.type];
    const detail = blockDetail(block);
    const label = detail === '' ? kind.label() : t('ui.apps.outline.node', { kind: kind.label(), detail });
    if (block.type === 'tabs') {
      return {
        id: block.id,
        label,
        icon: kind.icon,
        children: block.tabs.map((tab) => ({
          id: TAB_NODE(block.id, tab.id),
          label: t('ui.apps.outline.tab', { label: tab.label }),
          icon: 'blockTabs',
          children: nodesOf(tab.children, registry),
        })),
      };
    }
    return 'children' in block
      ? { id: block.id, label, icon: kind.icon, children: nodesOf(block.children, registry) }
      : { id: block.id, label, icon: kind.icon };
  });
}

function parentIds(nodes: readonly TreeNode[]): string[] {
  return nodes.flatMap((node) => (node.children === undefined ? [] : [node.id, ...parentIds(node.children)]));
}

export function AppOutline({
  document,
  selectedId,
  onSelect,
  onMove,
  onDuplicate,
  onDelete,
  registry = APP_BLOCKS,
}: AppOutlineProps) {
  if (document.blocks.length === 0) {
    return (
      <EmptyState
        icon="blockLayout"
        title={t('ui.apps.outline.empty.title')}
        description={t('ui.apps.outline.empty.description')}
      />
    );
  }
  const nodes = nodesOf(document.blocks, registry);
  const selected = selectedId === null ? null : findBlock(document, selectedId);
  const act = (run: (id: string) => void) => () => {
    if (selected !== null) run(selected.id);
  };
  return (
    <Stack gap="3">
      <div className={styles['tree']}>
        <Tree
          label={t('ui.apps.outline.label')}
          nodes={nodes}
          selectedId={selectedId}
          defaultExpandedIds={parentIds(nodes)}
          onSelect={(node) => {
            onSelect(node.id.split(':')[0] ?? node.id);
          }}
        />
      </div>
      <Toolbar
        label={t('ui.apps.outline.tools')}
        groups={[
          {
            id: 'order',
            label: t('ui.apps.outline.order'),
            items: [
              {
                id: 'up',
                label: t('ui.apps.outline.moveUp'),
                icon: 'arrowUp',
                disabled: selected === null,
                onClick: act((id) => {
                  onMove(id, -1);
                }),
              },
              {
                id: 'down',
                label: t('ui.apps.outline.moveDown'),
                icon: 'arrowDown',
                disabled: selected === null,
                onClick: act((id) => {
                  onMove(id, 1);
                }),
              },
            ],
          },
          {
            id: 'block',
            label: t('ui.apps.outline.block'),
            items: [
              {
                id: 'duplicate',
                label: t('ui.apps.outline.duplicate'),
                icon: 'copy',
                disabled: selected === null,
                onClick: act(onDuplicate),
              },
              {
                id: 'delete',
                label: t('ui.apps.outline.delete'),
                icon: 'trash',
                disabled: selected === null,
                onClick: act(onDelete),
              },
            ],
          },
        ]}
      />
    </Stack>
  );
}
