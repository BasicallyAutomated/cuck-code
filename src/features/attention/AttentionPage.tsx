/**
 * /attention: what waits on the person, in one place (A2b.7), and the morning brief (A2b.14).
 *
 *  - Inbox (default): approvals, permission prompts, questions an agent asked without stopping, parked sessions, and
 *    finished or failed work, newest first. An item is read once and stays until it is resolved or dismissed;
 *    a batch of questions is answered here (A2b.12).
 *  - Morning brief (`?view=brief`): the latest brief and its settings.
 *
 * Live: realtime `resource.changed` (`attention`, `approvals`) refetches the inbox; the tab's number is the unread count.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useServices } from '../../app/services.ts';
import { ShellPage, toAsyncState } from '../../app/shell/index.ts';
import { t } from '../../copy/index.ts';
import { SegmentedControl, StateView } from '@cuckcode/ui';
import { BriefView } from './BriefView.tsx';
import { InboxView } from './InboxView.tsx';
import { attentionPath, VIEW_PARAM, type AttentionView } from './params.ts';
import { briefQuery, inboxQuery } from './queries.ts';
import styles from './attention.module.css';

export function AttentionPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const view: AttentionView = params.get(VIEW_PARAM) === 'brief' ? 'brief' : 'inbox';
  return (
    <ShellPage title={t('shell.routes.attention')}>
      <div className={styles['content']}>
        <SegmentedControl
          label={t('attention.views.label')}
          value={view}
          options={[
            { value: 'inbox', label: t('attention.views.inbox') },
            { value: 'brief', label: t('attention.views.brief') },
          ]}
          onChange={(next) => {
            void navigate(attentionPath(next));
          }}
        />
        {view === 'brief' ? <Brief /> : <Inbox />}
      </div>
    </ShellPage>
  );
}

function Inbox() {
  const { api } = useServices();
  const query = useQuery(inboxQuery(api));
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <StateView
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
      label={t('attention.regionLabel')}
      isEmpty={(data) => data.items.length === 0}
      empty={{
        icon: 'routeInbox',
        title: t('attention.inbox.empty.title'),
        description: t('attention.inbox.empty.description'),
      }}
      errorTitle={t('attention.errorTitle')}
    >
      {(data) => <InboxView inbox={data} />}
    </StateView>
  );
}

function Brief() {
  const { api } = useServices();
  const query = useQuery(briefQuery(api));
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <StateView
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
      label={t('attention.briefRegionLabel')}
      errorTitle={t('attention.brief.errorTitle')}
    >
      {(data) => <BriefView view={data} />}
    </StateView>
  );
}
