/**
 * Lab › Models: the catalogue (tier, capabilities, price, whether an account can pay), the routing ladder and its mode
 * (A2.39: ./LadderSection.tsx, ./RoutingModeSection.tsx), each model's best practices for workers
 * (./BestPracticesSection.tsx), the editable chain per job (./ChainsSection.tsx) with
 * "Evaluate these models" for the ones that moved (a save never runs the suite by itself), and beside them learned
 * routing and the evaluations that hold a worse model back (A4b.10: ../views/evaluations).
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { CatalogueModel } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { Heading, ListRow, RowList, Stack, StateView, type MetaItem } from '@cuckcode/ui';
import { ChainsSection } from './ChainsSection.tsx';
import { BestPracticesSection } from './BestPracticesSection.tsx';
import { LadderSection } from './LadderSection.tsx';
import { ModelInstructionsAction } from './ModelInstructionsAction.tsx';
import { RoutingModeSection } from './RoutingModeSection.tsx';
import { EvaluateChangedOffer } from '../views/evaluations/EvaluateChangedOffer.tsx';
import { EvaluationsSection } from '../views/evaluations/EvaluationsSection.tsx';
import { LearnedRoutingSection } from '../views/evaluations/LearnedRoutingSection.tsx';

const CATALOGUE_KEY = ['models', 'catalogue'] as const;
const INSTRUCTIONS_KEY = ['models', 'instructions'] as const;

export function ModelsView() {
  const t = useCopy();
  const { api } = useServices();
  const catalogue = useQuery({ queryKey: CATALOGUE_KEY, queryFn: ({ signal }) => api.listModelCatalogue({ signal }) });
  // Each model's own instructions (./ModelInstructionsAction.tsx): a save writes its answer under the same key.
  const instructions = useQuery({
    queryKey: INSTRUCTIONS_KEY,
    queryFn: ({ signal }) => api.listModelInstructions({ signal }),
  });
  const instructionsOf = (id: string): string =>
    instructions.data?.entries.find((entry) => entry.modelId === id)?.instructions ?? '';
  const { refetch: refetchCatalogue } = catalogue;
  const retryCatalogue = useCallback(() => {
    void refetchCatalogue();
  }, [refetchCatalogue]);

  const metaOf = (model: CatalogueModel): MetaItem[] => [
    { id: 'tier', label: t(`aiAccounts.models.tier.${model.tier}`) },
    { id: 'source', label: t(`aiAccounts.models.tierSource.${model.tierSource}`) },
    { id: 'caps', label: model.capabilities.map((c) => t(`aiAccounts.models.capability.${c}`)).join(', ') },
    {
      id: 'price',
      label:
        model.price === null
          ? t('aiAccounts.models.priceUnknown')
          : t('aiAccounts.models.price', {
              input: String(model.price.inputPerMTok),
              output: String(model.price.outputPerMTok),
            }),
    },
    { id: 'ctx', label: t('aiAccounts.models.context', { count: model.contextTokens.toLocaleString() }) },
    ...(instructionsOf(model.id) === ''
      ? []
      : [{ id: 'instructions', label: t('aiAccounts.models.instructions.has') }]),
    {
      id: 'avail',
      label: !model.listed
        ? t('aiAccounts.models.retired')
        : model.available
          ? t('aiAccounts.models.available')
          : t('aiAccounts.models.unavailable'),
    },
  ];
  const nameOf = (id: string): string => catalogue.data?.models.find((model) => model.id === id)?.displayName ?? id;
  return (
    <Stack gap="8">
      <Stack gap="3">
        <Heading level={3} size="md">
          {t('aiAccounts.models.catalogue')}
        </Heading>
        <StateView
          state={toAsyncState(
            { status: catalogue.status, data: catalogue.data, error: catalogue.error },
            retryCatalogue,
          )}
          label={t('aiAccounts.models.regionLabel')}
          isEmpty={(data) => data.models.length === 0}
          empty={{
            icon: 'routeLab',
            title: t('aiAccounts.models.empty.title'),
            description: t('aiAccounts.models.empty.description'),
          }}
          errorTitle={t('aiAccounts.models.errorTitle')}
        >
          {(data) => (
            <RowList label={t('aiAccounts.models.catalogue')}>
              {data.models.map((model) => (
                <ListRow
                  key={model.id}
                  title={model.displayName}
                  meta={metaOf(model)}
                  trailing={<ModelInstructionsAction model={model} current={instructionsOf(model.id)} />}
                />
              ))}
            </RowList>
          )}
        </StateView>
      </Stack>
      <LadderSection
        models={(catalogue.data?.models ?? []).filter((model) => !model.capabilities.includes('decision'))}
      />
      <BestPracticesSection models={catalogue.data?.models ?? []} />
      <RoutingModeSection />
      <EvaluateChangedOffer nameOf={nameOf} />
      <ChainsSection models={catalogue.data?.models ?? []} />
      <LearnedRoutingSection nameOf={nameOf} />
      <EvaluationsSection nameOf={nameOf} />
    </Stack>
  );
}
