/**
 * Spaces: instructions and files shared by the chats created in them ("projects as context"; named so it never
 * clashes with the coding workspace's projects). ItemCards with their file and chat counts; "New space" creates
 * one (FieldsDialog); a card opens its details (SpaceSheet, `?space=`): instructions, files, chats.
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useCallback } from 'react';
import type { SpaceInput, SpaceList } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toAsyncState } from '../../../app/shell/index.ts';
import { useUrlOverlay } from '../../../app/url-overlay.ts';
import { useCopy } from '../../../copy/index.ts';
import { Button, Grid, Inline, ItemCard, Stack, StateView, useAnnounce } from '@cuckcode/ui';
import { AGENTS_DETAIL_PARAMS } from '../params.ts';
import { AGENTS_KEYS, spacesQuery } from '../queries.ts';
import { counted } from '../status.ts';
import { useAgentMutation } from '../use-agents.ts';
import { LazyFieldsDialog } from './lazy-fields-dialog.ts';
import { useCreateDialog, useOpenCreated } from '../use-create-dialog.ts';

// Sheets load when first opened: the list is what the view shows first.
const SpaceSheet = lazy(() => import('./SpaceSheet.tsx').then((module) => ({ default: module.SpaceSheet })));

const CREATE_KEY = ['agents', 'spaces', 'create'] as const;

/** The ids of the dialog's fields start with this. */
const FIELD_PREFIX = 'agents-space';

export function SpacesView() {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(spacesQuery(api));
  const sheet = useUrlOverlay(AGENTS_DETAIL_PARAMS.space);
  const announce = useAnnounce();
  const [creating, setCreating] = useCreateDialog();
  const openCreated = useOpenCreated(AGENTS_DETAIL_PARAMS.space);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const create = useAgentMutation({
    mutationKey: CREATE_KEY,
    run: (client, body: SpaceInput) => client.createSpace(body),
    failureTitle: 'agents.common.createFailed',
    onSuccess: (space, _vars, client) => {
      void client.invalidateQueries({ queryKey: AGENTS_KEYS.spaces });
      client.setQueryData(AGENTS_KEYS.space(space.id), space);
      announce(t('agents.common.saved', { name: space.name }));
      openCreated(space.id);
    },
  });

  return (
    <Stack gap="4">
      <Inline justify="end">
        <Button
          variant="primary"
          icon="plus"
          onClick={() => {
            setCreating(true);
          }}
        >
          {t('agents.spaces.newSpace')}
        </Button>
      </Inline>
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('agents.spaces.regionLabel')}
        isEmpty={(data: SpaceList) => data.spaces.length === 0}
        empty={{
          icon: 'space',
          title: t('agents.spaces.empty.title'),
          description: t('agents.spaces.empty.description'),
        }}
        errorTitle={t('agents.spaces.errorTitle')}
      >
        {(data) => (
          <Grid as="ul" minColumn="md" gap="4" aria-label={t('agents.spaces.listLabel')}>
            {data.spaces.map((space) => (
              <ItemCard
                key={space.id}
                as="li"
                icon="space"
                title={space.name}
                description={space.description}
                meta={[
                  { id: 'files', label: counted('agents.spaces.fileCount', space.fileCount), icon: 'file' },
                  {
                    id: 'chats',
                    label: counted('agents.spaces.chatCount', space.conversationCount),
                    icon: 'routeChat',
                  },
                  { id: 'updated', label: t('agents.common.updatedLabel'), time: space.updatedAt },
                ]}
                onOpen={() => {
                  sheet.open(space.id);
                }}
                openLabel={t('agents.common.details')}
              />
            ))}
          </Grid>
        )}
      </StateView>
      {creating ? (
        <Suspense fallback={null}>
          <LazyFieldsDialog<'name' | 'description' | 'instructions'>
            idPrefix={FIELD_PREFIX}
            title={t('agents.spaces.dialog.createTitle')}
            submitLabel={t('agents.spaces.dialog.create')}
            fields={[
              { key: 'name', label: t('agents.common.nameLabel'), required: t('agents.common.nameRequired') },
              { key: 'description', label: t('agents.common.descriptionLabel') },
              {
                key: 'instructions',
                label: t('agents.spaces.dialog.instructionsLabel'),
                description: t('agents.spaces.dialog.instructionsDescription'),
                rows: 4,
              },
            ]}
            pending={create.isPending}
            onSubmit={(values) => {
              create.mutate({
                name: values.name.trim(),
                description: values.description.trim(),
                instructions: values.instructions,
              });
            }}
            onClose={() => {
              setCreating(false);
            }}
          />
        </Suspense>
      ) : null}
      {sheet.value === null ? null : (
        <Suspense fallback={null}>
          <SpaceSheet spaceId={sheet.value} onClose={sheet.close} />
        </Suspense>
      )}
    </Stack>
  );
}
