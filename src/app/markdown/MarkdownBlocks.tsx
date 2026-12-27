/**
 * Renders a RenderedMessage — the component message rows use (it is the row's whole markdown body).
 *
 * Re-render cost is the point:
 *  - blocks are memoized by identity and keyed by ordinal, and the store keeps unchanged blocks' objects, so
 *    while a message streams only the tail (and newly promoted blocks) re-render; promotion reconciles in
 *    place because the key is positional;
 *  - consecutive chunks of one group (a fence, a long list or table; see src/workers/markdown/group.ts)
 *    render inside ONE container — one CodeBlock, one list, one Table — keyed by the group's first ordinal,
 *    each chunk itself a memoized block;
 *  - items render in SEGMENTS of SEGMENT_ORDINALS block ordinals, each memoized on the identity of its
 *    blocks: a patch reconciles the segment that changed (the last one, while streaming) and skips the
 *    others in one comparison each, so per-patch work does not grow with the length of the reply;
 *  - code chunks render as block boxes of their own, and a stable chunk's key also names its conversion
 *    (serialOf): when the highlighted chunk replaces the plain one, React mounts it as ONE new subtree with
 *    one insertion point (reconciled in place, its hundreds of new spans would each be placed separately,
 *    every placement walking the new siblings after it: a quadratic commit), and the browser lays out and
 *    paints that chunk alone, not the whole fence (one inline formatting context of up to thousands of
 *    spans). Both kept a closing fence's highlight upgrades from merging into long animation frames.
 *
 * Per-row bounds (MarkdownRowBoundsContext, provided by the host with its copy): a finished message over
 * `maxBlocks` blocks or `maxNodes` converted nodes shows its first items and a disclosure button for the
 * rest, its state kept in MarkdownUiState so it survives virtualization; a message that streamed past a
 * limit stays expanded.
 *
 * Plain mode (circuit breaker or parse deadline) renders the text mirror; `pending` renders nothing
 * (rows are not mounted in that state).
 */
import { memo, use, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { t } from '../../copy/index.ts';
import { useRenderProbe } from '../../dev/probes.ts';
import type { BlockGroup } from '../../workers/markdown/group.ts';
import { Button, Table } from '@cuckcode/ui';
import type { RenderedBlock, RenderedMessage, RowKey } from './api.ts';
import {
  BlockContext,
  MarkdownRowBoundsContext,
  MarkdownUiStateContext,
  type BlockLocation,
  type MarkdownRowBounds,
} from './context.ts';
import { groupOf, serialOf } from './convert.ts';
import { MarkdownCode } from './elements.tsx';
import { cx, listRole } from './props.ts';
import styles from './markdown.module.css';

/** Block ordinals per memoized segment. */
export const SEGMENT_ORDINALS = 16;
/** MarkdownUiState slot of a row's disclosure (1 = expanded, 0 = collapsed). */
export const ROW_EXPANDED_SLOT = 'row:expanded';

interface BlockProps {
  readonly block: RenderedBlock;
  readonly rowKey: RowKey;
}

const Block = memo(function Block({ block, rowKey }: BlockProps) {
  const location = useMemo<BlockLocation>(() => ({ rowKey, ordinal: block.ordinal }), [rowKey, block.ordinal]);
  return <BlockContext value={location}>{block.element}</BlockContext>;
});

type Item =
  | { readonly kind: 'block'; readonly block: RenderedBlock }
  | { readonly kind: 'group'; readonly group: BlockGroup; readonly blocks: readonly RenderedBlock[] };

/** Consecutive blocks of the same group become one item (chunks are always contiguous). */
function itemsOf(blocks: readonly RenderedBlock[]): Item[] {
  const items: Item[] = [];
  let current: { group: BlockGroup; blocks: RenderedBlock[] } | null = null;
  for (const block of blocks) {
    const group = groupOf(block);
    if (group && current?.group.id === group.id && current.group.kind === group.kind) {
      current.blocks.push(block);
      continue;
    }
    if (group) {
      current = { group, blocks: [block] };
      items.push({ kind: 'group', group: current.group, blocks: current.blocks });
    } else {
      current = null;
      items.push({ kind: 'block', block });
    }
  }
  return items;
}

const firstOrdinal = (item: Item): number => (item.kind === 'block' ? item.block.ordinal : item.group.id);
const blocksOfItem = (item: Item): readonly RenderedBlock[] => (item.kind === 'block' ? [item.block] : item.blocks);

/** React key of a block inside its container: see the module comment (code chunks). */
function chunkKey(block: RenderedBlock): string {
  return block.stable ? `${String(block.ordinal)}:${String(serialOf(block))}` : String(block.ordinal);
}

interface GroupProps {
  readonly group: BlockGroup;
  readonly blocks: readonly RenderedBlock[];
  readonly rowKey: RowKey;
}

/** Location of the group's container: its first chunk (UI state such as "Show more" lives there). */
function GroupLocation({
  group,
  rowKey,
  children,
}: {
  readonly group: BlockGroup;
  readonly rowKey: RowKey;
  readonly children: ReactNode;
}) {
  const location = useMemo<BlockLocation>(() => ({ rowKey, ordinal: group.id }), [rowKey, group.id]);
  return <BlockContext value={location}>{children}</BlockContext>;
}

function CodeGroup({ group, blocks, rowKey }: GroupProps) {
  const code = useMemo(
    () =>
      blocks
        .map((block) => block.codeTexts.join(''))
        .join('')
        .replace(/\n$/, ''),
    [blocks],
  );
  return (
    <GroupLocation group={group} rowKey={rowKey}>
      <MarkdownCode language={group.language} code={code} stateKey="code">
        {blocks.map((block) => (
          // Each chunk is its own block box (same lines, same height: a chunk ends with its last line's
          // newline), so a chunk that changes — the streaming tail, a highlight upgrade — lays out and
          // paints alone instead of the whole fence as one inline formatting context.
          <span key={chunkKey(block)} className={styles['code-chunk']}>
            <Block block={block} rowKey={rowKey} />
          </span>
        ))}
      </MarkdownCode>
    </GroupLocation>
  );
}

function ListGroup({ group, blocks, rowKey }: GroupProps) {
  const taskList = blocks.some((block) => groupOf(block)?.taskList === true);
  const className = cx(styles['list'], taskList && styles['task-list']);
  const chunks = blocks.map((block) => <Block key={block.ordinal} block={block} rowKey={rowKey} />);
  return group.ordered === true ? (
    <ol start={group.start} role={listRole(taskList)} className={className}>
      {chunks}
    </ol>
  ) : (
    <ul role={listRole(taskList)} className={className}>
      {chunks}
    </ul>
  );
}

function TableGroup({ blocks, rowKey }: GroupProps) {
  return (
    <Table label={t('markdown.table')}>
      {blocks.map((block) => (
        <Block key={block.ordinal} block={block} rowKey={rowKey} />
      ))}
    </Table>
  );
}

const sameBlocks = (a: readonly RenderedBlock[], b: readonly RenderedBlock[]): boolean =>
  a.length === b.length && a.every((block, index) => block === b[index]);

const Group = memo(
  function Group(props: GroupProps) {
    // The first chunk's metadata describes the container (language, list numbering).
    switch (props.group.kind) {
      case 'code':
        return <CodeGroup {...props} />;
      case 'list':
        return <ListGroup {...props} />;
      case 'table':
        return <TableGroup {...props} />;
      default:
        return null;
    }
  },
  (a, b) => a.rowKey === b.rowKey && sameBlocks(a.blocks, b.blocks),
);

interface SegmentProps {
  readonly items: readonly Item[];
  readonly rowKey: RowKey;
}

interface IndexedSegmentProps extends SegmentProps {
  /** Segment number (first ordinal / SEGMENT_ORDINALS): render-probe id only. */
  readonly index: number;
}

const sameItems = (a: readonly Item[], b: readonly Item[]): boolean =>
  a.length === b.length &&
  a.every((item, index) => {
    const other = b[index];
    if (item.kind === 'block') return other?.kind === 'block' && other.block === item.block;
    return other?.kind === 'group' && sameBlocks(item.blocks, other.blocks);
  });

/** One segment of items: re-renders only when one of its blocks changed. */
const Segment = memo(
  function Segment({ items, rowKey, index }: IndexedSegmentProps) {
    useRenderProbe(`markdown.segment:${rowKey}:${String(index)}`);
    return items.map((item) =>
      item.kind === 'block' ? (
        <Block key={item.block.ordinal} block={item.block} rowKey={rowKey} />
      ) : (
        <Group key={item.group.id} group={item.group} blocks={item.blocks} rowKey={rowKey} />
      ),
    );
  },
  (a, b) => a.rowKey === b.rowKey && a.index === b.index && sameItems(a.items, b.items),
);

/** Items split by block ordinal into segments (a group belongs to the segment of its first chunk). */
function segmentsOf(items: readonly Item[]): { readonly index: number; readonly items: Item[] }[] {
  const segments: { index: number; items: Item[] }[] = [];
  for (const item of items) {
    const index = Math.floor(firstOrdinal(item) / SEGMENT_ORDINALS);
    const last = segments[segments.length - 1];
    if (last?.index === index) last.items.push(item);
    else segments.push({ index, items: [item] });
  }
  return segments;
}

function Segments({ items, rowKey }: SegmentProps) {
  return segmentsOf(items).map((segment) => (
    <Segment key={segment.index} index={segment.index} items={segment.items} rowKey={rowKey} />
  ));
}

/** How many leading items a collapsed message shows: within both limits, and at least one. */
function collapsedCount(items: readonly Item[], bounds: Pick<MarkdownRowBounds, 'maxBlocks' | 'maxNodes'>): number {
  let blocks = 0;
  let nodes = 0;
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (!item) break;
    for (const block of blocksOfItem(item)) {
      blocks += 1;
      nodes += block.cost ?? 1;
    }
    if (index > 0 && (blocks > bounds.maxBlocks || nodes > bounds.maxNodes)) return index;
  }
  return items.length;
}

interface BoundedProps {
  readonly items: readonly Item[];
  readonly message: RenderedMessage;
  readonly bounds: MarkdownRowBounds;
}

/**
 * A message under row bounds: the items within the limits, then — when there are more — the disclosure
 * button and the rest, mounted only while shown. The children keep their positions in every state (the
 * button appears between the two parts when a reply ends), so nothing already rendered remounts.
 */
function Bounded({ items, message, bounds }: BoundedProps) {
  const store = use(MarkdownUiStateContext);
  const rowKey = message.key;
  const visible = collapsedCount(items, bounds);
  const over = visible < items.length;
  const [expanded, setExpanded] = useState(() => store?.get(rowKey, ROW_EXPANDED_SLOT) === 1);
  const restId = useId();
  // A reply that streamed past a limit stays expanded: nothing the reader was reading disappears at its end.
  const streamedOver = message.streaming && over;
  useEffect(() => {
    if (streamedOver) store?.set(rowKey, ROW_EXPANDED_SLOT, 1);
  }, [streamedOver, store, rowKey]);
  const open = message.streaming || expanded || store?.get(rowKey, ROW_EXPANDED_SLOT) === 1;
  const toggle = (): void => {
    store?.set(rowKey, ROW_EXPANDED_SLOT, open ? 0 : 1);
    setExpanded(!open);
  };
  return (
    <>
      <Segments items={over ? items.slice(0, visible) : items} rowKey={rowKey} />
      {over && !message.streaming ? (
        <div className={styles['disclosure']}>
          <Button variant="ghost" size="sm" aria-expanded={open} aria-controls={restId} onClick={toggle}>
            {open ? bounds.showLess : bounds.showAll}
          </Button>
        </div>
      ) : null}
      {over ? (
        // Present whenever there is a rest (the button controls it); laid out only while shown, hidden by
        // the UA otherwise, and its items are not mounted at all while hidden.
        <div id={restId} className={open ? styles['rest'] : undefined} hidden={!open}>
          {open ? <Segments items={items.slice(visible)} rowKey={rowKey} /> : null}
        </div>
      ) : null}
    </>
  );
}

export interface MarkdownBlocksProps {
  readonly message: RenderedMessage;
}

export const MarkdownBlocks = memo(function MarkdownBlocks({ message }: MarkdownBlocksProps) {
  const bounds = use(MarkdownRowBoundsContext);
  const items = useMemo(() => itemsOf(message.blocks), [message.blocks]);
  if (message.status === 'pending') return null;
  // While it streams, a caret breathes at the end of the text (markdown.module.css: after a final paragraph).
  const className = cx(styles['markdown'], message.streaming && styles['streaming']);
  if (message.status === 'plain') {
    return (
      <div className={className}>
        <p className={styles['plain']}>{message.plainText}</p>
      </div>
    );
  }
  return (
    <div className={className}>
      {bounds ? (
        <Bounded items={items} message={message} bounds={bounds} />
      ) : (
        <Segments items={items} rowKey={message.key} />
      )}
    </div>
  );
});
