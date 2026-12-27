/**
 * Trust and safety in an open conversation (capability group `moderation`, glue over src/app/moderation):
 *  - the rows' actions (RowModerationContext): Report a message or an assistant reply, Block its author (asked first);
 *  - the header's More menu items: Mute / Unmute notifications for the conversation, and in a direct conversation
 *    Report and Block / Unblock the other person (a group or a channel: Report conversation);
 *  - the report dialog (ReportFlow) to render once.
 * Every outcome is announced or toasted. With both switches off it returns no items, no context and no dialog.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { Conversation, Id, ReportTarget } from '../../api/contract/index.ts';
import type { RowKey } from '../../app/markdown/index.ts';
import { muteOf, useBlock, useBlockedIds, useMute, useMutes } from '../../app/moderation/queries.ts';
import { LazyReportFlow } from '../../app/moderation/LazyReportFlow.tsx';
import { useCopy, type CopyText } from '../../copy/index.ts';
import { useConfirm, useToast, type MenuItemSpec } from '@cuckcode/ui';
import type { TimelineIndex } from './state/timeline-index.ts';
import type { RowModeration } from './timeline/moderation-context.ts';

interface Reporting {
  readonly target: ReportTarget;
  readonly title: CopyText;
  readonly person: string | null;
}

export interface ConversationModeration {
  readonly rows: RowModeration | null;
  readonly menuItems: readonly MenuItemSpec[];
  readonly dialog: ReactNode;
}

export function useConversationModeration(options: {
  readonly conversationId: Id;
  readonly record: Conversation | undefined;
  readonly index: TimelineIndex;
  readonly meId: Id | null;
}): ConversationModeration {
  const { conversationId, record, index, meId } = options;
  const t = useCopy();
  const toast = useToast();
  const confirm = useConfirm();
  const { mutate: setBlocked } = useBlock();
  const { mutate: setMuted } = useMute();
  const mutes = useMutes();
  const blocked = useBlockedIds();
  const [reporting, setReporting] = useState<Reporting | null>(null);

  const people = useMemo(() => new Map((record?.participants ?? []).map((person) => [person.id, person])), [record]);
  const latest = useRef({ index, people, conversationId });
  useEffect(() => {
    latest.current = { index, people, conversationId };
  });

  const askBlock = useCallback(
    (personId: Id, name: string): void => {
      void confirm({
        title: t('moderation.block.confirmTitle', { name }),
        description: t('moderation.block.confirmDescription'),
        confirmLabel: t('moderation.block.confirm'),
        tone: 'danger',
      }).then((yes) => {
        if (!yes) return;
        setBlocked(
          { personId, blocked: true },
          {
            onSuccess: () => {
              toast.show({ title: t('moderation.block.blocked', { name }), tone: 'success' });
            },
            onError: () => {
              toast.show({ title: t('moderation.block.failed'), tone: 'danger' });
            },
          },
        );
      });
    },
    [setBlocked, confirm, t, toast],
  );

  const rows = useMemo<RowModeration | null>(() => {
    if (!CAPABILITIES.moderation.report && !CAPABILITIES.moderation.blockMute) return null;
    const messageOf = (slot: RowKey) => latest.current.index.get(slot)?.message;
    return {
      report: (slot) => {
        const message = messageOf(slot);
        if (message === undefined) return;
        const author = message.author === undefined ? undefined : latest.current.people.get(message.author.id);

        setReporting({
          target: { kind: 'message', id: message.id, conversationId: latest.current.conversationId },
          title: message.role === 'assistant' ? t('moderation.report.reply') : t('moderation.report.message'),
          person: author?.kind === 'user' ? author.displayName : null,
        });
      },
      block: (slot) => {
        const author = messageOf(slot)?.author;
        const person = author === undefined ? undefined : latest.current.people.get(author.id);
        if (person !== undefined) askBlock(person.id, person.displayName);
      },
    };
  }, [askBlock, t]);

  const menuItems = useMemo<MenuItemSpec[]>(() => {
    if (record === undefined) return [];
    const items: MenuItemSpec[] = [];
    if (CAPABILITIES.moderation.blockMute && record.kind !== 'assistant') {
      const target = { kind: 'conversation' as const, id: record.id };
      const current = muteOf(mutes, target);
      items.push({
        id: 'mute',
        label: current === undefined ? t('moderation.mute.conversation') : t('moderation.mute.unmuteConversation'),
        icon: 'mute',
        onSelect: () => {
          setMuted(
            { target, mute: current },
            {
              onSuccess: () => {
                toast.show({
                  title:
                    current === undefined
                      ? t('moderation.mute.muted', { name: record.title })
                      : t('moderation.mute.unmuted', { name: record.title }),
                });
              },
              onError: () => {
                toast.show({ title: t('moderation.mute.failed'), tone: 'danger' });
              },
            },
          );
        },
      });
    }
    const other =
      record.kind === 'direct'
        ? record.participants.find((person) => person.id !== meId && person.kind === 'user')
        : undefined;
    if (CAPABILITIES.moderation.report && record.kind !== 'assistant') {
      items.push({
        id: 'report',
        label:
          other === undefined
            ? t('moderation.report.conversation')
            : t('moderation.report.person', { name: other.displayName }),
        icon: 'report',
        onSelect: () => {
          setReporting(
            other === undefined
              ? {
                  target: { kind: 'conversation', id: record.id },
                  title: t('moderation.report.conversation'),
                  person: null,
                }
              : {
                  target: { kind: 'person', id: other.id },
                  title: t('moderation.report.person', { name: other.displayName }),
                  person: other.displayName,
                },
          );
        },
      });
    }
    if (CAPABILITIES.moderation.blockMute && other !== undefined) {
      const isBlocked = blocked.has(other.id);
      items.push({
        id: 'block',
        label: isBlocked
          ? t('moderation.block.unblockAction', { name: other.displayName })
          : t('moderation.block.action', { name: other.displayName }),
        icon: 'block',
        ...(isBlocked ? {} : { danger: true }),
        onSelect: () => {
          if (!isBlocked) {
            askBlock(other.id, other.displayName);
            return;
          }
          setBlocked(
            { personId: other.id, blocked: false },
            {
              onSuccess: () => {
                toast.show({ title: t('moderation.block.unblocked', { name: other.displayName }) });
              },
            },
          );
        },
      });
    }
    return items;
  }, [record, meId, mutes, blocked, setMuted, setBlocked, askBlock, t, toast]);

  const dialog = CAPABILITIES.moderation.report ? (
    <LazyReportFlow
      target={reporting?.target ?? null}
      title={reporting?.title ?? t('moderation.report.message')}
      person={reporting?.person ?? null}
      onClose={() => {
        setReporting(null);
      }}
    />
  ) : null;

  return { rows, menuItems, dialog };
}
