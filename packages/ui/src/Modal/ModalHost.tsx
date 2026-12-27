/**
 * ModalHost — shows the imperative modals (`useModal().open`, `useConfirm()`), mounted once in UiProvider. It renders
 * the request that holds the blocking slot (one at a time; the queue decides the order), as a ModalView with the
 * request's actions in the footer: a button per action, the `focus` one taking initial focus, `needsReady` ones
 * disabled until the content calls `setReady(true)`, a `submit` one submitting the content's form. Dismissing it
 * (as its policy allows) answers its `dismissValue`. After an answer the request stays as the dialog's content,
 * closed, so the exit transition still shows its text.
 */
import { Suspense, useRef, useState, useSyncExternalStore } from 'react';
import type { ModalAction } from '../types.ts';
import { Button } from '../Button/Button.tsx';
import { activeBlockingId, subscribeBlocking } from '../Overlay/blocking-queue.ts';
import { ModalView } from './ModalView.tsx';
import { settleModal, useModalEntries, type ModalEntry } from './store.ts';

function ModalRequestView({ entry, open }: { readonly entry: ModalEntry; readonly open: boolean }) {
  const { config } = entry;
  // Plain ids (no React id punctuation): the content prefixes its field ids with it and the error summary links them.
  const id = `modal-${String(entry.id)}`;
  const formId = `${id}-form`;
  const [ready, setReady] = useState(false);
  const focusRef = useRef<HTMLButtonElement>(null);
  const resolve = (value: unknown): void => {
    settleModal(entry.id, value);
  };
  const Content = config.content;
  const button = (action: ModalAction<unknown>) => (
    <Button
      key={action.id}
      {...(action.focus === true ? { ref: focusRef } : {})}
      variant={action.variant ?? 'secondary'}
      disabled={action.needsReady === true && !ready}
      {...('submit' in action
        ? { type: 'submit' as const, form: formId }
        : {
            onClick: () => {
              resolve(action.value);
            },
          })}
    >
      {action.label}
    </Button>
  );
  return (
    <ModalView
      open={open}
      onOpenChange={(next) => {
        if (!next) resolve(config.dismissValue);
      }}
      title={config.title}
      {...(config.description === undefined ? {} : { description: config.description })}
      dismiss={config.dismiss ?? 'explicit'}
      size={config.size ?? 'md'}
      {...(config.actions.some((action) => action.focus === true) ? { initialFocus: focusRef } : {})}
      footer={config.actions.length === 0 ? undefined : <>{config.actions.map(button)}</>}
      data-ui={config.ui ?? 'modal'}
    >
      {config.body === undefined && Content === undefined ? undefined : (
        <>
          {config.body}
          {Content === undefined ? null : (
            <Suspense fallback={null}>
              <Content id={id} formId={formId} resolve={resolve} setReady={setReady} />
            </Suspense>
          )}
        </>
      )}
    </ModalView>
  );
}

export function ModalHost() {
  const entries = useModalEntries();
  const holder = useSyncExternalStore(subscribeBlocking, activeBlockingId, activeBlockingId);
  const active = entries.find((entry) => entry.ticket === holder);
  // The last request shown stays mounted, closed, for its exit transition.
  const [last, setLast] = useState<ModalEntry | null>(null);
  if (active !== undefined && active !== last) setLast(active);
  const shown = active ?? last;
  if (shown === null) return null;
  return <ModalRequestView key={shown.id} entry={shown} open={shown === active} />;
}
