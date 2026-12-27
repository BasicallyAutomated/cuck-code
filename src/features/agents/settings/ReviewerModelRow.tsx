/**
 * Settings › Personalization › Reviewer model: the model Auto mode's reviewer asks first, and how hard it thinks. It is
 * the reviewer role's chain (Lab › Models › Chains by job): this row edits that chain's first entry; the rest stays.
 * The reviewer's default is a fast model at low effort, because it has 20 seconds to answer one verdict.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ModelChain, ModelEffortLevel } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toApiErrorBody } from '../../../app/shell/index.ts';
import { t as tPlain, useCopy } from '../../../copy/index.ts';
import { Select, SettingRow, Stack, Text, useToast } from '@cuckcode/ui';
import { withFirstEffort, withFirstModel } from './reviewer-model.ts';

const CHAINS_KEY = ['models', 'chains'] as const;
const CATALOGUE_KEY = ['models', 'catalogue'] as const;
const LEVELS: readonly ModelEffortLevel[] = ['low', 'medium', 'high', 'max'];
const DEFAULT = 'default';

export function ReviewerModelRow() {
  const t = useCopy();
  const { api } = useServices();
  const toast = useToast();
  const client = useQueryClient();
  const chains = useQuery({ queryKey: CHAINS_KEY, queryFn: ({ signal }) => api.listModelChains({ signal }) });
  const catalogue = useQuery({ queryKey: CATALOGUE_KEY, queryFn: ({ signal }) => api.listModelCatalogue({ signal }) });
  const save = useMutation({
    mutationFn: (entries: ReturnType<typeof withFirstEffort>) =>
      api.setModelChain({ role: 'reviewer', featureKey: null, entries }),
    onSuccess: () => client.invalidateQueries({ queryKey: CHAINS_KEY }),
    onError: (error) => {
      toast.show({
        title: tPlain('agents.personalization.reviewerModel.saveFailed'),
        description: tPlain(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  const chain: ModelChain | undefined = chains.data?.chains.find(
    (item) => item.role === 'reviewer' && item.featureKey === null,
  );
  const models = (catalogue.data?.models ?? []).filter(
    (model) =>
      model.listed &&
      model.available &&
      !model.capabilities.includes('embeddings') &&
      !model.capabilities.includes('rerank'),
  );
  const first = chain?.entries[0];
  if (chain === undefined || first === undefined) return null;
  const control = models.find((model) => model.id === first.modelId)?.effortControl === true;
  const options = models.some((model) => model.id === first.modelId)
    ? models
    : [...models, ...(catalogue.data?.models ?? []).filter((model) => model.id === first.modelId)];
  return (
    <SettingRow>
      <Stack gap="2">
        <Select<string>
          label={t('agents.personalization.reviewerModel.model')}
          description={t('agents.personalization.reviewerModel.description')}
          value={first.modelId}
          disabled={save.isPending}
          options={options.map((model) => ({
            value: model.id,
            label: t('aiAccounts.models.ladder.text', { value: model.displayName }),
          }))}
          onChange={(modelId) => {
            save.mutate(withFirstModel(chain, modelId, first.effort));
          }}
        />
        <Select<string>
          label={t('agents.personalization.reviewerModel.effort')}
          value={first.effort ?? DEFAULT}
          disabled={save.isPending || !control}
          options={[
            { value: DEFAULT, label: t('aiAccounts.models.chain.effort.default') },
            ...LEVELS.map((level) => ({ value: level, label: t(`aiAccounts.models.chain.effort.levels.${level}`) })),
          ]}
          onChange={(value) => {
            save.mutate(withFirstEffort(chain, LEVELS.find((level) => level === value) ?? null));
          }}
        />
        {control ? null : (
          <Text size="sm" tone="muted">
            {t('aiAccounts.models.chain.effort.none')}
          </Text>
        )}
      </Stack>
    </SettingRow>
  );
}
