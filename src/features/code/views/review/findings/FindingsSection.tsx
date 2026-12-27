/**
 * The reviewer findings section of the Review panel (A5.48; docs/architecture/code-review.md): what the
 * fresh-context diff reviewer found in this project, what became of each finding (sent back, refuted, outside the
 * change…), and the person's decision on the ones it stood behind. A decision updates the precision shown here, which
 * is the threshold the reviewer runs at. `FindingsList` renders from data (no request), for the tests.
 */
import { useCallback, useState } from 'react';
import {
  type CodeReviewDecision,
  type CodeReviewFate,
  type CodeReviewFinding,
  type CodeReviewFindings,
} from '../../../../../api/contract/index.ts';
import { toAsyncState } from '../../../../../app/shell/index.ts';
import { useCopy } from '../../../../../copy/index.ts';
import {
  Badge,
  Button,
  Inline,
  ListRow,
  RowList,
  SegmentedControl,
  Stack,
  StateView,
  Text,
  useToast,
  type MetaItem,
} from '@cuckcode/ui';
import { isOpen, useDecideFinding, useReviewFindings } from './use-findings.ts';

type Show = 'open' | 'all';

const FATE_KEY = {
  returned: 'returned',
  repeated: 'repeated',
  refuted: 'refuted',
  unanchored: 'unanchored',
  'below-threshold': 'belowThreshold',
  capped: 'capped',
} as const satisfies Record<CodeReviewFate, string>;

const SEVERITY_TONE = { high: 'danger', medium: 'warning', low: 'neutral' } as const;

function Precision({ view }: { readonly view: CodeReviewFindings }) {
  const t = useCopy();
  const { precision } = view;
  const decided = precision.confirmed + precision.dismissed;
  return (
    <Stack gap="1" as="section" aria-label={t('codeReview.title')}>
      <Text weight="semibold">
        {precision.precision === null
          ? t('codeReview.precision.unknown', { decided, min: precision.minDecided })
          : t('codeReview.precision.known', { percent: Math.round(precision.precision * 100), decided })}
      </Text>
      <Text size="sm" tone="muted">
        {t(`codeReview.precision.threshold.${precision.threshold}`)}
      </Text>
      {view.lastRun === null ? null : view.lastRun.outcome === 'no-diff' ? (
        <Text size="sm" tone="warning">
          {t('codeReview.lastRun.noDiff')}
        </Text>
      ) : view.lastRun.truncated ? (
        <Text size="sm" tone="warning">
          {t('codeReview.lastRun.truncated')}
        </Text>
      ) : null}
    </Stack>
  );
}

function FindingRow({
  finding,
  canDecide,
  deciding,
  onDecide,
}: {
  readonly finding: CodeReviewFinding;
  readonly canDecide: boolean;
  readonly deciding: boolean;
  readonly onDecide: (decision: CodeReviewDecision) => void;
}) {
  const t = useCopy();
  const where =
    finding.line === null ? finding.path : t('codeReview.where', { path: finding.path, line: finding.line });
  const meta: MetaItem[] = [];
  if (finding.reason !== null) meta.push({ id: 'reason', label: t('codeReview.reason', { reason: finding.reason }) });
  if (finding.coderNote !== null)
    meta.push({ id: 'coder', label: t('codeReview.coderNote', { note: finding.coderNote }) });
  if (finding.modelId !== null)
    meta.push({ id: 'model', label: t('codeReview.model', { model: finding.modelId }), mono: true });
  meta.push({ id: 'at', label: '', time: finding.createdAt });
  return (
    <ListRow
      title={where}
      titleMono
      description={finding.failure}
      meta={meta}
      badges={
        <Inline gap="1" wrap>
          <Badge tone={SEVERITY_TONE[finding.severity]}>{t(`codeReview.severity.${finding.severity}`)}</Badge>
          <Badge>{t(`codeReview.fate.${FATE_KEY[finding.fate]}`)}</Badge>
          {finding.decision === null ? null : (
            <Badge tone={finding.decision === 'confirmed' ? 'success' : 'neutral'}>
              {t(`codeReview.decision.${finding.decision}`)}
            </Badge>
          )}
        </Inline>
      }
      trailing={
        canDecide && isOpen(finding) ? (
          <Inline gap="1">
            <Button
              variant="secondary"
              size="sm"
              disabled={deciding}
              aria-label={t('codeReview.confirmLabel', { where })}
              onClick={() => {
                onDecide('confirmed');
              }}
            >
              {t('codeReview.confirm')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={deciding}
              aria-label={t('codeReview.dismissLabel', { where })}
              onClick={() => {
                onDecide('dismissed');
              }}
            >
              {t('codeReview.dismiss')}
            </Button>
          </Inline>
        ) : undefined
      }
    />
  );
}

/** The findings, from data. */
export function FindingsList({
  view,
  deciding,
  onDecide,
}: {
  readonly view: CodeReviewFindings;
  readonly deciding: string | null;
  readonly onDecide: (findingId: string, decision: CodeReviewDecision) => void;
}) {
  const t = useCopy();
  const open = view.findings.filter(isOpen);
  const [show, setShow] = useState<Show>(open.length > 0 ? 'open' : 'all');
  const shown = show === 'open' ? open : view.findings;
  return (
    <Stack gap="3">
      <Precision view={view} />
      <SegmentedControl
        label={t('codeReview.show.label')}
        value={show}
        options={[
          { value: 'open', label: t('codeReview.show.open') },
          { value: 'all', label: t('codeReview.show.all') },
        ]}
        onChange={setShow}
      />
      <RowList label={t('codeReview.regionLabel')} isEmpty={shown.length === 0} empty={t('codeReview.noneOpen')}>
        {shown.map((finding) => (
          <FindingRow
            key={finding.id}
            finding={finding}
            canDecide={view.canDecide}
            deciding={deciding === finding.id}
            onDecide={(decision) => {
              onDecide(finding.id, decision);
            }}
          />
        ))}
      </RowList>
    </Stack>
  );
}

export function FindingsSection() {
  const t = useCopy();
  const toast = useToast();
  const query = useReviewFindings();
  const decide = useDecideFinding();
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, retry);
  return (
    <Stack gap="2" as="section" aria-label={t('codeReview.title')}>
      <div data-ui="review-findings">
        <Stack gap="2">
          <Text weight="semibold">{t('codeReview.title')}</Text>
          <Text size="sm" tone="muted">
            {t('codeReview.intro', { floor: Math.round((query.data?.precision.floor ?? 0.8) * 100) })}
          </Text>
          <StateView
            state={state}
            label={t('codeReview.regionLabel')}
            errorTitle={t('codeReview.errorTitle')}
            loading={<Text tone="muted">{t('codeReview.loading')}</Text>}
            isEmpty={(view) => view.findings.length === 0}
            empty={{
              icon: 'branch',
              title: t('codeReview.empty.title'),
              description: t('codeReview.empty.description'),
            }}
          >
            {(view) => (
              <FindingsList
                view={view}
                deciding={decide.isPending ? decide.variables.findingId : null}
                onDecide={(findingId, decision) => {
                  decide.mutate(
                    { findingId, decision },
                    {
                      onSuccess: () => {
                        toast.show({ title: t('codeReview.decided'), tone: 'success' });
                      },
                      onError: () => {
                        toast.show({ title: t('codeReview.decideFailed'), tone: 'danger' });
                      },
                    },
                  );
                }}
              />
            )}
          </StateView>
        </Stack>
      </div>
    </Stack>
  );
}
