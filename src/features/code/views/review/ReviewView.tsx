/**
 * The review view (A2b.10; DESIGN § Lanes, § Merging): each task's own branch and what it changed against its base,
 * for a person to review before the merge queue takes it. Lists the project's task lanes (`listCodeLanes`, branches
 * `task/<taskId>/<slug>`), and for the one picked its review (`getCodeTaskReview`): the branch, ahead/behind, test
 * state and merge readiness, its commits (the agent's marked), and each changed file with its diff, one at a time;
 * then the optional push to an outside remote (./PushForm.tsx). Above them, the reviewer findings (A5.48,
 * ./findings/FindingsSection.tsx): what the fresh-context diff reviewer found and the person's decisions on it.
 * Server projects only. Registered by ./panel.ts.
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { parseHunks } from '../../../../../packages/tool-host/src/lib/diff.ts';
import { MAX_PAGE_LIMIT, type CodeTaskReview, type CodeTaskReviewFile } from '../../../../api/contract/index.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  ChangesList,
  DiffHunks,
  EmptyState,
  ErrorState,
  Heading,
  Inline,
  ScrollArea,
  Select,
  Skeleton,
  Stack,
  Text,
  type ChangedFile,
} from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';
import { FindingsSection } from './findings/FindingsSection.tsx';
import { PushForm } from './PushForm.tsx';
import { taskLanes } from './task-lanes.ts';

const changed = (file: CodeTaskReviewFile): ChangedFile => ({
  path: file.path,
  state: file.status,
  ...(file.previousPath === null ? {} : { oldPath: file.previousPath }),
  ...(file.additions === null ? {} : { added: file.additions }),
  ...(file.deletions === null ? {} : { removed: file.deletions }),
});

function FileDiff({ file }: { readonly file: CodeTaskReviewFile }) {
  const t = useCopy();
  const hunks = file.patch === '' ? null : parseHunks(file.patch);
  return (
    <div data-ui="review-diff">
      <Stack gap="2">
        {hunks === null ? (
          <Text size="sm" tone="muted">
            {t('code.review.noPatch')}
          </Text>
        ) : (
          <DiffHunks label={t('code.review.fileDiff', { path: file.path })} hunks={hunks} />
        )}
        {file.truncated ? (
          <Text size="sm" tone="warning">
            {t('code.review.truncated')}
          </Text>
        ) : null}
      </Stack>
    </div>
  );
}

/** One task's review (exported for the walk: it renders from data, no request). */
export function TaskReviewPane({ review }: { readonly review: CodeTaskReview }) {
  const t = useCopy();
  const [selected, setSelected] = useState<string | null>(review.files[0]?.path ?? null);
  const file = review.files.find((entry) => entry.path === selected);
  return (
    <div data-ui="task-review">
      <Stack gap="4">
        <Stack gap="1">
          <Heading level={3}>{review.title}</Heading>
          <Text mono size="sm" tone="muted" truncate>
            {t('code.review.branch', { branch: review.branch, base: review.base })}
          </Text>
          <Inline gap="2" wrap>
            <Badge tone="accent">{t(`code.lanes.status.${review.status}`)}</Badge>
            <Badge>
              {review.ahead === null || review.behind === null
                ? t('code.lanes.unknownCounts')
                : t('code.lanes.aheadBehind', { ahead: review.ahead, behind: review.behind, base: review.base })}
            </Badge>
            <Badge tone={review.testState === 'passed' ? 'success' : review.testState === null ? 'neutral' : 'warning'}>
              {review.testState === null ? t('code.lanes.tests.none') : t(`code.lanes.tests.${review.testState}`)}
            </Badge>
            <Badge tone={review.mergeReady ? 'success' : 'neutral'}>
              {review.mergeReady ? t('code.lanes.mergeReady') : t('code.lanes.notReady')}
            </Badge>
          </Inline>
        </Stack>
        <Stack gap="2" as="section" aria-label={t('code.review.commits')}>
          <Heading level={4}>{t('code.review.commits')}</Heading>
          {review.commits.length === 0 ? (
            <Text size="sm" tone="muted">
              {t('code.review.noCommits')}
            </Text>
          ) : (
            <Stack gap="1" as="ul">
              {review.commits.map((commit) => (
                <Stack gap="0" as="li" key={commit.sha}>
                  <Text>{commit.subject}</Text>
                  <Text size="sm" tone="muted" mono>
                    {commit.sha.slice(0, 7)} · {commit.author}
                    {commit.sessionId === null ? '' : ` · ${t('code.review.byAgent')}`}
                  </Text>
                </Stack>
              ))}
            </Stack>
          )}
        </Stack>
        <Stack gap="2" as="section" aria-label={t('code.review.files')}>
          <Heading level={4}>{t('code.review.files')}</Heading>
          <ChangesList
            label={t('code.review.files')}
            files={review.files.map(changed)}
            selectedPath={selected}
            empty={t('code.review.noFiles')}
            onSelect={(picked) => {
              setSelected(picked.path);
            }}
          />
          {file === undefined ? null : <FileDiff key={file.path} file={file} />}
        </Stack>
        <PushForm projectId={review.projectId} taskId={review.taskId} />
      </Stack>
    </div>
  );
}

function TaskReviewLoader({ taskId }: { readonly taskId: string }) {
  const t = useCopy();
  const { api } = useServices();
  const { project, keys } = useWorkspace();
  const review = useQuery({
    queryKey: [...keys.root, 'task-review', taskId] as const,
    queryFn: ({ signal }) => api.getCodeTaskReview(project.id, taskId, { signal }),
  });
  if (review.status === 'pending') return <Skeleton lines={6} />;
  if (review.status === 'error') {
    return (
      <ErrorState
        compact
        title={t('code.review.errorTitle')}
        error={toApiErrorBody(review.error)}
        onRetry={() => void review.refetch()}
      />
    );
  }
  return <TaskReviewPane review={review.data} />;
}

/** The task lanes and the picked one's review (no scroll area of its own: the view's). */
function TaskReviews() {
  const t = useCopy();
  const { api } = useServices();
  const { project, keys } = useWorkspace();
  const [picked, setPicked] = useState<string | null>(null);
  const lanes = useQuery({
    queryKey: [...keys.root, 'lanes'] as const,
    queryFn: ({ signal }) => api.listCodeLanes(project.id, { limit: MAX_PAGE_LIMIT }, { signal }),
  });
  if (lanes.status === 'pending') return <Skeleton lines={4} />;
  if (lanes.status === 'error') {
    return (
      <ErrorState
        compact
        title={t('code.review.errorTitle')}
        error={toApiErrorBody(lanes.error)}
        onRetry={() => void lanes.refetch()}
      />
    );
  }
  const tasks = taskLanes(lanes.data.data);
  const first = tasks.at(-1);
  if (first === undefined) {
    return (
      <EmptyState icon="branch" title={t('code.review.empty.title')} description={t('code.review.empty.description')} />
    );
  }
  const taskId = tasks.some((task) => task.taskId === picked) && picked !== null ? picked : first.taskId;
  return (
    <Stack gap="4">
      {tasks.length > 1 ? (
        <Select
          label={t('code.review.pick')}
          value={taskId}
          options={tasks.map((task) => ({
            value: task.taskId,
            label: t('code.review.option', { title: task.lane.title }),
          }))}
          onChange={setPicked}
        />
      ) : null}
      <TaskReviewLoader key={taskId} taskId={taskId} />
    </Stack>
  );
}

export function ReviewView() {
  const t = useCopy();
  return (
    <ScrollArea label={t('code.review.label')} focusable>
      <Stack gap="4" padding="2">
        <FindingsSection />
        <TaskReviews />
      </Stack>
    </ScrollArea>
  );
}
