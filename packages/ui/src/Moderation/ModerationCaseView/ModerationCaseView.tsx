/**
 * ModerationCaseView — a case as a DetailPanel: the header (kind, what was reported, severity and status, the
 * moderator's ActionBar), the properties, then sections from a list: the reported content (a QuotedMessage-like
 * quote), the conversation (CaseContext), the reports (a CommentThread: each reporter, reason badge, details and
 * record), the actions taken and the earlier history (ActivityFeeds), then the caller's own `sections`.
 */
import { t } from '../../adapters/strings.ts';
import type { CommentData, DetailSectionSpec, ModerationCaseViewProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { Badge } from '../../Badge/Badge.tsx';
import { Inline } from '../../Inline/Inline.tsx';
import { formatCount, pluralForm } from '../../lib/count.ts';
import { Stack } from '../../Stack/Stack.tsx';
import { Text } from '../../Text/Text.tsx';
import { ActivityFeed } from '../../Work/ActivityFeed/ActivityFeed.tsx';
import { CommentThread } from '../../Work/CommentThread/CommentThread.tsx';
import { DetailPanel } from '../../Work/DetailPanel/DetailPanel.tsx';
import { CaseContext } from '../CaseContext/CaseContext.tsx';
import { SeverityBadge } from '../SeverityBadge/SeverityBadge.tsx';
import styles from './ModerationCaseView.module.css';

export function ModerationCaseView({
  kind,
  title,
  headingLevel = 2,
  severity,
  status,
  properties,
  excerpt,
  context = [],
  reports,
  actionsTaken,
  history,
  actions = [],
  overflow = [],
  sections = [],
}: ModerationCaseViewProps) {
  const comments: CommentData[] = reports.map((report) => ({
    id: report.id,
    authorName: report.reporter,
    avatar: { label: t('ui.chat.person', { name: report.reporter }), initials: report.initials },
    at: report.at,
    badge: { id: 'reason', label: report.reason, tone: 'neutral' },
    body: (
      <Stack gap="1">
        {report.details === '' ? null : <Text size="sm">{report.details}</Text>}
        {report.record === undefined ? null : (
          <Text size="xs" tone="muted">
            {report.record}
          </Text>
        )}
      </Stack>
    ),
  }));
  const built: DetailSectionSpec[] = [
    ...(excerpt === undefined || excerpt === ''
      ? []
      : [
          {
            id: 'reported',
            title: t('ui.moderation.case.reported'),
            content: (
              <div className={styles['quote']}>
                <Text size="sm" preserveLines>
                  {excerpt}
                </Text>
              </div>
            ),
          },
        ]),
    ...(context.length === 0
      ? []
      : [
          {
            id: 'context',
            title: t('ui.moderation.case.context'),
            content: <CaseContext label={t('ui.moderation.case.context')} messages={context} />,
          },
        ]),
    {
      id: 'reports',
      title: t('ui.moderation.case.reports'),
      count: reports.length,
      countLabel: t(`ui.moderation.case.reportsCount.${pluralForm(reports.length)}`, {
        count: formatCount(reports.length),
      }),
      content: <CommentThread label={t('ui.moderation.case.reports')} comments={comments} />,
    },
    {
      id: 'actions',
      title: t('ui.moderation.case.actionsTaken'),
      content:
        actionsTaken.length === 0 ? (
          <Text size="sm" tone="muted">
            {t('ui.moderation.case.actionsNone')}
          </Text>
        ) : (
          <ActivityFeed label={t('ui.moderation.case.actionsTaken')} entries={actionsTaken} />
        ),
    },
    {
      id: 'history',
      title: t('ui.moderation.case.history'),
      content:
        history.length === 0 ? (
          <Text size="sm" tone="muted">
            {t('ui.moderation.case.historyNone')}
          </Text>
        ) : (
          <ActivityFeed label={t('ui.moderation.case.history')} entries={history} />
        ),
    },
    ...sections,
  ];
  return (
    <div className={styles['case']} data-ui="moderation-case-view">
      <DetailPanel
        eyebrow={kind}
        title={title}
        headingLevel={headingLevel}
        badges={
          <Inline gap="1" wrap>
            <SeverityBadge severity={severity} />
            <Badge {...(status.tone === undefined ? {} : { tone: status.tone })}>{status.label}</Badge>
          </Inline>
        }
        {...(actions.length === 0 && overflow.length === 0
          ? {}
          : {
              actions: (
                <ActionBar label={t('ui.moderation.case.actions')} actions={actions} overflow={overflow} align="end" />
              ),
            })}
        properties={properties}
        propertiesLabel={t('ui.moderation.case.properties')}
        sections={built}
      />
    </div>
  );
}
