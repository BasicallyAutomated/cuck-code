/**
 * FlagOverrideRow — one flag: its name (mono) and description, Badges for the default, the server's value and the
 * value in effect, and a Default / On / Off SegmentedControl for a local override.
 */
import { t } from '../../adapters/strings.ts';
import type { FlagOverrideRowProps } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { SegmentedControl } from '../../SegmentedControl/SegmentedControl.tsx';
import styles from './FlagOverrideRow.module.css';

type Choice = 'default' | 'on' | 'off';

const onOff = (value: boolean): 'on' | 'off' => (value ? 'on' : 'off');

export function FlagOverrideRow({ flag, onOverride }: FlagOverrideRowProps) {
  const choice: Choice = flag.override === null ? 'default' : onOff(flag.override);
  return (
    <div className={styles['flag-override-row']} data-ui="flag-override-row">
      <div className={styles['about']}>
        <p className={styles['name']}>{flag.name}</p>
        <p className={styles['description']}>{flag.description}</p>
        <div className={styles['badges']}>
          <Badge tone="neutral">{t(`ui.flagOverrides.defaultValue.${onOff(flag.defaultValue)}`)}</Badge>
          <Badge tone="neutral">
            {flag.remoteValue === null
              ? t('ui.flagOverrides.remoteValue.none')
              : t(`ui.flagOverrides.remoteValue.${onOff(flag.remoteValue)}`)}
          </Badge>
          <Badge tone={flag.value ? 'success' : 'neutral'}>
            {t(`ui.flagOverrides.effective.${onOff(flag.value)}`)}
          </Badge>
        </div>
      </div>
      <SegmentedControl<Choice>
        label={t('ui.flagOverrides.override', { name: flag.name })}
        value={choice}
        options={[
          { value: 'default', label: t('ui.flagOverrides.choice.default') },
          { value: 'on', label: t('ui.flagOverrides.choice.on') },
          { value: 'off', label: t('ui.flagOverrides.choice.off') },
        ]}
        onChange={(next) => {
          onOverride(flag.name, next === 'default' ? null : next === 'on');
        }}
      />
    </div>
  );
}
