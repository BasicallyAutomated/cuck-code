/** The library's FieldsDialog in a chunk of its own, the target of ./lazy-fields-dialog.ts's import(). */
import { FieldsDialog, type FieldsDialogProps } from '@cuckcode/ui';

export function AgentFieldsDialog<K extends string>(props: FieldsDialogProps<K>) {
  return <FieldsDialog<K> {...props} />;
}
