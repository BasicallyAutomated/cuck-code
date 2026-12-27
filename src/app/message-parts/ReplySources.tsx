/**
 * A reply's sources (its `citation` parts, capability `chat.citations`): the numbered list under the reply (chat-ui
 * SourceList), and the list its words' numbered markers read (MarkdownCitationsContext). The one chat's reply drawing
 * shows them (an imported chat keeps them on its turn: server/features/sessions/turn-parts.ts); a reply still being
 * written lists them once it has ended.
 */
import { useMemo, type ReactNode } from 'react';
import { SourceList } from '@cuckcode/chat-ui';
import type { CitationSource } from '@cuckcode/ui';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { Message } from '../../api/contract/index.ts';
import { MarkdownCitationsContext } from '../markdown/index.ts';

const NONE: readonly CitationSource[] = [];

/** The reply's sources in the order it gave them (none with `chat.citations` off). */
function sourcesOf(message: Message): readonly CitationSource[] {
  if (!CAPABILITIES.chat.citations) return NONE;
  const sources = (message.parts ?? []).flatMap((part) =>
    part.type === 'citation'
      ? [
          {
            id: part.id,
            title: part.title,
            url: part.url,
            ...(part.snippet === undefined ? {} : { snippet: part.snippet }),
          },
        ]
      : [],
  );
  return sources.length === 0 ? NONE : sources;
}

/** The reply's drawing (`children`) with its sources: read by its markers, listed under it once it has ended. */
export function WithReplySources({ message, children }: { readonly message: Message; readonly children: ReactNode }) {
  const sources = useMemo(() => sourcesOf(message), [message]);
  if (sources.length === 0) return children;
  return (
    <MarkdownCitationsContext value={sources}>
      {children}
      {message.status === 'streaming' ? null : <SourceList sources={sources} />}
    </MarkdownCitationsContext>
  );
}
