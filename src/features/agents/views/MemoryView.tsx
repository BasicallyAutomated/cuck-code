/**
 * The Memory module (the deep view; placed by config/workbench.ts, the Lab by default): every note the app keeps,
 * about the person, a project, a machine or the whole app, with an "Applies to" filter (the shared notes list,
 * src/app/memory, in its `all` mode: add, edit, forget, review, history). Says so when memory is off for the account
 * (Personalization). A conversation turns memory off for itself in the composer's tools (`chat.contextTools`).
 * Settings › Projects & data › Memory holds the switch and a count, and links here.
 */
import { lazy, Suspense } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useServices } from '../../../app/services.ts';
import { useCopy } from '../../../copy/index.ts';
import { Callout, Spinner, Stack } from '@cuckcode/ui';
import { personalizationQuery } from '../queries.ts';

// The shared notes list (src/app/memory) is its own chunk: it carries the tabs, the history dialog and the edit form.
const MemoryNotes = lazy(() =>
  import('../../../app/memory/MemoryNotes.tsx').then((module) => ({ default: module.MemoryNotes })),
);

export function MemoryView() {
  const t = useCopy();
  const { api } = useServices();
  const personalization = useQuery(personalizationQuery(api));
  return (
    <Stack gap="4">
      {personalization.data?.useMemory === false ? <Callout tone="accent">{t('agents.memory.off')}</Callout> : null}
      <Suspense fallback={<Spinner label={t('agents.memory.regionLabel')} />}>
        <MemoryNotes mode="all" />
      </Suspense>
    </Stack>
  );
}
