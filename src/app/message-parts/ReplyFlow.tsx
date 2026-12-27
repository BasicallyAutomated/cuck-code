/**
 * A reply as it happened (`replyFlow`, 2026-11-29): its reasoning, its words, the tools it called and its own cards,
 * one after another in the order they came, while it runs and once it is over alike. Its tool calls are kept to a
 * bounded number of cards (2026-11-29: a Claude Code reply of 144 calls drew 144 cards, a session of them 1,700, all
 * at once):
 *
 *  - a finished reply of more than one tool call shows them as ONE row ("144 tool calls: Bash ×120, Write ×18"),
 *    where its first call was; opened, the cards come GROUP_STEP at a time ("Show 50 more");
 *  - a running reply shows its newest LIVE_TAIL calls as cards, the earlier ones under one such row.
 *
 * The reasoning between the folded calls folds with them, in its place among them; the reply's words and the agent's
 * own cards (edits to accept, questions, commands, plans) are never folded away: those inside the folded stretch
 * follow its row, in their order. Whether a row is open is kept with the transcript row (src/app/message-parts/thinking.ts, `usePersistedOpen`), so
 * it survives being scrolled away and back.
 */
import { use, useState, type ReactNode } from 'react';
import { Button, Disclosure, Stack } from '@cuckcode/ui';
import type { AgentPart, Message } from '../../api/contract/index.ts';
import { usePersistedOpen } from './thinking.ts';
import { formatCount, formatList, pluralForm } from '../shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import {
  flowRowKey as keyOf,
  flowRows,
  replyFlow,
  type FlowRow,
  type FoldedItem,
  type ReplyFlowItem,
  type ReplyFlowOptions,
} from './reply-flow.ts';
import type { WholeSource } from './whole-message.ts';
import { ReplyReasoning } from './ReplyReasoning.tsx';
import { ReplyWords } from './ReplyWords.tsx';
import { ToolRun } from './ToolRun.tsx';
import { filterReply } from './reply-filter.ts';
import { ReplyFilterContext } from './transcript-filter.ts';

type ToolItem = Extract<ReplyFlowItem, { readonly kind: 'tool' }>;
type TextItem = Extract<ReplyFlowItem, { readonly kind: 'text' }>;
type PartItem = Extract<ReplyFlowItem, { readonly kind: 'part' }>;
type Folded = FoldedItem;

/** A running reply's newest calls drawn as cards; the earlier ones fold under one row. */
export const LIVE_TAIL = 12;
/** Cards drawn per step of an opened row. */
export const GROUP_STEP = 50;
/** How many tool names the row's label lists (the rest are in the count). */
const NAMES_SHOWN = 4;

/** "Bash ×120, Write ×18": the tools by how often they were called, most first. */
function namesOf(tools: readonly ToolItem[], t: ReturnType<typeof useCopy>): string {
  const counts = new Map<string, number>();
  for (const tool of tools) counts.set(tool.call.name, (counts.get(tool.call.name) ?? 0) + 1);
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return formatList(
    ranked
      .slice(0, NAMES_SHOWN)
      .map(([name, count]) =>
        count === 1 ? name : String(t('code.agent.toolGroup.name', { name, count: formatCount(count) })),
      ),
  );
}

/** The folded entries an opened row draws: up to its `shown`-th call, with the reasoning before each. */
function shownEntries(entries: readonly Folded[], shown: number): Folded[] {
  const out: Folded[] = [];
  let calls = 0;
  for (const entry of entries) {
    if (entry.kind === 'tool') {
      if (calls === shown) break;
      calls += 1;
    }
    out.push(entry);
  }
  return out;
}

/**
 * What a tab draws its own way (the rest is drawn here, the same in every tab). The agent's cards are the tab's to
 * give (the Code tab draws AgentPartView, ../../features/code/views/status/ReplyTools.tsx; the Chat tab loads it in its
 * own chunk, so a plain chat never downloads the cards): none given, none drawn. The Chat tab also reads its words
 * through its timeline's render gate and draws its placed parts (canvas documents, pictures, apps, approvals); words
 * not given are drawn by ReplyWords, placed parts not given are not drawn (the Code tab has none).
 */
export interface FlowDrawers {
  readonly text?: (item: TextItem) => ReactNode;
  readonly agent?: (part: AgentPart) => ReactNode;
  readonly part?: (item: PartItem) => ReactNode;
}

/** What every item of one reply draws with. */
export interface RowContext {
  readonly message: Message;
  readonly streaming: boolean;
  readonly rowKey: string;
  readonly whole: WholeSource | null;
  readonly draw?: FlowDrawers | undefined;
}

/** The row a reply's folded calls go under (the desk's and the phone's alike), opened a step at a time. */
export function ToolGroup({
  entries,
  earlier,
  context,
}: {
  readonly entries: readonly Folded[];
  readonly earlier: boolean;
  readonly context: RowContext;
}) {
  const t = useCopy();
  const tools = entries.filter((entry): entry is ToolItem => entry.kind === 'tool');
  const first = tools[0]?.call.id ?? '';
  const [open, setOpen] = usePersistedOpen(context.rowKey, `tools:${first}`);
  const [shown, setShown] = useState(GROUP_STEP);
  const count = tools.length;
  const form = pluralForm(count);
  const formatted = formatCount(count);
  const names = namesOf(tools, t);
  const left = Math.min(GROUP_STEP, count - shown);
  return (
    <Disclosure
      showLabel={
        earlier
          ? t(`code.agent.toolGroup.earlier.${form}`, { count: formatted, names })
          : t(`code.agent.toolGroup.show.${form}`, { count: formatted, names })
      }
      hideLabel={
        earlier
          ? t(`code.agent.toolGroup.hideEarlier.${form}`, { count: formatted })
          : t(`code.agent.toolGroup.hide.${form}`, { count: formatted })
      }
      lazy
      open={open}
      onOpenChange={setOpen}
    >
      <Stack gap="2">
        {shownEntries(entries, shown).map((entry) => (
          <FlowItem key={keyOf(entry)} item={entry} context={context} />
        ))}
        {left > 0 ? (
          <div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setShown((value) => value + GROUP_STEP);
              }}
            >
              {t(`code.agent.toolGroup.more.${pluralForm(left)}`, { count: formatCount(left) })}
            </Button>
          </div>
        ) : null}
      </Stack>
    </Disclosure>
  );
}

/** One item of a reply, drawn as the desk draws it. */
export function FlowItem({ item, context }: { readonly item: ReplyFlowItem; readonly context: RowContext }) {
  const { draw } = context;
  switch (item.kind) {
    case 'agent':
      return draw?.agent === undefined ? null : draw.agent(item.part);
    case 'tool':
      return <ToolRun item={item} streaming={context.streaming} rowKey={context.rowKey} whole={context.whole} />;
    case 'thinking':
      return <ReplyReasoning message={context.message} item={item} rowKey={context.rowKey} whole={context.whole} />;
    case 'text':
      return draw?.text === undefined ? <ReplyWords item={item} /> : draw.text(item);
    case 'part':
      return draw?.part === undefined ? null : draw.part(item);
  }
}

/** The reply, everything it draws in the order it happened. */
export function ReplyTools({
  message,
  rowKey,
  whole = null,
  draw,
  draws,
  fold = true,
}: {
  readonly message: Message;
  /** The transcript row the reply is (its cards' open states are kept there). */
  readonly rowKey: string;
  /** Where the reply is read whole when a card's text is a preview; null: it never is. */
  readonly whole?: WholeSource | null;
  /** What the tab draws its own way (`FlowDrawers`). */
  readonly draw?: FlowDrawers;
  /** Which parts the tab draws at all (`replyFlow`); absent, the Code tab's. */
  readonly draws?: ReplyFlowOptions['draws'];
  /**
   * Whether its calls fold under one row (`flowRows`; the Code tab's, default). The Chat tab keeps a card per call,
   * as it always drew them: its replies make a few, where a coding session's make hundreds.
   */
  readonly fold?: boolean;
}) {
  const streaming = message.status === 'streaming';
  const context: RowContext = { message, streaming, rowKey, whole, draw };
  // What the transcript hides (./transcript-filter.ts): filtered before folding, so hidden calls make no group.
  const hidden = use(ReplyFilterContext);
  const items = filterReply(replyFlow(message, draws), hidden);
  const rows: readonly FlowRow[] = fold ? flowRows(items, streaming, LIVE_TAIL) : items;
  return rows.map((row) =>
    row.kind === 'group' ? (
      <ToolGroup key={keyOf(row)} entries={row.entries} earlier={row.earlier} context={context} />
    ) : (
      <FlowItem key={keyOf(row)} item={row} context={context} />
    ),
  );
}
