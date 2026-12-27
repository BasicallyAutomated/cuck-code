/**
 * The phone timeline's cards for the steps that wait on the person (backlog phone-steps-actionable, from Chat One):
 * a review hunk, a command handed back and a plan step each drew as a one-line "Waiting" step that could not be
 * acted on. Each is now a card in the step's place (the pattern of the question card, 88b4124f8), its buttons a touch
 * target tall (phone.module.css › `.step-card`):
 *
 *  - review hunk: the hunk's lines, and Accept / Reject for that one hunk while its file's edit waits (the `review`
 *    action, `reviewCodeHunk`: the edit is written once every hunk is decided, with only the accepted ones; backlog
 *    per-hunk-review); Reject first opens a short note for the agent (optional: why), then Reject sends it with the
 *    hunk (Cancel or Escape goes back); once decided, how, with the note. The person's own hunk cards draw on the compact layout only:
 *    wider, the edit's own card (FileEditCard) draws each hunk with Accept and Reject in place, so a second card would
 *    show every hunk twice. The reviewer's notes draw everywhere;
 *  - hand-back: the kit's HandBackCard (Run is the one-time approval of exactly that command; Copy);
 *  - plan step: its title, status and files, and Go to plan / Approve the plan (the plan's own actions).
 */
import { use, useEffect, useRef, useState, type ReactNode } from 'react';
import type {
  AgentPart,
  FileEditPart,
  HandBackPart,
  PlanStepPart,
  ReviewHunkPart,
  ReviewVerdictStatus,
} from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useShellLayout } from '../../../../app/shell/shell-context.ts';
import { useCopy } from '../../../../copy/index.ts';
import { stepStatus, HandBackCard, type StepStatus } from '@cuckcode/chat-ui';
import {
  Callout,
  PartCard,
  ScrollArea,
  Text,
  TextArea,
  hunkRangeLabel,
  type ActionSpec,
  type Tone,
} from '@cuckcode/ui';
import { WorkspaceContext } from '../../state/workspace.ts';
import { planBarOf } from '../plan/plan-close.ts';
import { usePlanReview } from '../plan/usePlanReview.ts';
import styles from './phone.module.css';

const TONE: Readonly<Record<StepStatus, Tone>> = {
  pending: 'neutral',
  running: 'accent',
  done: 'success',
  failed: 'danger',
  waiting: 'warning',
  skipped: 'neutral',
};

/** A hunk's verdict as the diff's own decision words (`ui.code.diff.decision.*`) and tone. */
const VERDICT = {
  pending: { decision: 'pending', tone: 'warning' },
  approved: { decision: 'accepted', tone: 'success' },
  changes_requested: { decision: 'rejected', tone: 'neutral' },
} as const satisfies Readonly<
  Record<ReviewVerdictStatus, { readonly decision: 'pending' | 'accepted' | 'rejected'; readonly tone: Tone }>
>;

export interface PhoneStepCardsHost {
  /** The file edits of the session (a hunk's buttons show while its file's edit waits). */
  readonly edits: readonly FileEditPart[];
  /** `agent.act({ kind: 'review', partId, verdict, comment })`: one hunk accepted or rejected, with the person's note. */
  readonly onReview: (partId: string, verdict: Exclude<ReviewVerdictStatus, 'pending'>, comment?: string) => void;
  readonly busyIds: ReadonlySet<string>;
  /** Opens the plan (More); absent where there is no such place. */
  readonly onOpenPlan?: () => void;
}

export function PhoneStepCard({
  part,
  host,
}: {
  readonly part: AgentPart;
  readonly host: PhoneStepCardsHost;
}): ReactNode {
  switch (part.type) {
    case 'review_hunk':
      return <ReviewHunkStep part={part} host={host} />;
    case 'hand_back':
      return <HandBackStep part={part} />;
    case 'plan_step':
      return <PlanStepCard part={part} host={host} />;
    default:
      return null;
  }
}

function ReviewHunkStep({ part, host }: { readonly part: ReviewHunkPart; readonly host: PhoneStepCardsHost }) {
  const t = useCopy();
  const compact = useShellLayout().layout === 'compact';
  // Reject's note for the agent: open (focused) until the hunk is decided or Cancel; focus back on Reject after Cancel.
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const rejectButton = useRef<HTMLButtonElement>(null);
  const opened = useRef(false);
  useEffect(() => {
    if (noting) field.current?.focus();
    else if (opened.current) rejectButton.current?.focus();
    opened.current ||= noting;
  }, [noting]);
  // Wider, the edit's own card holds the person's hunks with Accept and Reject (see the header).
  if (part.by === 'person' && !compact) return null;
  const edit = host.edits.find((candidate) => candidate.path === part.path && candidate.status === 'pending');
  const busy = host.busyIds.has(part.id) || (edit !== undefined && host.busyIds.has(edit.id));
  const reject = (): void => {
    const said = note.trim();
    if (said === '') host.onReview(part.id, 'changes_requested');
    else host.onReview(part.id, 'changes_requested', said);
  };
  const cancel = (): void => {
    setNoting(false);
    setNote('');
  };
  const deciding = part.verdict === 'pending' && part.by === 'person' && edit !== undefined;
  const actions: ActionSpec[] = !deciding
    ? []
    : noting
      ? [
          {
            id: 'reject-with-note',
            label: t('ui.code.diff.reject'),
            icon: 'close',
            variant: 'danger',
            disabled: busy,
            onSelect: reject,
          },
          {
            id: 'cancel',
            label: t('ui.code.diff.rejectNote.cancel'),
            variant: 'ghost',
            disabled: busy,
            onSelect: cancel,
          },
        ]
      : [
          {
            id: 'accept',
            label: t('ui.code.diff.accept'),
            icon: 'check',
            variant: 'primary',
            disabled: busy,
            onSelect: () => {
              host.onReview(part.id, 'approved');
            },
          },
          {
            id: 'reject',
            label: t('ui.code.diff.reject'),
            icon: 'close',
            variant: 'secondary',
            disabled: busy,
            ref: rejectButton,
            onSelect: () => {
              setNoting(true);
            },
          },
        ];
  const { hunk } = part;
  const verdict = VERDICT[part.verdict];
  // The buttons' group is named by the hunk's lines (`actionsLabel`), so "Accept" is never ambiguous among a file's hunks.
  const header = `@@ -${String(hunk.oldStart)},${String(hunk.oldLines)} +${String(hunk.newStart)},${String(hunk.newLines)} @@`;
  return (
    <div className={styles['step-card']} data-ui="phone-review-hunk">
      <PartCard
        touchActions
        icon="diff"
        kind={t('ui.code.parts.fileEdit.hunks', { path: part.path })}
        status={{ tone: verdict.tone, label: t(`ui.code.diff.decision.${verdict.decision}`) }}
        emphasis={deciding ? 'attention' : 'default'}
        actions={actions}
        actionsLabel={hunkRangeLabel(hunk)}
      >
        <ScrollArea orientation="horizontal" label={t('ui.code.parts.fileEdit.hunks', { path: part.path })} focusable>
          <pre className={styles['hunk']}>{[header, ...hunk.lines].join('\n')}</pre>
        </ScrollArea>
        {deciding && noting ? (
          <TextArea
            ref={field}
            label={t('ui.code.diff.rejectNote.label')}
            description={t('ui.code.diff.rejectNote.description')}
            value={note}
            onChange={setNote}
            rows={2}
            disabled={busy}
            enterKeyHint="send"
            aria-keyshortcuts="Enter Escape"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                cancel();
              } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (!busy) reject();
              }
            }}
          />
        ) : null}
        {part.comment === null ? null : (
          <Text as="p" size="sm">
            {part.comment}
          </Text>
        )}
      </PartCard>
    </div>
  );
}

function HandBackStep({ part }: { readonly part: HandBackPart }) {
  const { api } = useServices();
  // What Run answered stands in for the transcript's part (it updates only with the next load).
  const [ran, setRan] = useState<HandBackPart | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = ran ?? part;
  const run = (offered: HandBackPart): void => {
    setRunning(true);
    setError(null);
    api
      .runHandBack(offered.id, { command: offered.command, argsHash: offered.argsHash })
      .then(setRan)
      .catch((cause: unknown) => {
        setError(toApiErrorBody(cause).message);
      })
      .finally(() => {
        setRunning(false);
      });
  };
  return (
    <div className={styles['step-card']} data-ui="phone-hand-back">
      <HandBackCard
        touch
        part={shown}
        onRun={shown.status === 'offered' ? run : null}
        running={running || shown.status === 'running'}
      />
      {error === null ? null : (
        <div role="alert">
          <Callout tone="danger">{error}</Callout>
        </div>
      )}
    </div>
  );
}

/** The plan's own approval needs the open workspace; outside one (the card on its own) it offers only Go to plan. */
function PlanStepCard({ part, host }: { readonly part: PlanStepPart; readonly host: PhoneStepCardsHost }) {
  const workspace = use(WorkspaceContext);
  return workspace === null ? (
    <PlanStepView part={part} host={host} approve={null} />
  ) : (
    <PlanStepWithApproval part={part} host={host} />
  );
}

function PlanStepWithApproval({ part, host }: { readonly part: PlanStepPart; readonly host: PhoneStepCardsHost }) {
  const review = usePlanReview();
  const waiting = planBarOf(review.plan, null)?.kind === 'waiting';
  return (
    <PlanStepView
      part={part}
      host={host}
      approve={
        waiting
          ? {
              busy: review.busy,
              run: () => {
                review.act({ action: 'approve', steps: 'all' });
              },
            }
          : null
      }
    />
  );
}

function PlanStepView({
  part,
  host,
  approve,
}: {
  readonly part: PlanStepPart;
  readonly host: PhoneStepCardsHost;
  readonly approve: { readonly busy: boolean; readonly run: () => void } | null;
}) {
  const t = useCopy();
  const status = stepStatus(part);
  const actions: ActionSpec[] = [];
  if (approve !== null)
    actions.push({
      id: 'approve',
      label: t('code.plan.review.approvePlan'),
      icon: 'check',
      variant: 'primary',
      loading: approve.busy,
      onSelect: approve.run,
    });
  const { onOpenPlan } = host;
  if (onOpenPlan !== undefined)
    actions.push({
      id: 'open',
      label: t('code.plan.review.goToPlan'),
      icon: 'plan',
      variant: 'secondary',
      onSelect: onOpenPlan,
    });
  return (
    <div className={styles['step-card']} data-ui="phone-plan-step">
      <PartCard
        touchActions
        icon="plan"
        kind={t('ui.code.parts.kind.plan')}
        subject={part.title}
        status={{ tone: TONE[status], label: t(`ui.chat.phone.timeline.status.${status}`) }}
        {...(actions.length === 0 ? {} : { actions, actionsLabel: t('code.plan.review.section') })}
      >
        {part.files.length === 0 ? null : (
          <Text as="p" size="sm" mono>
            {t('code.plan.review.files', { files: part.files.join(', ') })}
          </Text>
        )}
      </PartCard>
    </div>
  );
}
