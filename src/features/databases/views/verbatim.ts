/** Data (a column's or a table's name, a type) as catalog text, shown as it is (`databases.verbatim`). */
import { t, type CopyText } from '../../../copy/index.ts';

export const verbatim = (text: string): CopyText => t('databases.verbatim', { text });
