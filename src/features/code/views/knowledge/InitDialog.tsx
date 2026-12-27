/** The composer's `/init` (`/firstdate`): the project's `/init` review in a dialog over the agent panel (A2.26). */
import { useCopy } from '../../../../copy/index.ts';
import { Dialog } from '@cuckcode/ui';
import { InitReview } from './InitReview.tsx';

export function InitDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useCopy();
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('code.knowledge.init.title')} size="lg">
      {open ? <InitReview /> : null}
    </Dialog>
  );
}
