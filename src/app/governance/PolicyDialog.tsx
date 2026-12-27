/** Admin › Governance › Safety: the policy dialog (what each finding does; A4b.8). Saved whole; the answer refreshes the page. */
import { useState } from 'react';
import type { AdvisorySeverity, SafetyPolicy, ScanAction } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import { FormDialog, Select, Stack, useToast } from '@cuckcode/ui';
import { ACTIONS, CLASSES, NONE, SEVERITIES, severityText } from './safety-text.ts';
import { useSetPolicy } from './use-governance.ts';

export function PolicyDialog(props: { readonly policy: SafetyPolicy; readonly onClose: () => void }) {
  const t = useCopy();
  const toast = useToast();
  const save = useSetPolicy();
  const [policy, setPolicy] = useState<SafetyPolicy>(props.policy);
  const actionOptions = ACTIONS.map((value) => ({ value, label: t(`governance.safety.action.${value}`) }));
  const severityOptions = [
    { value: NONE, label: t('governance.safety.noSeverity') },
    ...SEVERITIES.map((value) => ({ value, label: severityText(t, value) })),
  ];
  const toSeverity = (value: string): AdvisorySeverity | null => SEVERITIES.find((each) => each === value) ?? null;
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
      title={t('governance.safety.policyDialog')}
      description={t('governance.safety.policyDescription')}
      submitLabel={t('governance.safety.savePolicy')}
      pending={save.isPending}
      onSubmit={() => {
        save.mutate(policy, {
          onSuccess: () => {
            toast.show({ title: t('governance.safety.policySaved'), tone: 'success' });
            props.onClose();
          },
        });
      }}
    >
      <Stack gap="3">
        <Select<ScanAction>
          label={t('governance.safety.secrets')}
          value={policy.secrets}
          options={actionOptions}
          onChange={(secrets) => {
            setPolicy({ ...policy, secrets });
          }}
        />
        <Select<string>
          label={t('governance.safety.advisoryBlockAt')}
          value={policy.advisoryBlockAt ?? NONE}
          options={severityOptions}
          onChange={(value) => {
            setPolicy({ ...policy, advisoryBlockAt: toSeverity(value) });
          }}
        />
        <Select<string>
          label={t('governance.safety.advisoryWarnAt')}
          value={policy.advisoryWarnAt ?? NONE}
          options={severityOptions}
          onChange={(value) => {
            setPolicy({ ...policy, advisoryWarnAt: toSeverity(value) });
          }}
        />
        {CLASSES.map((licenceClass) => (
          <Select<ScanAction>
            key={licenceClass}
            label={t(`governance.safety.licence.${licenceClass}`)}
            value={policy.licences[licenceClass]}
            options={actionOptions}
            onChange={(action) => {
              setPolicy({ ...policy, licences: { ...policy.licences, [licenceClass]: action } });
            }}
          />
        ))}
      </Stack>
    </FormDialog>
  );
}
