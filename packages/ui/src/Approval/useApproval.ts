/**
 * useApproval — the approval card's behaviour without its looks (ApprovalController, ../types.ts): the buttons a
 * request offers (each action, and each "always" scope), the edit form's values and problems, the comment and when it
 * is required, the `choice` and `steps` layouts, the typed or held confirmation, the countdown, and sending: a
 * decision handler may return a promise; while it runs the card says "Sending", and when it fails the card keeps the
 * person's edits and comment and offers Try again (the same decision).
 *
 * The request is the truth: once the server answers, the new record (a new `status`) replaces the local state. A
 * new request (another id or other arguments) resets the edits, the comment and the confirmation.
 *
 * Headless use (a team's own layout): docs/recipes/build-your-own-approval.md › Fully headless.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  validateApprovalEdits,
  type ApprovalActionDef,
  type ApprovalData,
  type ApprovalRequest,
} from '../contract/index.ts';
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import type {
  ApprovalButton,
  ApprovalController,
  ApprovalDecisionDraft,
  ApprovalPreset,
  ApprovalRegistry,
  UseApprovalOptions,
} from '../types.ts';
import { pickApprovalPreset } from './presets.ts';
import { actionKindFor, useApprovalRegistry } from './registry.ts';
import { dataText } from './text.ts';

const SECOND_MS = 1000;

/** The preset in effect: the given one (an id looks it up in the registry), else the request's own pick. */
export function resolveApprovalPreset(
  registry: ApprovalRegistry,
  request: ApprovalRequest,
  preset: UseApprovalOptions['preset'],
  overrides: UseApprovalOptions['overrides'],
): ApprovalPreset {
  const base =
    typeof preset === 'object'
      ? preset
      : (registry.presets[preset ?? pickApprovalPreset(request)] ?? registry.presets['confirm']);
  // `confirm` is always in the registry (APPROVAL_PRESETS); a custom registry that drops it falls back to the first.
  const resolved = base ?? Object.values(registry.presets)[0];
  if (resolved === undefined) throw new Error('useApproval: the approval registry has no presets');
  return overrides === undefined ? resolved : { ...resolved, ...overrides };
}

/** The buttons a request offers under a preset, in the request's order (each "always" scope after its action). */
export function approvalButtons(
  registry: ApprovalRegistry,
  request: ApprovalRequest,
  preset: ApprovalPreset,
): ApprovalButton[] {
  const buttons: ApprovalButton[] = [];
  for (const action of request.actions) {
    const kind = actionKindFor(registry, action);
    const approve = action.effect === 'approve';
    const confirm =
      preset.confirm === 'action' ? (action.confirm ?? 'none') : approve ? preset.confirm : ('none' as const);
    const label = action.label === undefined ? (kind.label?.() ?? defaultLabel(action)) : dataText(action.label);
    buttons.push({
      key: action.id,
      action,
      scope: 'once',
      label,
      variant: approve && preset.emphasis === 'danger' ? 'danger' : kind.variant,
      ...(kind.icon === undefined ? {} : { icon: kind.icon }),
      ...(kind.shortcut === undefined ? {} : { shortcut: kind.shortcut }),
      confirm,
    });
    if (preset.scopes !== 'buttons' || !approve) continue;
    for (const scope of action.scopes ?? []) {
      if (scope === 'once') continue;
      buttons.push({
        key: `${action.id}:${scope}`,
        action,
        scope,
        label: t(`ui.approval.scope.${scope}`, { tool: request.tool }),
        variant: 'secondary',
        confirm,
      });
    }
  }
  return buttons;
}

const defaultLabel = (action: ApprovalActionDef): CopyText =>
  action.effect === 'approve' ? t('ui.approval.action.approve') : t('ui.approval.action.reject');

const sameData = (a: ApprovalData, b: ApprovalData): boolean => JSON.stringify(a) === JSON.stringify(b);

/** What the edit form's problems say, by field. */
function problemsOf(
  request: ApprovalRequest,
  args: ApprovalData,
  extra: UseApprovalOptions['validate'],
): Readonly<Record<string, CopyText>> {
  const problems: Record<string, CopyText> = {};
  for (const problem of validateApprovalEdits(request.fields, request.args, args)) {
    problems[problem.field] = t(`ui.approval.fields.problem.${problem.code}`);
  }
  return { ...(extra?.(args) ?? {}), ...problems };
}

interface LocalState {
  readonly key: string;
  readonly args: ApprovalData;
  readonly editing: boolean;
  readonly comment: string;
  readonly commentFor: string | null;
  readonly commentError: boolean;
  readonly choice: string | null;
  readonly step: number;
  readonly confirming: { readonly key: string; readonly typed: string } | null;
  readonly showProblems: boolean;
  readonly sending: boolean;
  readonly error: CopyText | null;
  readonly sent: ApprovalDecisionDraft | null;
}

const fresh = (request: ApprovalRequest, preset: ApprovalPreset): LocalState => ({
  key: `${request.id}:${request.argsHash}`,
  args: request.args,
  editing: preset.edit === 'open',
  comment: '',
  commentFor: null,
  commentError: false,
  choice: null,
  step: 0,
  confirming: null,
  showProblems: false,
  sending: false,
  error: null,
  sent: null,
});

export function useApproval(options: UseApprovalOptions): ApprovalController {
  const { request, onDecision, onExpire, validate, busy = false } = options;
  const registry = useApprovalRegistry();
  const preset = resolveApprovalPreset(registry, request, options.preset, options.overrides);
  const now = options.now ?? Date.now;

  const [state, setState] = useState<LocalState>(() => fresh(request, preset));
  // A new request (another id, other arguments): start over (adjusting state while rendering, not in an effect).
  const key = `${request.id}:${request.argsHash}`;
  let local = state;
  if (state.key !== key) {
    local = fresh(request, preset);
    setState(local);
  }
  const update = useCallback((patch: Partial<LocalState>) => {
    setState((current) => ({ ...current, ...patch }));
  }, []);

  /* ── countdown ── */
  const expiresAt = request.expiresAt === null ? null : Date.parse(request.expiresAt);
  const timed = preset.timer && request.status === 'pending' && expiresAt !== null && !Number.isNaN(expiresAt);
  const [, setTick] = useState(0);
  // A second that passes on a clock that did not move (a fixed one in the gallery and tests) changes nothing on screen,
  // so it costs no state update: with dozens of ticking cards on a page, those updates kept interrupting React's
  // Suspense retry, and lazy parts that had loaded never replaced their fallbacks on a slow machine (e2e-visual,
  // `[data-lazy-pending]` never reaching 0).
  useEffect(() => {
    if (!timed) return undefined;
    let drawn = now();
    const id = setInterval(() => {
      const reading = now();
      if (reading === drawn) return;
      drawn = reading;
      setTick((tick) => tick + 1);
    }, SECOND_MS);
    return () => {
      clearInterval(id);
    };
  }, [timed, now]);
  const remainingMs = timed ? Math.max(0, expiresAt - now()) : null;
  const expiredLocally = remainingMs === 0;
  const expiredCalled = useRef<string | null>(null);
  useEffect(() => {
    if (!expiredLocally || expiredCalled.current === request.id) return;
    expiredCalled.current = request.id;
    onExpire?.();
  }, [expiredLocally, onExpire, request.id]);

  /* ── derived ── */
  const buttons = useMemo(() => approvalButtons(registry, request, preset), [registry, request, preset]);
  const pending = request.status === 'pending' && !expiredLocally;
  const sending = local.sending || busy;
  const interactive = pending && onDecision !== undefined && !sending;
  const edited = !sameData(local.args, request.args);
  const problems = useMemo(
    () => (local.showProblems || edited ? problemsOf(request, local.args, validate) : {}),
    [edited, local.args, local.showProblems, request, validate],
  );
  const steps = useMemo(
    () =>
      preset.layout === 'steps'
        ? (['review', ...(request.fields === null ? [] : ['adjust' as const]), 'decide'] as const)
        : (['decide'] as const),
    [preset.layout, request.fields],
  );
  const commentButton = buttons.find((button) => button.key === local.commentFor) ?? null;
  const choiceButton = buttons.find((button) => button.key === local.choice) ?? null;
  const focusButton = commentButton ?? choiceButton;
  const commentRequired =
    focusButton !== null &&
    focusButton.action.effect === 'reject' &&
    (focusButton.action.requireComment === true || preset.requireCommentOnReject);
  const commentOpen =
    preset.comment === 'always' || (preset.comment === 'on_reject' && local.commentFor !== null) || commentRequired;

  /* ── sending ── */
  const send = useCallback(
    (draft: ApprovalDecisionDraft) => {
      if (onDecision === undefined) return;
      update({ sending: true, error: null, sent: draft });
      void Promise.resolve()
        .then(() => onDecision(draft))
        .then(
          () => {
            update({ sending: false, confirming: null, commentFor: null, commentError: false });
          },
          () => {
            update({ sending: false, error: t('ui.approval.error.generic') });
          },
        );
    },
    [onDecision, update],
  );

  const draftFor = useCallback(
    (button: ApprovalButton): ApprovalDecisionDraft => {
      const comment = local.comment.trim();
      return {
        approvalId: request.id,
        actionId: button.action.id,
        effect: button.action.effect,
        argsHash: request.argsHash,
        scope: button.scope,
        ...(edited && button.action.effect === 'approve' ? { editedArgs: local.args } : {}),
        ...(comment === '' ? {} : { comment }),
      };
    },
    [edited, local.args, local.comment, request.argsHash, request.id],
  );

  const choose = useCallback(
    (buttonKey: string) => {
      if (!interactive) return;
      const button = buttons.find((candidate) => candidate.key === buttonKey);
      if (button === undefined) return;
      const reject = button.action.effect === 'reject';
      if (reject) {
        const required = button.action.requireComment === true || preset.requireCommentOnReject;
        const boxShown = preset.comment === 'always' || local.commentFor !== null;
        if (local.comment.trim() === '' && (required || (preset.comment === 'on_reject' && !boxShown))) {
          // Open the box first (or say it is required): the reject is sent once there is a comment.
          update({ commentFor: button.key, commentError: required && boxShown });
          return;
        }
        send(draftFor(button));
        return;
      }
      if (Object.keys(problemsOf(request, local.args, validate)).length > 0) {
        update({ showProblems: true, editing: true });
        return;
      }
      if (button.confirm !== 'none') {
        update({ confirming: { key: button.key, typed: '' } });
        return;
      }
      send(draftFor(button));
    },
    [
      buttons,
      draftFor,
      interactive,
      local.args,
      local.comment,
      local.commentFor,
      preset,
      request,
      send,
      update,
      validate,
    ],
  );

  const confirmingButton =
    local.confirming === null ? null : (buttons.find((button) => button.key === local.confirming?.key) ?? null);
  const phrase = confirmingButton?.action.confirmPhrase ?? t('ui.approval.confirm.typedDefault');
  const confirmReady =
    confirmingButton !== null &&
    (confirmingButton.confirm !== 'typed' || (local.confirming?.typed.trim() ?? '') === phrase);

  const confirm = useCallback(() => {
    if (!interactive || confirmingButton === null || !confirmReady) return;
    send(draftFor(confirmingButton));
  }, [confirmReady, confirmingButton, draftFor, interactive, send]);

  const retry = useCallback(() => {
    if (local.sent !== null) send(local.sent);
  }, [local.sent, send]);

  return {
    request,
    preset,
    phase: sending ? 'submitting' : local.error !== null ? 'error' : expiredLocally ? 'expired' : request.status,
    pending,
    interactive,
    buttons,
    args: local.args,
    edited,
    editing: local.editing,
    setEditing: (editing) => {
      update({ editing });
    },
    setArg: (name, value) => {
      setState((current) => ({ ...current, args: { ...current.args, [name]: value } }));
    },
    resetArgs: () => {
      update({ args: request.args, showProblems: false });
    },
    problems,
    comment: local.comment,
    setComment: (comment) => {
      update({ comment, commentError: false });
    },
    commentOpen,
    commentRequired,
    commentError: local.commentError ? t('ui.approval.comment.required') : null,
    choice: local.choice,
    setChoice: (choice) => {
      update({ choice });
    },
    step: Math.min(local.step, steps.length - 1),
    steps,
    setStep: (step) => {
      update({ step: Math.max(0, Math.min(step, steps.length - 1)) });
    },
    remainingMs,
    confirming:
      confirmingButton === null
        ? null
        : { button: confirmingButton, phrase, typed: local.confirming?.typed ?? '', ready: confirmReady },
    setConfirmText: (typed) => {
      setState((current) =>
        current.confirming === null ? current : { ...current, confirming: { ...current.confirming, typed } },
      );
    },
    cancelConfirm: () => {
      update({ confirming: null });
    },
    choose,
    confirm,
    error: local.error,
    retry,
    sent: local.sent,
  };
}

/** The approvals API's request body for a draft (`api.respondToApproval(draft.approvalId, toRespondToApproval(draft))`). */
export function toRespondToApproval(draft: ApprovalDecisionDraft) {
  const { approvalId: _id, effect: _effect, ...body } = draft;
  return body;
}
