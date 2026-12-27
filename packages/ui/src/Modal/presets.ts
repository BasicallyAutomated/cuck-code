/**
 * Modal presets: each turns its parameters into a ModalConfig (`useModal().open('<name>', params)` loads this
 * module, a lazy chunk, on first use). Their names, parameters and results are typed in `ModalPresetMap`
 * (../types.ts); `confirm` lives in ./store.ts (useConfirm must not wait for a chunk). Adding one:
 * docs/recipes/add-an-overlay-preset.md.
 *
 *  - `decision`: a required choice among `choices` (no Escape, no backdrop, no Close);
 *  - `blocking-form`: a form of fields described by data; `required`, or `explicit` with a Cancel;
 *  - `critical-alert`: a required acknowledgement;
 *  - `terms`: a document to accept (Accept waits for the agreement box), optionally Decline;
 *  - `reauth`: a password, `null` when cancelled (several ways to prove it: ReauthDialog with the app's useReauth);
 *  - `destructive-typed`: a destructive act confirmed by typing a phrase; Cancel first and focused.
 */
import { createElement, type ComponentType } from 'react';
import { t } from '../adapters/strings.ts';
import type { ModalConfig, ModalContentProps, ModalPresetMap } from '../types.ts';
import { FieldsBody } from './content/FieldsContent.tsx';
import { ReauthContent, TermsBody, TypedBody } from './content/PresetContent.tsx';

/** A content component with the preset's own props bound (the host passes only ModalContentProps). */
function bind<R, P extends object>(
  Body: ComponentType<ModalContentProps<R> & P>,
  extra: P,
): ComponentType<ModalContentProps<R>> {
  return function PresetContent(props: ModalContentProps<R>) {
    return createElement(Body, { ...props, ...extra });
  };
}

type Builders = {
  readonly [P in Exclude<keyof ModalPresetMap, 'confirm'>]: (
    params: ModalPresetMap[P]['params'],
  ) => ModalConfig<ModalPresetMap[P]['result']>;
};

const describe = (description: ModalConfig<unknown>['description']) =>
  description === undefined ? {} : { description };

export const MODAL_PRESETS: Builders = {
  decision: ({ title, description, choices, priority }) => ({
    title,
    ...describe(description),
    actions: choices.map((choice, index) => ({
      id: choice.value,
      label: choice.label,
      variant: choice.variant ?? (index === choices.length - 1 ? 'primary' : 'secondary'),
      value: choice.value,
    })),
    dismiss: 'required',
    // Never dismissed (required): the value is only a type's due.
    dismissValue: choices[0]?.value ?? '',
    ...(priority === undefined ? {} : { priority }),
    size: 'sm',
    ui: 'modal-decision',
  }),
  'blocking-form': ({ title, description, fields, initial, submitLabel, cancelLabel, priority }) => ({
    title,
    ...describe(description),
    content: bind(FieldsBody, { fields, initial }),
    actions: [
      ...(cancelLabel === undefined
        ? []
        : [{ id: 'cancel', label: cancelLabel, variant: 'ghost' as const, value: null }]),
      { id: 'submit', label: submitLabel, variant: 'primary' as const, submit: true as const },
    ],
    dismiss: cancelLabel === undefined ? 'required' : 'explicit',
    dismissValue: null,
    ...(priority === undefined ? {} : { priority }),
    ui: 'modal-form',
  }),
  'critical-alert': ({ title, description, acknowledgeLabel, priority }) => ({
    title,
    description,
    actions: [
      {
        id: 'acknowledge',
        label: acknowledgeLabel ?? t('ui.modal.acknowledge'),
        variant: 'primary',
        value: 'acknowledged',
        focus: true,
      },
    ],
    dismiss: 'required',
    dismissValue: 'acknowledged',
    priority: priority ?? 'critical',
    size: 'sm',
    ui: 'modal-alert',
  }),
  terms: ({ title, description, document, agreeLabel, acceptLabel, declineLabel, priority }) => ({
    title,
    ...describe(description),
    content: bind(TermsBody, { document, agreeLabel }),
    actions: [
      ...(declineLabel === undefined
        ? []
        : [{ id: 'decline', label: declineLabel, variant: 'ghost' as const, value: false }]),
      {
        id: 'accept',
        label: acceptLabel ?? t('ui.modal.accept'),
        variant: 'primary' as const,
        value: true,
        needsReady: true,
      },
    ],
    dismiss: 'required',
    dismissValue: false,
    ...(priority === undefined ? {} : { priority }),
    size: 'lg',
    ui: 'modal-terms',
  }),
  reauth: ({ title, description, confirmLabel }) => ({
    title: title ?? t('ui.reauthDialog.title'),
    description: description ?? t('ui.reauthDialog.description'),
    content: ReauthContent,
    actions: [
      { id: 'cancel', label: t('ui.confirm.cancel'), variant: 'ghost', value: null },
      { id: 'confirm', label: confirmLabel ?? t('ui.reauthDialog.confirm'), variant: 'primary', submit: true },
    ],
    dismiss: 'explicit',
    dismissValue: null,
    priority: 'high',
    size: 'sm',
    ui: 'modal-reauth',
  }),
  'destructive-typed': ({ title, description, phrase, fieldLabel, confirmLabel }) => ({
    title,
    ...describe(description),
    content: bind(TypedBody, { phrase, fieldLabel }),
    actions: [
      { id: 'cancel', label: t('ui.confirm.cancel'), variant: 'ghost', value: false, focus: true },
      { id: 'confirm', label: confirmLabel, variant: 'danger', value: true, needsReady: true },
    ],
    dismiss: 'explicit',
    dismissValue: false,
    size: 'sm',
    ui: 'modal-typed-confirm',
  }),
  // @gen:modal-presets
};

/** A preset's config from its name and parameters (the store calls this; the types are checked at `open`). */
export function buildModalPreset(name: keyof Builders, params: unknown): ModalConfig<unknown> {
  const build = MODAL_PRESETS[name] as (params: unknown) => ModalConfig<unknown>;
  return build(params);
}
