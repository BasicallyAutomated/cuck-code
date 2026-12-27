/**
 * PrintToolbar — a sticky bar over a print view: Back (a labelled arrow button), a hint, then the actions. The
 * whole bar is `display: none` in print, so none of it reaches the paper or the PDF.
 */
import type { PrintToolbarProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import styles from './PrintToolbar.module.css';

export function PrintToolbar({ back, hint, actions }: PrintToolbarProps) {
  return (
    <div className={styles['toolbar']} data-ui="print-toolbar">
      {back === undefined ? null : (
        <Button variant="ghost" icon="arrowLeft" onClick={back.onClick}>
          {back.label}
        </Button>
      )}
      {hint === undefined ? null : <p className={styles['hint']}>{hint}</p>}
      <div className={styles['actions']}>
        {actions.map((action) => (
          <Button
            key={action.id}
            variant={action.primary === true ? 'primary' : 'secondary'}
            {...(action.icon === undefined ? {} : { icon: action.icon })}
            disabled={action.disabled === true}
            onClick={action.onClick}
          >
            {action.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
