/**
 * FlagOverridesPanel — the flags as a named list of FlagOverrideRows (Dividers between), then an ActionBar with
 * Reset overrides (disabled while there is none).
 */
import { t } from '../../adapters/strings.ts';
import type { FlagOverridesPanelProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { Divider } from '../../Divider/Divider.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { FlagOverrideRow } from '../FlagOverrideRow/FlagOverrideRow.tsx';

export function FlagOverridesPanel({ label, flags, onOverride, onReset }: FlagOverridesPanelProps) {
  return (
    <div data-ui="flag-overrides-panel">
      <Stack gap="3">
        <Stack as="ul" role="list" aria-label={label} gap="0">
          {flags.map((flag, index) => (
            <Stack as="li" gap="0" key={flag.name}>
              {index > 0 ? <Divider /> : null}
              <FlagOverrideRow flag={flag} onOverride={onOverride} />
            </Stack>
          ))}
        </Stack>
        <ActionBar
          align="start"
          size="md"
          actions={[
            {
              id: 'reset',
              label: t('ui.flagOverrides.reset'),
              onSelect: onReset,
              disabled: flags.every((flag) => flag.override === null),
            },
          ]}
        />
      </Stack>
    </div>
  );
}
