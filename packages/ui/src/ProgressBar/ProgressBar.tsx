/**
 * ProgressBar — Base UI's Progress (role progressbar, aria-valuenow/-valuetext, the label wired to the bar)
 * drawn as the library's rounded track: the label and value text above, the fill in the first chart colour.
 * `value={null}` is indeterminate: no value text, and a soft segment drifts along the track on the glide curve;
 * under reduced motion the drift stops and the whole track breathes in opacity instead (chapter 06).
 */
import { Progress } from '@base-ui/react/progress';
import { t } from '../adapters/strings.ts';
import type { ProgressBarProps } from '../types.ts';
import { formatValue } from '../Chart/format.ts';
import { cx } from '../lib/cx.ts';
import hidden from '../primitives/visually-hidden.module.css';
import styles from './ProgressBar.module.css';

export function ProgressBar({ label, hideLabel = false, value, max = 100, valueText, size = 'md' }: ProgressBarProps) {
  const determinate = value !== null && Number.isFinite(value);
  const text = determinate
    ? (valueText ?? formatValue(max > 0 ? Math.min(max, Math.max(0, value)) / max : 0, { kind: 'percent' }))
    : t('ui.progressBar.indeterminate');
  return (
    <Progress.Root
      value={determinate ? value : null}
      max={max}
      getAriaValueText={() => text}
      className={cx(styles['progress'], styles[size])}
      data-ui="progress-bar"
    >
      <div className={cx(styles['head'], hideLabel && hidden['visually-hidden'])}>
        <Progress.Label className={styles['label']}>{label}</Progress.Label>
        {determinate ? <Progress.Value className={styles['value']}>{() => text}</Progress.Value> : null}
      </div>
      <Progress.Track className={styles['track']} data-part="track">
        <Progress.Indicator className={styles['fill']} data-part="fill" />
      </Progress.Track>
    </Progress.Root>
  );
}
