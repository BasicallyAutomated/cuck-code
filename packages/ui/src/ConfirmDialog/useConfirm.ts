/**
 * useConfirm — ask for confirmation from an event handler and await the answer:
 *
 *   const confirm = useConfirm();
 *   if (await confirm({ title, confirmLabel, tone: 'danger' })) remove();
 *
 * Resolves `true` when the user confirms, `false` when they cancel, press Escape, or another confirmation
 * replaces this one. It is the `confirm` preset of the imperative modals (`useModal().open('confirm', …)`): the
 * dialog renders in UiProvider (ModalHost), so callers keep no state, and it waits behind another blocking modal.
 *
 * It lives in ./store.ts, a module the app's entry already loads (ModalHost): a hook module that only lazy
 * routes import, wrapping an entry module's state, made the bundler split the whole entry into shared chunks.
 */
export { useConfirm } from './store.ts';
