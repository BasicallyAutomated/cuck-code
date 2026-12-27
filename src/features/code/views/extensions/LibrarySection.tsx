/**
 * The project's tool library (A5.6): every kept version (the project's and the organisation's), and the tools agents
 * wrote in this project's sessions, waiting for a person to read their script and keep them (./PromoteDialog.tsx).
 * Loading, error, empty and populated through StateView.
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { LibraryTool, WrittenToolCandidate } from '../../../../api/contract/index.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  Inline,
  ListRow,
  RowList,
  SettingsSection,
  Skeleton,
  Stack,
  StateView,
  Text,
} from '@cuckcode/ui';
import { PromoteDialog } from './PromoteDialog.tsx';
import { extensionsKey } from './queries.ts';

export function LibrarySection({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const { api } = useServices();
  const [reviewing, setReviewing] = useState<WrittenToolCandidate | null>(null);
  const library = useQuery({
    queryKey: extensionsKey(projectId, 'library'),
    queryFn: ({ signal }) => api.getToolLibrary(projectId, { signal }),
  });
  return (
    <SettingsSection
      id="code-extensions-library"
      headingLevel={3}
      title={t('code.extensions.library.title')}
      description={t('code.extensions.library.description')}
    >
      <StateView
        state={toAsyncState(library, () => void library.refetch())}
        label={t('code.extensions.library.title')}
        errorTitle={t('code.extensions.library.errorTitle')}
        isEmpty={(data) => data.tools.length === 0 && data.candidates.length === 0}
        empty={{
          icon: 'tool',
          title: t('code.extensions.library.empty'),
          description: t('code.extensions.library.emptyDescription'),
        }}
        loading={<Skeleton lines={3} />}
      >
        {(data) => (
          <Stack gap="3">
            {data.candidates.length === 0 ? null : (
              <Stack gap="2">
                <Text weight="semibold">{t('code.extensions.library.candidates')}</Text>
                <RowList label={t('code.extensions.library.candidatesLabel')}>
                  {data.candidates.map((candidate) => (
                    <ListRow
                      key={`${candidate.sessionId}:${candidate.name}`}
                      title={candidate.name}
                      titleMono
                      description={candidate.description}
                      meta={[{ id: 'language', label: candidate.language, mono: true }]}
                      {...(data.canPromote.project || data.canPromote.org
                        ? {
                            trailing: (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                  setReviewing(candidate);
                                }}
                              >
                                {t('code.extensions.library.promote')}
                              </Button>
                            ),
                          }
                        : {})}
                    />
                  ))}
                </RowList>
              </Stack>
            )}
            <RowList
              label={t('code.extensions.library.listLabel')}
              isEmpty={data.tools.length === 0}
              empty={t('code.extensions.library.empty')}
            >
              {data.tools.map((tool) => (
                <ListRow
                  key={tool.id}
                  title={tool.name}
                  titleMono
                  description={tool.description}
                  meta={metaOf(tool, t)}
                  badges={
                    <Inline>
                      <Badge tone={tool.scope === 'org' ? 'accent' : 'neutral'}>
                        {t(`code.extensions.library.scope.${tool.scope}`)}
                      </Badge>
                      <Badge>{t('code.extensions.library.version', { version: String(tool.version) })}</Badge>
                    </Inline>
                  }
                />
              ))}
            </RowList>
          </Stack>
        )}
      </StateView>
      {reviewing === null || library.data === undefined ? null : (
        <PromoteDialog
          candidate={reviewing}
          canPromote={library.data.canPromote}
          projectId={projectId}
          onClose={() => {
            setReviewing(null);
          }}
        />
      )}
    </SettingsSection>
  );
}

function metaOf(tool: LibraryTool, t: ReturnType<typeof useCopy>) {
  return [
    { id: 'reviewed', label: t('code.extensions.library.reviewedBy', { name: tool.reviewedBy }), time: tool.createdAt },
    { id: 'language', label: tool.language, mono: true },
  ];
}
