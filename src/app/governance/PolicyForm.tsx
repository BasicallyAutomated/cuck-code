/**
 * Admin › Governance › AI policy › the policy (A4b.1): which vendors and models the organisation's work may use, the
 * strongest tier, and the monthly ceiling in USD, beside this month's spend. A draft saved whole (./policy-form.ts
 * builds the body); a refused save is said in the form, with the error's sentence. Read-only for a member who may not
 * change it (the server checks `org.manage` again).
 */
import { useState } from 'react';
import { AI_VENDOR_IDS, type AiPolicyView, type ModelTier } from '../../api/contract/index.ts';
import { errorSentence } from '../mutation-toast.ts';
import { formatDate } from '../shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import {
  Button,
  Callout,
  Checkbox,
  Inline,
  NumberField,
  Select,
  SettingsSection,
  Stack,
  TagInput,
  Text,
  useToast,
} from '@cuckcode/ui';
import {
  draftOf,
  draftProblem,
  modelAllowed,
  policyRequest,
  samePolicy,
  TIERS,
  type PolicyDraft,
} from './policy-form.ts';
import { formatUsd, useSetAiPolicy } from './use-governance.ts';

const ANY_TIER = 'any';

export function PolicyForm({ view }: { readonly view: AiPolicyView }) {
  const t = useCopy();
  const toast = useToast();
  const save = useSetAiPolicy();
  const [draft, setDraft] = useState<PolicyDraft>(() => draftOf(view.policy));
  const saved = policyRequest(draftOf(view.policy));
  const changed = !samePolicy(policyRequest(draft), saved);
  const problem = draftProblem(draft);
  const disabled = !view.canChange || save.isPending;
  const set = (patch: Partial<PolicyDraft>) => {
    setDraft({ ...draft, ...patch });
    save.reset();
  };
  const ceiling = draft.ceiling;
  return (
    <SettingsSection
      id="governance-ai-policy"
      headingLevel={3}
      title={t('governance.ai.policy.title')}
      description={t('governance.ai.policy.description')}
    >
      <Stack gap="4">
        {view.canChange ? null : <Text tone="muted">{t('governance.ai.policy.readOnly')}</Text>}
        <Text size="sm" tone="subtle">
          {view.stored && view.updatedAt !== null
            ? t('governance.ai.policy.updated', { date: formatDate(view.updatedAt) })
            : t('governance.ai.policy.open')}
        </Text>
        <Stack gap="2">
          <Checkbox
            id="governance-ai-any-vendor"
            label={t('governance.ai.policy.anyVendor')}
            checked={draft.anyVendor}
            disabled={disabled}
            onChange={(anyVendor) => {
              set({ anyVendor });
            }}
          />
          {draft.anyVendor ? null : (
            <Stack gap="2" role="group" aria-labelledby="governance-ai-vendors-label">
              <Text weight="semibold" id="governance-ai-vendors-label">
                {t('governance.ai.policy.vendors')}
              </Text>
              <Text size="sm" tone="subtle">
                {t('governance.ai.policy.vendorsDescription')}
              </Text>
              <Inline gap="3" wrap>
                {AI_VENDOR_IDS.map((vendor) => (
                  <Checkbox
                    key={vendor}
                    id={`governance-ai-vendor-${vendor}`}
                    label={t(`governance.ai.blocks.vendors.${vendor}`)}
                    checked={draft.vendors.includes(vendor)}
                    disabled={disabled}
                    onChange={(on) => {
                      set({ vendors: on ? [...draft.vendors, vendor] : draft.vendors.filter((v) => v !== vendor) });
                    }}
                  />
                ))}
              </Inline>
            </Stack>
          )}
        </Stack>
        <Stack gap="2">
          <Checkbox
            id="governance-ai-any-model"
            label={t('governance.ai.policy.anyModel')}
            checked={draft.anyModel}
            disabled={disabled}
            onChange={(anyModel) => {
              set({ anyModel });
            }}
          />
          {draft.anyModel ? null : (
            <TagInput
              id="governance-ai-models"
              label={t('governance.ai.policy.models')}
              description={t('governance.ai.policy.modelsDescription')}
              placeholder={t('governance.ai.policy.modelsPlaceholder')}
              value={draft.models}
              max={64}
              disabled={disabled}
              validate={(id) => (modelAllowed(draft, id) ? null : t('governance.ai.policy.badModel'))}
              onChange={(models) => {
                set({ models });
              }}
            />
          )}
        </Stack>
        <Select<string>
          id="governance-ai-max-tier"
          label={t('governance.ai.policy.maxTier')}
          description={t('governance.ai.policy.maxTierDescription')}
          value={draft.maxTier ?? ANY_TIER}
          disabled={disabled}
          options={[
            { value: ANY_TIER, label: t('governance.ai.policy.anyTier') },
            ...TIERS.map((tier) => ({ value: tier, label: t(`governance.ai.policy.tier.${tier}`) })),
          ]}
          onChange={(value) => {
            set({ maxTier: TIERS.find((tier): tier is ModelTier => tier === value) ?? null });
          }}
        />
        <Stack gap="1">
          <NumberField
            id="governance-ai-ceiling"
            label={t('governance.ai.policy.ceiling')}
            description={t('governance.ai.policy.ceilingDescription')}
            value={ceiling}
            min={0}
            step={10}
            format={{ kind: 'currency', currency: 'USD' }}
            disabled={disabled}
            onChange={(value) => {
              set({ ceiling: value });
            }}
          />
          <Text size="sm" tone={ceiling !== null && view.monthSpendUsd >= ceiling ? 'warning' : 'subtle'}>
            {ceiling === null
              ? t('governance.ai.policy.spent', { amount: formatUsd(view.monthSpendUsd) })
              : t('governance.ai.policy.spentOf', {
                  amount: formatUsd(view.monthSpendUsd),
                  ceiling: formatUsd(ceiling),
                })}
          </Text>
        </Stack>
        {problem === null ? null : (
          <Text size="sm" tone="danger">
            {t(`governance.ai.policy.${problem}`)}
          </Text>
        )}
        {save.isError ? (
          <Callout tone="danger" icon="warning" title={t('governance.ai.policy.saveFailed')}>
            {errorSentence(save.error)}
          </Callout>
        ) : null}
        {view.canChange ? (
          <Inline gap="2" wrap>
            <Button
              variant="primary"
              disabled={!changed || problem !== null}
              loading={save.isPending}
              onClick={() => {
                save.mutate(policyRequest(draft), {
                  onSuccess: () => {
                    toast.show({ title: t('governance.ai.policy.saved'), tone: 'success' });
                  },
                });
              }}
            >
              {t('governance.ai.policy.save')}
            </Button>
            {changed ? (
              <Button
                variant="ghost"
                disabled={save.isPending}
                onClick={() => {
                  setDraft(draftOf(view.policy));
                  save.reset();
                }}
              >
                {t('governance.ai.policy.reset')}
              </Button>
            ) : null}
          </Inline>
        ) : null}
      </Stack>
    </SettingsSection>
  );
}
