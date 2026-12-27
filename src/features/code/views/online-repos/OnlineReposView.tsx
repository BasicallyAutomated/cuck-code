/**
 * The online repositories panel: the project's repositories on GitHub or any Git host, in the four states of
 * GET …/online-repos (loading, error, empty, the list), with "Add a repository" above them.
 */
import { Button, Heading, Inline, ScrollArea, Stack, StateView, Text } from '@cuckcode/ui';
import { useCallback, useState } from 'react';
import type { OnlineReposData } from '../../../../api/contract/index.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { AddRepoDialog } from './AddRepoDialog.tsx';
import { RepoItem } from './RepoItem.tsx';
import { useOnlineRepos } from './use-online-repos.ts';

const isEmpty = (data: OnlineReposData): boolean => data.repos.length === 0;

/** The open project's repositories (the side bar's panel). */
export function OnlineReposView() {
  const { project, agent } = useWorkspace();
  return (
    <OnlineReposList
      projectId={project.id}
      onAsk={(request) => {
        void agent.send(request);
      }}
    />
  );
}

export function OnlineReposList(props: { readonly projectId: string; readonly onAsk: (request: string) => void }) {
  const { projectId, onAsk } = props;
  const t = useCopy();
  const query = useOnlineRepos(projectId);
  const [adding, setAdding] = useState(false);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, retry);
  return (
    <ScrollArea label={t('onlineRepos.title')} focusable>
      <Stack as="section" gap="4" aria-labelledby="online-repos-title">
        <Stack gap="2">
          <Heading level={2} size="lg" id="online-repos-title">
            {t('onlineRepos.title')}
          </Heading>
          <Text tone="subtle">{t('onlineRepos.intro')}</Text>
          <Inline gap="2">
            <Button
              icon="plus"
              onClick={() => {
                setAdding(true);
              }}
            >
              {t('onlineRepos.add.button')}
            </Button>
          </Inline>
        </Stack>
        <StateView
          state={state}
          label={t('onlineRepos.regionLabel')}
          isEmpty={isEmpty}
          empty={{
            icon: 'branch',
            title: t('onlineRepos.empty.title'),
            description: t('onlineRepos.empty.description'),
          }}
          errorTitle={t('onlineRepos.errorTitle')}
        >
          {(data) => (
            <Stack as="ul" gap="3">
              {data.repos.map((repo) => (
                <RepoItem key={repo.id} projectId={projectId} repo={repo} branch={data.branch} onAsk={onAsk} />
              ))}
            </Stack>
          )}
        </StateView>
        {adding ? <AddRepoDialog projectId={projectId} open={adding} onOpenChange={setAdding} /> : null}
      </Stack>
    </ScrollArea>
  );
}
