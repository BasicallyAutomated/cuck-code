/**
 * Project settings › Licences (2026-11-30: the licence check is set project by project): one select per licence
 * class, "Organisation's policy" (the class is left out of `settings.licences`, so the organisation's safety policy
 * decides) or this project's own Block, Warn or Off. Saved with the rest of the settings, the map whole.
 */
import {
  SAFETY_LICENCE_CLASSES,
  SCAN_ACTIONS,
  type CodeProjectLicences,
  type LicenceClass,
  type ScanAction,
} from '../../../../api/contract/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Select, Stack, Text } from '@cuckcode/ui';

/** The class follows the organisation's policy (never a stored action). */
const INHERIT = 'inherit';
type Choice = ScanAction | typeof INHERIT;

/** `licences` with `licenceClass` set to `choice` (inherit: left out). */
function withChoice(licences: CodeProjectLicences, licenceClass: LicenceClass, choice: Choice): CodeProjectLicences {
  const next: Partial<Record<LicenceClass, ScanAction>> = {};
  for (const each of SAFETY_LICENCE_CLASSES) {
    const action = each === licenceClass ? (choice === INHERIT ? undefined : choice) : licences[each];
    if (action !== undefined) next[each] = action;
  }
  return next;
}

export function LicenceSettings({
  value,
  onChange,
}: {
  readonly value: CodeProjectLicences;
  readonly onChange: (licences: CodeProjectLicences) => void;
}) {
  const t = useCopy();
  const choices: readonly Choice[] = [INHERIT, ...SCAN_ACTIONS];
  const options = choices.map((choice) => ({
    value: choice,
    label: t(`code.settings.licenceAction.${choice}`),
  }));
  return (
    <Stack gap="2">
      <Text weight="semibold">{t('code.settings.licences')}</Text>
      <Text size="sm" tone="muted">
        {t('code.settings.licencesDescription')}
      </Text>
      {SAFETY_LICENCE_CLASSES.map((licenceClass) => (
        <Select<Choice>
          key={licenceClass}
          id={`code-settings-licence-${licenceClass}`}
          label={t(`code.settings.licenceClass.${licenceClass}`)}
          value={value[licenceClass] ?? INHERIT}
          options={options}
          onChange={(choice) => {
            onChange(withChoice(value, licenceClass, choice));
          }}
        />
      ))}
    </Stack>
  );
}
