/**
 * The apps a reply made or changed (`app` parts; capability `apps.inChat`), one AppCard each, under its text: Open
 * shows the app beside the conversation, and "Open in Apps" links to its page when the Apps tab ships. A child of the
 * memoized MessageRow: it reads the canvas through a stable context, so opening or closing never re-renders a row.
 */
import { use, useRef } from 'react';
import { useCopy } from '../../../copy/index.ts';
import { Stack } from '@cuckcode/ui';
import { AppCard } from '@cuckcode/chat-ui';
import type { AppPart } from './canvas-state.ts';
import { CanvasCardsContext } from './context.ts';

export function ReplyApps({ apps }: { readonly apps: readonly AppPart[] }) {
  return (
    <Stack gap="2">
      {apps.map((part) => (
        <ReplyApp key={`${part.appId}:${String(part.version)}`} part={part} />
      ))}
    </Stack>
  );
}

function ReplyApp({ part }: { readonly part: AppPart }) {
  const t = useCopy();
  const canvas = use(CanvasCardsContext);
  const openRef = useRef<HTMLButtonElement>(null);
  const appsPath = canvas?.appsPath(part.appId) ?? null;
  return (
    <AppCard
      title={part.title}
      action={part.action}
      summary={part.summary}
      openRef={openRef}
      onOpen={() => {
        canvas?.openApp(part.appId, openRef.current);
      }}
      {...(appsPath === null ? {} : { link: { to: appsPath, label: t('chat.apps.openInApps') } })}
    />
  );
}
