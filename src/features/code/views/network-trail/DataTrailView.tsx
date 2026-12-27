/**
 * "Where this project's information went" (A4b.5): the project's data trail (every time something left it for an AI
 * vendor, a web search or page, a registry, a remote or another service, and every time a block kept it in), beside
 * the blocks that apply to it. A project manager changes the project's own blocks here; the organisation's are shown
 * read-only (Admin › Governance changes them). Everyone who can see the project reads both.
 */
import { useQuery } from '@tanstack/react-query';
import { useServices } from '../../../../app/services.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Callout, ScrollArea, Skeleton, Stack, StateView, Text } from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';
import { BlockSettings } from './BlockSettings.tsx';
import { dataTrailKey } from './keys.ts';
import { TrailList } from './TrailList.tsx';

/** The trail is re-read this often while the tab is open (a turn's calls show up as it runs). */
const REFRESH_MS = 15_000;

export function DataTrailView() {
  const t = useCopy();
  const { api } = useServices();
  const { project } = useWorkspace();
  const trail = useQuery({
    queryKey: dataTrailKey(project.id),
    queryFn: ({ signal }) => api.getCodeProjectDataTrail(project.id, { signal }),
    refetchInterval: REFRESH_MS,
  });
  // Empty is said inside (the trail's own list): a new project's manager still needs the blocks form.
  const state = toAsyncState(trail, () => void trail.refetch());
  return (
    <ScrollArea label={t('code.dataTrail.label')} focusable>
      <StateView
        state={state}
        label={t('code.dataTrail.region')}
        errorTitle={t('code.dataTrail.unavailable')}
        loading={<Skeleton lines={6} />}
      >
        {(data) => (
          <Stack gap="4" padding="3">
            <Text tone="muted">{t('code.dataTrail.intro')}</Text>
            {data.enforcement === 'local' ? (
              <Callout tone="warning" icon="warning" title={t('code.dataTrail.localTitle')}>
                {t('code.dataTrail.localBody')}
              </Callout>
            ) : null}
            {/* Keyed by the saved blocks: a save elsewhere (another tab, another person) resets the form. */}
            <BlockSettings
              key={data.projectBlocks.map((block) => block.id).join()}
              projectId={project.id}
              trail={data}
            />
            <TrailList
              items={data.items}
              refreshing={trail.isFetching}
              onRefresh={() => {
                void trail.refetch();
              }}
            />
          </Stack>
        )}
      </StateView>
    </ScrollArea>
  );
}
