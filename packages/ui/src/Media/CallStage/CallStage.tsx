/**
 * CallStage — a call in full (props and when to use it: ../../types.ts), composed of library parts: a CoverSurface in
 * the stage tone whose Close and Escape minimise (Close is named "Minimise the call"), the `children` (a CallGrid) as
 * the body, the `notice`, and CallControls in the footer.
 */
import { t } from '../../adapters/strings.ts';
import { CoverSurface } from '../../CoverSurface/CoverSurface.tsx';
import type { CallStageProps } from '../../types.ts';
import { CallControls } from '../CallControls/CallControls.tsx';
import styles from './CallStage.module.css';

export function CallStage({
  open,
  onMinimize,
  title,
  detail,
  children,
  controls,
  controlsLabel,
  notice,
}: CallStageProps) {
  return (
    <CoverSurface
      open={open}
      onOpenChange={(next) => {
        if (!next) onMinimize();
      }}
      title={title}
      {...(detail === undefined ? {} : { detail })}
      tone="stage"
      closeLabel={t('ui.call.minimize')}
      footer={<CallControls label={controlsLabel} controls={controls} />}
    >
      <div className={styles['stage']} data-ui="call-stage">
        <div className={styles['tiles']}>{children}</div>
        {notice === undefined ? null : <div className={styles['notice']}>{notice}</div>}
      </div>
    </CoverSurface>
  );
}
