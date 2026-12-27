/** Text that arrives with an approval request (a custom action's label, a field's title), shown as given. */
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';

export const dataText = (text: string): CopyText => t('ui.approval.data', { text });
