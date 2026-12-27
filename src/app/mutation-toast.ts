/**
 * The standard failed-mutation toast (coding standards › Stability: a failed mutation shows a toast with the
 * error's copy): the action's own title, then the catalog sentence for the error's code (never the server's
 * message). One helper, so every collaboration surface fails the same way.
 */
import type { ApiErrorCode } from '../api/contract/index.ts';
import { t, type CopyText } from '../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { toApiErrorBody } from './shell/index.ts';

const errorCopyKey = (code: ApiErrorCode): `errors.code.${ApiErrorCode}` => `errors.code.${code}`;

/** The catalog sentence for an error's code. */
export function errorSentence(error: unknown): CopyText {
  return t(errorCopyKey(toApiErrorBody(error).code));
}

/** `(title) => (error) => void`: an `onError` that shows the toast. */
export function useMutationErrorToast(): (title: CopyText) => (error: unknown) => void {
  const toast = useToast();
  return (title) => (error) => {
    toast.show({ title, description: errorSentence(error), tone: 'danger' });
  };
}
