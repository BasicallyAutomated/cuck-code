/**
 * Installing an integration: the consent step (ConsentDialog) — who makes it, what it will be able to see and do, the
 * notes — with its settings asked at the same time (ConfigFields). Allow sends exactly the scopes shown. Mount it only
 * while open.
 */
import { useState } from 'react';
import type { Integration, IntegrationConfig } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { ConfigFields, ConsentDialog, useAnnounce } from '@cuckcode/ui';
import { accessGroups, configErrors, configSpecs, consentNotes, initialConfig, subjectOf } from '../describe.ts';
import { useIntegrationMutation, writeIntegration } from '../use-integrations.ts';

/** Its settings' field id prefix. */
const INSTALL_PREFIX = 'install';

export interface InstallDialogProps {
  readonly integration: Integration;
  readonly onClose: () => void;
}

export function InstallDialog({ integration, onClose }: InstallDialogProps) {
  const t = useCopy();
  const announce = useAnnounce();
  const [config, setConfig] = useState<IntegrationConfig>(() => initialConfig(integration.configFields, {}));
  const [showErrors, setShowErrors] = useState(false);
  const install = useIntegrationMutation({
    run: (client, values: IntegrationConfig) =>
      client.installIntegration(integration.id, { scopes: integration.scopes, config: values }),
    failureTitle: 'integrations.common.installFailed',
    onSuccess: (installed, _values, cache) => {
      writeIntegration(cache, installed);
      announce(t('integrations.installedToast', { name: installed.name }));
      onClose();
    },
  });
  const errors = configErrors(integration.configFields, config);

  return (
    <ConsentDialog
      open
      onClose={onClose}
      subject={subjectOf(integration)}
      groups={accessGroups(integration)}
      notes={consentNotes(integration)}
      allowLabel={t('integrations.consent.allow')}
      pending={install.isPending}
      onAllow={() => {
        if (install.isPending) return;
        setShowErrors(true);
        if (Object.keys(errors).length === 0) install.mutate(config);
      }}
    >
      {integration.configFields.length === 0 ? null : (
        <ConfigFields
          idPrefix={[INSTALL_PREFIX, integration.id].join('-')}
          fields={configSpecs(integration.configFields)}
          values={config}
          errors={showErrors ? errors : {}}
          disabled={install.isPending}
          onChange={(id, value) => {
            setConfig((current) => ({ ...current, [id]: value }));
          }}
        />
      )}
    </ConsentDialog>
  );
}
