/**
 * The Shadow tab's drawing (A5.11), from the project's shadow reports in their four states: each automation's mode,
 * how often it would have done what people did, and per event what it would have made beside what people did (an
 * event people have not answered offers "we did the same"); one still in shadow offers promotion. Pure: the data and
 * the actions come in as props (./ShadowPanel.tsx connects them).
 */
import {
  Badge,
  Button,
  ListRow,
  RowList,
  ScrollArea,
  SettingsSection,
  Stack,
  StateView,
  Text,
  type AsyncState,
  type Tone,
} from '@cuckcode/ui';
import type {
  CodeShadowEffect,
  CodeShadowReport,
  CodeShadowReports,
  CodeShadowRow,
  CodeShadowVerdict,
} from '../../../../api/contract/index.ts';
import { useCopy } from '../../../../copy/index.ts';

const VERDICT_TONE: Record<CodeShadowVerdict, Tone> = {
  same: 'success',
  differs: 'danger',
  'would-only': 'warning',
  'actual-only': 'neutral',
};

export interface ShadowViewProps {
  readonly state: AsyncState<CodeShadowReports>;
  readonly onSame: (report: CodeShadowReport, row: CodeShadowRow) => void;
  readonly onPromote: (report: CodeShadowReport) => void;
  /** The automation whose action is in flight. */
  readonly busyId: string | null;
}

function Automation(props: Omit<ShadowViewProps, 'state'> & { readonly report: CodeShadowReport }) {
  const t = useCopy();
  const { report } = props;
  const effects = (list: readonly CodeShadowEffect[]): string =>
    list.length === 0
      ? t('code.unattended.shadow.nothing')
      : list.map((effect) => `${effect.kind} (${effect.target})`).join(', ');
  return (
    <SettingsSection
      id={`code-shadow-${report.triggerId}`}
      title={t('code.unattended.shadow.named', { name: report.name })}
    >
      <Stack gap="2">
        <Text tone="muted">
          {[
            t(`code.unattended.shadow.mode.${report.mode}`),
            ...(report.agreement === null
              ? []
              : [t('code.unattended.shadow.agreement', { percent: `${String(Math.round(report.agreement * 100))}%` })]),
          ].join(' · ')}
        </Text>
        <RowList label={t('code.unattended.shadow.named', { name: report.name })} isEmpty={report.rows.length === 0}>
          {report.rows.map((row) => (
            <ListRow
              key={row.eventKey}
              title={row.eventKey}
              titleMono
              description={[
                t('code.unattended.shadow.wouldHave', { effects: effects(row.wouldHave) }),
                row.actual === null
                  ? t('code.unattended.shadow.notRecorded')
                  : t('code.unattended.shadow.actual', { effects: effects(row.actual) }),
              ].join(' · ')}
              status={{ tone: VERDICT_TONE[row.verdict], label: t(`code.unattended.shadow.verdict.${row.verdict}`) }}
              {...(row.actual === null && report.mode === 'shadow'
                ? {
                    trailing: (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={props.busyId === report.triggerId}
                        onClick={() => {
                          props.onSame(report, row);
                        }}
                      >
                        {t('code.unattended.shadow.sameAsUs')}
                      </Button>
                    ),
                  }
                : {})}
            />
          ))}
        </RowList>
        {report.rows.length === 0 ? <Text tone="muted">{t('code.unattended.shadow.noEvents')}</Text> : null}
        {report.mode === 'shadow' ? (
          <div>
            <Button
              icon="verified"
              disabled={report.rows.length === 0}
              loading={props.busyId === report.triggerId}
              onClick={() => {
                props.onPromote(report);
              }}
            >
              {t('code.unattended.shadow.promote')}
            </Button>
          </div>
        ) : report.promotedAt === null ? null : (
          <Badge>{t('code.unattended.shadow.promotedAt', { date: report.promotedAt.slice(0, 10) })}</Badge>
        )}
      </Stack>
    </SettingsSection>
  );
}

export function ShadowView(props: ShadowViewProps) {
  const t = useCopy();
  return (
    <ScrollArea label={t('code.unattended.shadow.label')} focusable>
      <Stack gap="4">
        <Text tone="muted">{t('code.unattended.shadow.intro')}</Text>
        <StateView
          state={props.state}
          label={t('code.unattended.shadow.regionLabel')}
          isEmpty={(data) => data.automations.length === 0}
          empty={{
            icon: 'compare',
            title: t('code.unattended.shadow.emptyTitle'),
            description: t('code.unattended.shadow.emptyDescription'),
          }}
          errorTitle={t('code.unattended.shadow.errorTitle')}
        >
          {(data) => (
            <Stack gap="4">
              {data.automations.map((report) => (
                <Automation
                  key={report.triggerId}
                  report={report}
                  onSame={props.onSame}
                  onPromote={props.onPromote}
                  busyId={props.busyId}
                />
              ))}
            </Stack>
          )}
        </StateView>
      </Stack>
    </ScrollArea>
  );
}
