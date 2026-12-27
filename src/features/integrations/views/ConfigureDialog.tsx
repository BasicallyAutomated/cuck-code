/** An installed integration's settings (FormDialog over ConfigFields from its spec). Mount it only while open. */
import { useState } from 'react';
import type { Integration, IntegrationConfig } from '../../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import { ConfigFields, FormDialog, useAnnounce, type FormFieldError } from '@cuckcode/ui';
import { configErrors, configSpecs, initialConfig } from '../describe.ts';
import { useIntegrationMutation, writeIntegration } from '../use-integrations.ts';

export interface ConfigureDialogProps {
  readonly integration: Integration;
  readonly onClose: () => void;
}

export function ConfigureDialog({ integration, onClose }: ConfigureDialogProps) {
  const t = useCopy();
  const announce = useAnnounce();
  const prefix = `configure-${integration.id}`;
  const [config, setConfig] = useState<IntegrationConfig>(() =>
    initialConfig(integration.configFields, integration.installation?.config ?? {}),
  );
  const [shown, setShown] = useState<Readonly<Record<string, CopyText>>>({});
  const save = useIntegrationMutation({
    run: (client, values: IntegrationConfig) => client.updateIntegration(integration.id, { config: values }),
    onSuccess: (saved, _values, cache) => {
      writeIntegration(cache, saved);
      announce(t('integrations.saved', { name: saved.name }));
      onClose();
    },
  });
  const errors: readonly FormFieldError[] = Object.entries(shown).map(([id, message]) => ({
    fieldId: `${prefix}-${id}`,
    message,
  }));

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('integrations.configure.title', { name: integration.name })}
      submitLabel={t('integrations.configure.submit')}
      onSubmit={() => {
        if (save.isPending) return;
        const found = configErrors(integration.configFields, config);
        setShown(found);
        if (Object.keys(found).length === 0) save.mutate(config);
      }}
      errors={errors}
      pending={save.isPending}
    >
      <ConfigFields
        idPrefix={prefix}
        fields={configSpecs(integration.configFields)}
        values={config}
        errors={shown}
        onChange={(id, value) => {
          setConfig((current) => ({ ...current, [id]: value }));
        }}
      />
    </FormDialog>
  );
}
