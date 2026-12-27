/**
 * The attempt cards of a Best-of-N run (A5.9; DESIGN § Subagents you can see): one card per attempt with its approach,
 * model and branch, its status (a label as well as a tone), what the verifier said and why, what it has spent, and
 * the verifier's recommended one marked. Only an attempt the verifier agreed with offers "Pick". Draws from the
 * theme's tokens through the library's components only; a run arrives as a prop (./ServedBestOfN.tsx: the api's).
 */
import { Badge, Button, Card, Inline, Stack, Text, type Tone } from '@cuckcode/ui';
import type { BestOfNAttemptCard, BestOfNAttemptStatus, BestOfNRunCard } from '../../../../api/contract/best-of-n.ts';
import { formatCount, formatDate } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';

const STATUS_TONE: Readonly<Record<BestOfNAttemptStatus, Tone>> = {
  working: 'accent',
  verifying: 'neutral',
  passed: 'success',
  failed: 'danger',
  picked: 'success',
  not_picked: 'neutral',
  stopped: 'neutral',
  capped: 'warning',
};

const usd = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });

export interface AttemptCardsProps {
  readonly run: BestOfNRunCard;
  /** Set when the person (or the reviewer) may pick; without it the cards only show. */
  readonly onPick?: (attemptId: string) => void;
  /** A pick is being saved. */
  readonly busy?: boolean;
}

function Attempt({
  attempt,
  pickable,
  busy,
  onPick,
}: {
  readonly attempt: BestOfNAttemptCard;
  readonly pickable: boolean;
  readonly busy: boolean;
  readonly onPick: ((attemptId: string) => void) | undefined;
}) {
  const t = useCopy();
  return (
    <Card as="li" label={t('bestOfN.attemptLabel', { name: attempt.label })} padding="4" accent={attempt.recommended}>
      <Stack gap="2">
        <Inline gap="2" align="center" wrap>
          <Text weight="semibold">{attempt.label}</Text>
          <Badge tone={STATUS_TONE[attempt.status]}>{t(`bestOfN.status.${attempt.status}`)}</Badge>
          {attempt.recommended ? <Badge tone="accent">{t('bestOfN.recommended')}</Badge> : null}
        </Inline>
        <Inline gap="3" wrap>
          <Text size="sm" tone="muted">
            {attempt.model === null ? t('bestOfN.defaultModel') : t('bestOfN.model', { model: attempt.model })}
          </Text>
          <Text size="sm" tone="muted">
            {t('bestOfN.branch', { branch: attempt.branch })}
          </Text>
          <Text size="sm" tone="muted">
            {t('bestOfN.spent', { amount: usd.format(attempt.spentUsd) })}
          </Text>
        </Inline>
        <Text size="sm">{t(`bestOfN.verdict.${attempt.verdict}`)}</Text>
        {attempt.reasons.map((reason) => (
          <Text key={reason} size="sm" tone="muted">
            {reason}
          </Text>
        ))}
        {onPick === undefined ? null : pickable ? (
          <Inline>
            <Button
              size="sm"
              variant={attempt.recommended ? 'primary' : 'secondary'}
              loading={busy}
              aria-label={t('bestOfN.pickLabel', { name: attempt.label })}
              onClick={() => {
                onPick(attempt.id);
              }}
            >
              {t('bestOfN.pick')}
            </Button>
          </Inline>
        ) : attempt.verdict === 'failed' ? (
          <Text size="sm" tone="subtle">
            {t('bestOfN.onlyVerified')}
          </Text>
        ) : null}
      </Stack>
    </Card>
  );
}

export function AttemptCards({ run, onPick, busy = false }: AttemptCardsProps) {
  const t = useCopy();
  const open = run.status === 'running' || run.status === 'awaiting_pick';
  return (
    <Stack gap="3">
      <Stack gap="1">
        <Inline gap="2" align="center" wrap>
          <Text weight="semibold">{run.taskTitle}</Text>
          <Badge tone="neutral">{t(`bestOfN.reason.${run.reason}`)}</Badge>
          <Badge tone={run.status === 'awaiting_pick' ? 'warning' : 'neutral'}>
            {t(`bestOfN.runStatus.${run.status}`)}
          </Badge>
        </Inline>
        <Text size="sm" tone="muted">
          {t('bestOfN.summary', {
            count: formatCount(run.attempts.length),
            spent: usd.format(run.spentUsd),
            cap: usd.format(run.capUsd),
          })}
        </Text>
        {run.cleanupAt === null ? null : (
          <Text size="sm" tone="muted">
            {t('bestOfN.cleanup', { time: formatDate(run.cleanupAt) })}
          </Text>
        )}
      </Stack>
      <Stack as="ul" gap="2" aria-label={t('bestOfN.regionLabel', { task: run.taskTitle })}>
        {run.attempts.map((attempt) => (
          <Attempt
            key={attempt.id}
            attempt={attempt}
            pickable={open && attempt.verdict === 'passed'}
            busy={busy}
            onPick={onPick}
          />
        ))}
      </Stack>
    </Stack>
  );
}
