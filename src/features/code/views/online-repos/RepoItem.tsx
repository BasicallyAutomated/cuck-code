/**
 * One online repository in the panel: where it is, how far it and the project are apart, the newest commits there, and
 * what can be done now: check, merge (only when git can do it cleanly), push (with a confirmation: others will read
 * it), remove. A merge that would conflict changes nothing and is handed to the open chat, where an agent can ask.
 */
import {
  Badge,
  Button,
  Callout,
  Card,
  Disclosure,
  Heading,
  Icon,
  IconButton,
  Inline,
  MetaLine,
  Stack,
  Text,
  useConfirm,
  useToast,
} from '@cuckcode/ui';
import { useState } from 'react';
import type { OnlineRepo } from '../../../../api/contract/index.ts';
import { formatCount } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useOnlineRepoActions } from './use-online-repos.ts';
import { fileList, shortUrl } from './words.ts';

const FILES_SHOWN = 6;

function Status({ repo }: { readonly repo: OnlineRepo }) {
  const t = useCopy();
  if (repo.incoming === null || repo.outgoing === null)
    return <Badge tone="neutral">{t('onlineRepos.status.unchecked')}</Badge>;
  if (repo.unrelated) return <Badge tone="warning">{t('onlineRepos.status.unrelated')}</Badge>;
  if (repo.incoming === 0 && repo.outgoing === 0)
    return <Badge tone="success">{t('onlineRepos.status.current')}</Badge>;
  return (
    <>
      {repo.incoming === 0 ? null : (
        <Badge tone="accent">{t('onlineRepos.status.incoming', { count: formatCount(repo.incoming) })}</Badge>
      )}
      {repo.conflicts.length === 0 ? null : <Badge tone="warning">{t('onlineRepos.status.conflicts')}</Badge>}
      {repo.outgoing === 0 || repo.credentialSecret === null ? null : (
        <Badge tone="neutral">{t('onlineRepos.status.outgoing', { count: formatCount(repo.outgoing) })}</Badge>
      )}
    </>
  );
}

function News({ repo }: { readonly repo: OnlineRepo }) {
  const t = useCopy();
  if (repo.commits.length === 0) return null;
  const older = (repo.incoming ?? 0) - repo.commits.length;
  return (
    <Disclosure showLabel={t('onlineRepos.news.show')} hideLabel={t('onlineRepos.news.hide')}>
      <Stack as="ul" gap="2">
        {repo.commits.map((commit) => (
          <Stack as="li" key={commit.sha} gap="1">
            <Text size="sm">{commit.title}</Text>
            <MetaLine
              items={[
                { id: 'sha', label: commit.sha.slice(0, 8), mono: true },
                { id: 'at', label: '', time: commit.at },
              ]}
            />
          </Stack>
        ))}
        {older <= 0 ? null : (
          <Inline as="li">
            <Text size="sm" tone="subtle">
              {t('onlineRepos.news.more', { count: formatCount(older) })}
            </Text>
          </Inline>
        )}
      </Stack>
    </Disclosure>
  );
}

export interface RepoItemProps {
  readonly projectId: string;
  readonly repo: OnlineRepo;
  /** The project's current branch; null: it has no commit yet, so nothing merges or pushes. */
  readonly branch: string | null;
  /** Sends a request to the open chat. */
  readonly onAsk: (request: string) => void;
}

export function RepoItem({ projectId, repo, branch, onAsk }: RepoItemProps) {
  const t = useCopy();
  const confirm = useConfirm();
  const toast = useToast();
  const { check, merge, push, remove } = useOnlineRepoActions(projectId);
  const [unsaved, setUnsaved] = useState<readonly string[]>([]);
  const busy = check.isPending || merge.isPending || push.isPending || remove.isPending;
  const conflicted = repo.conflicts.length > 0;
  const canMerge = branch !== null && (repo.incoming ?? 0) > 0 && !conflicted && !repo.unrelated;
  const canPush =
    branch !== null &&
    repo.credentialSecret !== null &&
    (repo.outgoing ?? 0) > 0 &&
    repo.incoming === 0 &&
    !repo.unrelated;

  const askToPush = async () => {
    const ok = await confirm({
      title: t('onlineRepos.push.title', { name: repo.name }),
      description: t('onlineRepos.push.description', { branch: branch ?? '', url: shortUrl(repo.url) }),
      confirmLabel: t('onlineRepos.push.confirm'),
    });
    if (!ok) return;
    push.mutate(repo.id, {
      onSuccess: () => {
        toast.show({ title: t('onlineRepos.push.done', { name: repo.name }) });
      },
    });
  };
  const askToRemove = async () => {
    const ok = await confirm({
      title: t('onlineRepos.remove.title', { name: repo.name }),
      description: t('onlineRepos.remove.description'),
      confirmLabel: t('onlineRepos.remove.confirm'),
      tone: 'danger',
    });
    if (ok) remove.mutate(repo.id);
  };

  return (
    <Card as="li">
      <Stack gap="3">
        <Stack gap="2">
          <Inline gap="2" align="center" justify="between">
            <Inline gap="2" align="center">
              <Icon name="branch" />
              <Heading level={3} size="md">
                {repo.name}
              </Heading>
            </Inline>
            <IconButton
              icon="trash"
              size="sm"
              variant="ghost"
              label={t('onlineRepos.actions.remove', { name: repo.name })}
              disabled={busy}
              onClick={() => {
                void askToRemove();
              }}
            />
          </Inline>
          <Text size="sm" mono>
            {shortUrl(repo.url)}
          </Text>
          <Inline gap="2" wrap>
            <Status repo={repo} />
          </Inline>
          <MetaLine
            label={t('onlineRepos.facts.label', { name: repo.name })}
            items={[
              { id: 'branch', label: t('onlineRepos.facts.branch', { branch: repo.branch }) },
              {
                id: 'signin',
                label:
                  repo.credentialSecret === null
                    ? t('onlineRepos.facts.readOnly')
                    : t('onlineRepos.facts.secret', { name: repo.credentialSecret }),
              },
              ...(repo.checkedAt === null
                ? []
                : [{ id: 'checked', label: t('onlineRepos.facts.checked'), time: repo.checkedAt }]),
            ]}
          />
        </Stack>
        <News repo={repo} />
        {conflicted ? (
          <Callout tone="warning" title={t('onlineRepos.conflicts.title', { name: repo.name })}>
            <Stack gap="2">
              <Text size="sm">{t('onlineRepos.conflicts.body')}</Text>
              <Stack as="ul" gap="1">
                {repo.conflicts.slice(0, FILES_SHOWN).map((file) => (
                  <Inline as="li" key={file}>
                    <Text size="sm" mono>
                      {file}
                    </Text>
                  </Inline>
                ))}
                {repo.conflicts.length <= FILES_SHOWN ? null : (
                  <Inline as="li">
                    <Text size="sm">
                      {t('onlineRepos.conflicts.more', { count: formatCount(repo.conflicts.length - FILES_SHOWN) })}
                    </Text>
                  </Inline>
                )}
              </Stack>
              <Inline gap="2">
                <Button
                  size="sm"
                  icon="agent"
                  onClick={() => {
                    onAsk(
                      t('onlineRepos.conflicts.request', {
                        name: repo.name,
                        ref: repo.ref,
                        files: fileList(repo.conflicts),
                      }),
                    );
                    toast.show({ title: t('onlineRepos.conflicts.asked') });
                  }}
                >
                  {t('onlineRepos.conflicts.ask')}
                </Button>
              </Inline>
            </Stack>
          </Callout>
        ) : null}
        {repo.unrelated ? (
          <Callout tone="warning" title={t('onlineRepos.unrelated.title')}>
            {t('onlineRepos.unrelated.body', { name: repo.name })}
          </Callout>
        ) : null}
        {unsaved.length === 0 ? null : (
          <Callout tone="warning" title={t('onlineRepos.unsaved.title')}>
            {t('onlineRepos.unsaved.body', { files: fileList(unsaved, FILES_SHOWN) })}
          </Callout>
        )}
        <Inline gap="2" wrap>
          {canMerge ? (
            <Button
              size="sm"
              variant="primary"
              icon="import"
              loading={merge.isPending}
              disabled={busy}
              onClick={() => {
                merge.mutate(repo.id, {
                  onSuccess: (result) => {
                    setUnsaved(result.outcome === 'unsaved' ? result.files : []);
                    if (result.outcome === 'merged')
                      toast.show({ title: t('onlineRepos.merge.done', { name: repo.name }) });
                    if (result.outcome === 'up-to-date') toast.show({ title: t('onlineRepos.merge.nothing') });
                  },
                });
              }}
            >
              {t('onlineRepos.actions.merge', { branch })}
            </Button>
          ) : null}
          {canPush ? (
            <Button
              size="sm"
              variant="primary"
              icon="upload"
              loading={push.isPending}
              disabled={busy}
              onClick={() => {
                void askToPush();
              }}
            >
              {t('onlineRepos.actions.push')}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="secondary"
            icon="regenerate"
            loading={check.isPending}
            disabled={busy}
            onClick={() => {
              check.mutate(repo.id);
            }}
          >
            {t('onlineRepos.actions.check')}
          </Button>
        </Inline>
      </Stack>
    </Card>
  );
}
