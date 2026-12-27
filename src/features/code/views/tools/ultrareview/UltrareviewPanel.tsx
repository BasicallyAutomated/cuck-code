/**
 * Claude Code's Ultrareview in a Claude Code session (2026-11-28): the start dialog (what to review, what it
 * costs, how long it takes), the line that follows a running review with its elapsed time, and the review's end: its
 * findings (file, line, severity, title, explanation) in a dialog with "Fix these findings", which sends them to the
 * agent as a message, or why it failed with what it printed. Desk and phone draw the same panel in their notes box
 * above the composer; the dialogs are sheets on a phone (Dialog's own).
 */
import { useState } from 'react';
import {
  Badge,
  Button,
  Callout,
  Dialog,
  Disclosure,
  ElapsedTime,
  FormDialog,
  Inline,
  ListRow,
  RadioGroup,
  RowList,
  Spinner,
  Stack,
  Text,
  TextField,
  type FormFieldError,
  type MetaItem,
} from '@cuckcode/ui';
import type { CodeUltrareview, CodeUltrareviewFinding } from '../../../../../api/contract/index.ts';
import { formatCount, pluralForm } from '../../../../../app/shell/index.ts';
import { useCopy } from '../../../../../copy/index.ts';
import {
  fixMessage,
  targetOf,
  targetText,
  ULTRAREVIEW_TARGET_KINDS,
  whereOf,
  type UltrareviewTargetKind,
} from './model.ts';

const FIELDS = { kind: 'ultrareview-target', pr: 'ultrareview-pr', base: 'ultrareview-base' } as const;

/** The start dialog: mounted only while open, so each opening starts from "this branch". */
export function UltrareviewDialog({
  account,
  pending,
  onStart,
  onClose,
}: {
  /** The session's Claude account (its label), whose free runs and usage credits pay for it. */
  readonly account: string;
  readonly pending: boolean;
  readonly onStart: (target: string | null) => void;
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const [kind, setKind] = useState<UltrareviewTargetKind>('branch');
  const [pr, setPr] = useState('');
  const [base, setBase] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const labels = {
    branch: {
      label: t('code.agent.ultrareview.targetBranch'),
      description: t('code.agent.ultrareview.targetBranchHelp'),
    },
    pr: { label: t('code.agent.ultrareview.targetPr'), description: t('code.agent.ultrareview.targetPrHelp') },
    base: { label: t('code.agent.ultrareview.targetBase'), description: t('code.agent.ultrareview.targetBaseHelp') },
  } as const;
  const errorOf = (id: string) => {
    const message = errors.find((error) => error.fieldId === id)?.message;
    return message === undefined ? {} : { error: message };
  };
  const submit = (): void => {
    if (pending) return;
    const chosen = targetOf(kind, pr, base);
    if ('invalid' in chosen) {
      setErrors([
        chosen.invalid === 'pr'
          ? { fieldId: FIELDS.pr, message: t('code.agent.ultrareview.prInvalid') }
          : { fieldId: FIELDS.base, message: t('code.agent.ultrareview.baseInvalid') },
      ]);
      return;
    }
    setErrors([]);
    onStart(chosen.target);
  };
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('code.agent.ultrareview.title')}
      description={t('code.agent.ultrareview.description')}
      submitLabel={t('code.agent.ultrareview.start')}
      onSubmit={submit}
      errors={errors}
      pending={pending}
    >
      <RadioGroup<UltrareviewTargetKind>
        id={FIELDS.kind}
        label={t('code.agent.ultrareview.target')}
        value={kind}
        onChange={(next) => {
          setKind(next);
          setErrors([]);
        }}
        options={ULTRAREVIEW_TARGET_KINDS.map((value) => ({ value, ...labels[value] }))}
      />
      {kind === 'pr' ? (
        <TextField
          id={FIELDS.pr}
          label={t('code.agent.ultrareview.prNumber')}
          value={pr}
          onChange={setPr}
          required
          autoComplete="off"
          {...errorOf(FIELDS.pr)}
        />
      ) : null}
      {kind === 'base' ? (
        <TextField
          id={FIELDS.base}
          label={t('code.agent.ultrareview.base')}
          value={base}
          onChange={setBase}
          required
          autoComplete="off"
          {...errorOf(FIELDS.base)}
        />
      ) : null}
      <Callout tone="warning" icon="budget" title={t('code.agent.ultrareview.costTitle')}>
        <Stack gap="1">
          <Text size="sm">{t('code.agent.ultrareview.cost', { account })}</Text>
          <Text size="sm">{t('code.agent.ultrareview.duration')}</Text>
        </Stack>
      </Callout>
    </FormDialog>
  );
}

const SEVERITY_TONE: Readonly<Record<string, 'danger' | 'warning' | 'neutral'>> = {
  critical: 'danger',
  high: 'danger',
  major: 'danger',
  error: 'danger',
  medium: 'warning',
  moderate: 'warning',
  warning: 'warning',
};

/** The findings as a list, from data (no request), for the dialog and the tests. */
export function FindingsList({ review }: { readonly review: CodeUltrareview }) {
  const t = useCopy();
  const findings = review.findings ?? [];
  return (
    <Stack gap="2">
      {review.findingsTotal > findings.length ? (
        <Text size="sm" tone="muted">
          {t('code.agent.ultrareview.shown', {
            shown: formatCount(findings.length),
            total: formatCount(review.findingsTotal),
          })}
        </Text>
      ) : null}
      <RowList label={t('code.agent.ultrareview.findings')}>
        {findings.map((finding, at) => (
          <FindingRow key={`${String(at)}-${finding.file ?? ''}-${finding.title}`} finding={finding} />
        ))}
      </RowList>
    </Stack>
  );
}

function FindingRow({ finding }: { readonly finding: CodeUltrareviewFinding }) {
  const t = useCopy();
  const where = whereOf(t, finding);
  const meta: MetaItem[] = where === null ? [] : [{ id: 'where', label: where, mono: true }];
  return (
    <ListRow
      title={finding.title === '' ? t('code.agent.ultrareview.untitled') : finding.title}
      {...(finding.description === null ? {} : { description: finding.description })}
      meta={meta}
      {...(finding.severity === null
        ? {}
        : {
            badges: (
              <Badge tone={SEVERITY_TONE[finding.severity.toLowerCase()] ?? 'neutral'}>
                {t('code.agent.ultrareview.severity', { severity: finding.severity })}
              </Badge>
            ),
          })}
    />
  );
}

/**
 * The session's latest review, between the conversation and the composer: running (its target and elapsed time),
 * done (how many it found, View and Fix), or failed (why, and what it printed). Hidden until the next review once the
 * person hides it.
 */
export function UltrareviewStatus({
  review,
  busy,
  onFix,
}: {
  readonly review: CodeUltrareview;
  /** A turn runs: "Fix these findings" waits for it. */
  readonly busy: boolean;
  readonly onFix: (message: string) => void;
}) {
  const t = useCopy();
  const [hidden, setHidden] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  if (hidden === review.id) return null;
  const hide = (
    <Button
      size="sm"
      variant="ghost"
      onClick={() => {
        setHidden(review.id);
      }}
    >
      {t('code.agent.ultrareview.hide')}
    </Button>
  );
  if (review.state === 'running')
    return (
      <div role="status" aria-busy="true">
        <Callout tone="neutral" icon="review" title={t('code.agent.ultrareview.running')}>
          <Inline gap="2" align="center" wrap>
            <Spinner size="sm" />
            <Text size="sm">{t('code.agent.ultrareview.runningOn', { target: targetText(t, review.target) })}</Text>
            <ElapsedTime since={Date.parse(review.startedAt)} label={t('code.agent.ultrareview.elapsed')} />
          </Inline>
        </Callout>
      </div>
    );
  if (review.state === 'failed')
    return (
      <div role="status">
        <Callout tone="danger" icon="warning" title={t('code.agent.ultrareview.failed')}>
          <Stack gap="1">
            <Text size="sm">{review.error ?? ''}</Text>
            {review.exitCode === null ? null : (
              <Text size="sm" tone="muted">
                {t('code.agent.ultrareview.exitCode', { code: review.exitCode })}
              </Text>
            )}
            {review.stderrTail === null ? null : (
              <Disclosure
                showLabel={t('code.agent.ultrareview.showOutput')}
                hideLabel={t('code.agent.ultrareview.hideOutput')}
              >
                <Text size="sm" mono preserveLines>
                  {review.stderrTail}
                </Text>
              </Disclosure>
            )}
            <Inline gap="1">{hide}</Inline>
          </Stack>
        </Callout>
      </div>
    );
  const findings = review.findings;
  if (findings === null)
    return (
      <div role="status">
        <Callout tone="warning" icon="review" title={t('code.agent.ultrareview.label')}>
          <Stack gap="1">
            <Text size="sm">
              {review.raw === null || review.raw.trim() === ''
                ? t('code.agent.ultrareview.printedNothing')
                : t('code.agent.ultrareview.unread')}
            </Text>
            {review.raw === null || review.raw.trim() === '' ? null : (
              <Text size="sm" mono preserveLines>
                {review.raw}
              </Text>
            )}
            <Inline gap="1">{hide}</Inline>
          </Stack>
        </Callout>
      </div>
    );
  const title =
    review.findingsTotal === 0
      ? t('code.agent.ultrareview.foundNone')
      : t(`code.agent.ultrareview.found.${pluralForm(review.findingsTotal)}`, {
          count: formatCount(review.findingsTotal),
        });
  const fix = (): void => {
    onFix(fixMessage(t, findings));
    setOpen(false);
  };
  return (
    <div role="status">
      <Callout tone={findings.length === 0 ? 'success' : 'warning'} icon="review" title={title}>
        <Inline gap="1" wrap>
          {findings.length === 0 ? null : (
            <>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setOpen(true);
                }}
              >
                {t('code.agent.ultrareview.view')}
              </Button>
              <Button size="sm" variant="secondary" icon="send" disabled={busy} onClick={fix}>
                {t('code.agent.ultrareview.fix')}
              </Button>
            </>
          )}
          {hide}
        </Inline>
      </Callout>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={title}
        description={t('code.agent.ultrareview.reviewed', { target: targetText(t, review.target) })}
        size="lg"
        footer={
          <Inline gap="1" justify="end">
            <Button
              variant="ghost"
              onClick={() => {
                setOpen(false);
              }}
            >
              {t('code.agent.ultrareview.close')}
            </Button>
            <Button variant="primary" icon="send" disabled={busy || findings.length === 0} onClick={fix}>
              {t('code.agent.ultrareview.fix')}
            </Button>
          </Inline>
        }
      >
        <FindingsList review={review} />
      </Dialog>
    </div>
  );
}
