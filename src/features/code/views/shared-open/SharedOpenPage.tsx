/**
 * /code?open=p:<pageId> or ?open=pv:<projectId> (A2c.5): where a person following a share link lands. The hub's own
 * entry for the link cannot tell who is asking (an opaque page sends no session), so for a private or named-people
 * share it points here; signed in, the contract answers for THIS person: a capability link when they may open it,
 * "private" when they may not. The link opens in its own window (a project's code never runs inside the app), from
 * a button, which every browser lets through. Lazy: a chunk of its own.
 */
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { Button, Callout, EmptyState, ErrorState, Skeleton, Stack, Text } from '@cuckcode/ui';
import type { PreviewOpen } from '../../../../api/contract/index.ts';
import { paths } from '../../../../app/route-paths.ts';
import { useServices } from '../../../../app/services.ts';
import { ShellPage, toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import type { OpenTarget } from '../../params.ts';
import styles from '../../code.module.css';

export function SharedOpenPage({ target }: { readonly target: OpenTarget }) {
  const t = useCopy();
  const { api, platform } = useServices();
  const navigate = useNavigate();
  const asked = useRef(false);
  const open = useMutation<PreviewOpen>({
    mutationFn: () => (target.kind === 'page' ? api.openBuild(target.id) : api.openLivePreview(target.id)),
  });
  // Ask once on arrival: the answer decides what the page says.
  const { mutate } = open;
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    mutate();
  }, [mutate]);
  const url = open.data === undefined ? null : new URL(open.data.url, document.baseURI).href;
  const refused = open.error === null ? null : toApiErrorBody(open.error);
  const notAllowed = refused !== null && (refused.code === 'not_found' || refused.code === 'forbidden');
  return (
    <ShellPage
      title={t('code.sharedOpen.title')}
      actions={
        <Button
          variant="ghost"
          icon="arrowLeft"
          onClick={() => {
            void navigate(paths.route('code'));
          }}
        >
          {t('code.sharedOpen.back')}
        </Button>
      }
    >
      <div className={styles['content']}>
        {open.isIdle || open.isPending ? (
          <div role="status" aria-label={t('code.sharedOpen.opening')}>
            <Skeleton lines={3} />
          </div>
        ) : null}
        {url !== null ? (
          <Stack gap="3">
            <Callout tone="success" title={t('code.sharedOpen.readyTitle')}>
              {t('code.sharedOpen.readyDescription')}
            </Callout>
            <div>
              <Button
                variant="primary"
                icon="externalLink"
                onClick={() => {
                  void platform.openExternal(url);
                }}
              >
                {t('code.sharedOpen.open')}
              </Button>
            </div>
          </Stack>
        ) : null}
        {refused !== null && notAllowed ? (
          <EmptyState
            icon="block"
            title={t('code.sharedOpen.privateTitle')}
            description={t('code.sharedOpen.privateDescription')}
          />
        ) : null}
        {refused !== null && !notAllowed ? (
          <Stack gap="2">
            <ErrorState
              error={refused}
              title={t('code.sharedOpen.errorTitle')}
              onRetry={() => {
                mutate();
              }}
            />
            <Text tone="muted" size="sm">
              {t('code.sharedOpen.errorHint')}
            </Text>
          </Stack>
        ) : null}
      </div>
    </ShellPage>
  );
}

export default SharedOpenPage;
