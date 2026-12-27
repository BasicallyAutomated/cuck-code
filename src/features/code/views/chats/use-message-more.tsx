/**
 * A projectless chat's own More rows on its messages (the Chat tab's, on the one chat: ../../../../app/chat-surface/
 * actions/more-items.tsx): Copy link (`reach.deepLinks`: `/l/message/<chat>/<message>`, which opens the chat at that
 * message), Report on a reply (`moderation.report`: the report dialog, the message named in its chat) and the plugins'
 * message actions (`plugins.runtime`). With every switch off: none, and no dialog.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { CAPABILITIES } from '../../../../../config/capabilities.ts';
import type { MessageMore } from '../../../../app/chat-surface/actions/more-context.ts';
import { useCopyLink } from '../../../../app/deep-links/use-link.ts';
import { LazyReportFlow } from '../../../../app/moderation/LazyReportFlow.tsx';
import { useCopy } from '../../../../copy/index.ts';

const OFFERED = CAPABILITIES.reach.deepLinks || CAPABILITIES.moderation.report || CAPABILITIES.plugins.runtime;

export function useMessageMore(sessionId: string): { readonly more: MessageMore | null; readonly dialog: ReactNode } {
  const t = useCopy();
  const copy = useCopyLink();
  const [reporting, setReporting] = useState<string | null>(null);
  const more = useMemo<MessageMore | null>(
    () =>
      OFFERED
        ? {
            ...(CAPABILITIES.reach.deepLinks
              ? {
                  copyLink: (message) => {
                    copy('message', [sessionId, message.id]);
                  },
                }
              : {}),
            ...(CAPABILITIES.moderation.report
              ? {
                  report: (message) => {
                    setReporting(message.id);
                  },
                }
              : {}),
          }
        : null,
    [copy, sessionId],
  );
  const dialog = CAPABILITIES.moderation.report ? (
    <LazyReportFlow
      target={reporting === null ? null : { kind: 'message', id: reporting, conversationId: sessionId }}
      title={t('moderation.report.reply')}
      person={null}
      onClose={() => {
        setReporting(null);
      }}
    />
  ) : null;
  return { more, dialog };
}
