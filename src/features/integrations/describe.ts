/**
 * Glue between the integrations API and the library's parts: an integration's icon, its consent subject, what it may
 * read or do (ScopeList groups), the consent notes, its settings as ConfigFields specs, and its status. No visuals.
 */
import type {
  Integration,
  IntegrationCategory,
  IntegrationConfig,
  IntegrationConfigField,
} from '../../api/contract/index.ts';
import { pluginGroups, scopeGroups } from '../../app/platform/vocabulary.ts';
import { t, type CopyText } from '../../copy/index.ts';
import type { ConfigFieldSpec, ConsentSubject, IconName, ScopeGroup, StatusSpec } from '@cuckcode/ui';

const CATEGORY_ICONS: Readonly<Record<IntegrationCategory, IconName>> = {
  communication: 'message',
  productivity: 'routeTasks',
  developer: 'code',
  files: 'folder',
  sales: 'routeShop',
  analytics: 'routeAnalytics',
};

export const integrationIcon = (integration: Integration): IconName =>
  integration.kind === 'plugin' ? 'plugin' : CATEGORY_ICONS[integration.category];

export const subjectOf = (integration: Integration): ConsentSubject => ({
  name: integration.name,
  publisher: integration.publisher.name,
  verified: integration.publisher.verified,
  icon: integrationIcon(integration),
  url: integration.publisher.url,
  kind: t(`integrations.common.kind.${integration.kind}`),
});

/** What it may see and do: a service's scopes, or a plugin's permissions and extension points. */
export const accessGroups = (integration: Integration): readonly ScopeGroup[] =>
  integration.plugin === null ? scopeGroups(integration.scopes) : pluginGroups(integration.plugin);

export function consentNotes(integration: Integration): readonly CopyText[] {
  return [
    integration.kind === 'plugin' ? t('integrations.consent.notes.plugin') : t('integrations.consent.notes.service'),
    ...(integration.publisher.verified ? [] : [t('integrations.consent.notes.unverified')]),
    t('integrations.consent.notes.remove'),
  ];
}

const data = (value: string): CopyText => t('integrations.data', { value });

export function configSpecs(fields: readonly IntegrationConfigField[]): readonly ConfigFieldSpec[] {
  return fields.map((field): ConfigFieldSpec => {
    const description = field.description === undefined ? {} : { description: data(field.description) };
    if (field.kind === 'switch') return { kind: 'switch', id: field.id, label: data(field.label), ...description };
    if (field.kind === 'select') {
      return {
        kind: 'select',
        id: field.id,
        label: data(field.label),
        required: field.required,
        options: field.options.map((option) => ({ value: option.value, label: data(option.label) })),
        ...description,
      };
    }
    return {
      kind: 'text',
      id: field.id,
      label: data(field.label),
      required: field.required,
      ...(field.placeholder === undefined ? {} : { placeholder: data(field.placeholder) }),
      ...description,
    };
  });
}

/** Each required text or select setting that is empty, as a field id → message map. */
export function configErrors(
  fields: readonly IntegrationConfigField[],
  values: IntegrationConfig,
): Readonly<Record<string, CopyText>> {
  return Object.fromEntries(
    fields.flatMap((field) => {
      if (field.kind === 'switch' || !field.required) return [];
      const value = values[field.id];
      if (field.kind === 'select' && value === undefined) return [];
      return typeof value === 'string' && value.trim() !== ''
        ? []
        : [[field.id, t('integrations.configure.required', { field: field.label })]];
    }),
  );
}

/** A required select starts on its first option (what ConfigFields shows). */
export function initialConfig(
  fields: readonly IntegrationConfigField[],
  current: IntegrationConfig,
): IntegrationConfig {
  return Object.fromEntries(
    fields.flatMap((field) => {
      const value = current[field.id];
      if (value !== undefined) return [[field.id, value]];
      if (field.kind === 'select' && field.required && field.options[0] !== undefined) {
        return [[field.id, field.options[0].value]];
      }
      if (field.kind === 'switch') return [[field.id, false]];
      return [];
    }),
  );
}

export function integrationStatus(integration: Integration): StatusSpec | undefined {
  const { installation } = integration;
  if (installation === null) return undefined;
  return installation.status === 'active'
    ? { tone: 'success', label: t('integrations.common.installed') }
    : { tone: 'warning', label: t('integrations.common.needsAttention') };
}
