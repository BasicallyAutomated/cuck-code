/**
 * The Chat tab's own More rows on a message of the one chat (one chat, lane 15d: the Chat tab loses nothing on
 * sessions): Copy link (`reach.deepLinks`), Report on a reply (`moderation.report`) and the plugins' message actions
 * (`plugins.runtime`), after Resend and Fork in one More menu (the shared actions' `extraItems`). A surface offers
 * them by providing `MessageMoreContext` (the Chat tab's chat on sessions); a row with none (the Code desk, the phone)
 * draws the plain actions and asks the plugins nothing.
 *
 * Copy link is not offered on a failed reply, Report on neither a failed reply nor the person's own words, as in the
 * Chat tab's rows (src/features/chat/timeline/MessageRow.tsx).
 */
import { useMemo, type ComponentProps } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { Message } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import type { MenuItemSpec } from '@cuckcode/ui';
import { usePluginMessageActions } from '../../plugins/index.ts';
import { ChatMessageActions } from './ChatMessageActions.tsx';
import type { MessageMore } from './more-context.ts';

const NO_ITEMS: readonly MenuItemSpec[] = [];

/** A message's plugin actions (none with plugins off: the switch picks the hook, so the build drops the runtime). */
const usePluginItems: (message: Message) => readonly MenuItemSpec[] = CAPABILITIES.plugins.runtime
  ? (message) => {
      const { id, role, content } = message;
      const ref = useMemo(
        () => ({ id, role: role === 'user' ? 'user' : 'assistant', text: content }) as const,
        [id, role, content],
      );
      return usePluginMessageActions(ref);
    }
  : () => NO_ITEMS;

/** The shared actions with the surface's own rows (`more`) after Resend and Fork. */
export function ChatMessageActionsWithMore({
  more,
  ...props
}: ComponentProps<typeof ChatMessageActions> & { readonly more: MessageMore }) {
  const t = useCopy();
  const { message } = props;
  const plugins = usePluginItems(message);
  const failed = message.status === 'error';
  const { copyLink, report } = more;
  const items = useMemo<readonly MenuItemSpec[]>(
    () => [
      ...(copyLink === undefined || failed
        ? []
        : [
            {
              id: 'copy-link',
              label: t('reach.link.copy'),
              icon: 'link' as const,
              onSelect: () => {
                copyLink(message);
              },
            },
          ]),
      ...(report === undefined || failed || message.role !== 'assistant'
        ? []
        : [
            {
              id: 'report',
              label: t('moderation.report.reply'),
              icon: 'report' as const,
              onSelect: () => {
                report(message);
              },
            },
          ]),
      ...plugins,
    ],
    [copyLink, report, failed, message, plugins, t],
  );
  return <ChatMessageActions {...props} extraItems={items} />;
}
