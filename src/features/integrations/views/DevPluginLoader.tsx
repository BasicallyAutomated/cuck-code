/**
 * Plugin dev mode (dev and e2e builds, `plugins.devMode`): choose a plugin's manifest (JSON) and bundle (JS); the
 * manifest goes through the same validator a server runs (its problems listed), then the plugin runs here in the
 * sandbox until the page reloads — its storage in memory, nothing sent to the server.
 */
import { useState } from 'react';
import { parsePluginManifest, PLUGIN_LIMITS, type PluginIssue } from '../../../api/contract/index.ts';
import { addDevPlugin } from '../../../app/plugins/index.ts';
import { pluralForm } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { Callout, FileDropzone, IssueList, SettingsSection, Stack, Text, useAnnounce } from '@cuckcode/ui';

type Outcome =
  | { readonly kind: 'idle' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'tooBig' }
  | { readonly kind: 'invalid'; readonly issues: readonly PluginIssue[] };

export function DevPluginLoader() {
  const t = useCopy();
  const announce = useAnnounce();
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'idle' });

  const load = async (files: readonly File[]): Promise<void> => {
    const manifestFile = files.find((file) => file.name.endsWith('.json'));
    const bundleFile = files.find((file) => file.name.endsWith('.js'));
    if (manifestFile === undefined || bundleFile === undefined) {
      setOutcome({ kind: 'missing' });
      return;
    }
    const [manifestText, source] = await Promise.all([manifestFile.text(), bundleFile.text()]);
    if (source.length > PLUGIN_LIMITS.bundle) {
      setOutcome({ kind: 'tooBig' });
      return;
    }
    const checked = parsePluginManifest(manifestText);
    if (!checked.ok) {
      setOutcome({ kind: 'invalid', issues: checked.issues });
      return;
    }
    addDevPlugin({ plugin: { id: checked.manifest.id, manifest: checked.manifest, origin: 'dev' }, source });
    setOutcome({ kind: 'idle' });
    announce(t('integrations.plugins.dev.loaded', { name: checked.manifest.name }));
  };

  return (
    <SettingsSection headingLevel={2} id="integrations-plugin-dev" title={t('integrations.plugins.dev.title')}>
      <Stack gap="3">
        <Text size="sm" tone="muted">
          {t('integrations.plugins.dev.description')}
        </Text>
        <FileDropzone
          label={t('integrations.plugins.dev.choose')}
          accept={['.json', '.js', 'application/json', 'text/javascript']}
          maxSize={PLUGIN_LIMITS.bundle * 4}
          onFiles={(files) => {
            void load(files);
          }}
        />
        {outcome.kind === 'missing' ? (
          <Callout tone="warning" icon="warning">
            {t('integrations.plugins.dev.missing')}
          </Callout>
        ) : null}
        {outcome.kind === 'tooBig' ? (
          <Callout tone="danger" icon="error">
            {t('integrations.plugins.dev.tooBig')}
          </Callout>
        ) : null}
        {outcome.kind === 'invalid' ? (
          <IssueList
            title={
              pluralForm(outcome.issues.length) === 'one'
                ? t('integrations.plugins.dev.invalid.one', { count: outcome.issues.length })
                : t('integrations.plugins.dev.invalid.other', { count: outcome.issues.length })
            }
            issues={outcome.issues.map((issue, index) => ({
              id: `${issue.path}:${String(index)}`,
              text: t('integrations.data', { value: issue.message }),
            }))}
          />
        ) : null}
      </Stack>
    </SettingsSection>
  );
}
