/**
 * Adding a model to a job's chain, or replacing one in place (Lab › Models › Chains by job). The picker is the live
 * catalogue grouped by vendor, each model saying its tier and whether an account can pay for it; a retired model is
 * never offered, nor one that cannot do the job.
 */
import { useState } from 'react';
import type { CatalogueModel, ModelChain } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { FormDialog, Select, Text } from '@cuckcode/ui';
import { pickableModels } from './chain-edit.ts';

export interface ChainModelDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly chain: ModelChain;
  /** The entry being replaced (its place and model), or null to add one at the end. */
  readonly replacing: { readonly index: number; readonly modelId: string } | null;
  readonly models: readonly CatalogueModel[];
  readonly pending: boolean;
  readonly onPick: (modelId: string) => void;
}

export function ChainModelDialog(props: ChainModelDialogProps) {
  const t = useCopy();
  const { chain, replacing, models } = props;
  const offered = pickableModels(models, chain, replacing?.modelId ?? null);
  // The section remounts the dialog per opening (its `key`), so the pick starts from the first offered model.
  const [modelId, setModelId] = useState(offered[0]?.id ?? '');
  const job = t(`aiAccounts.models.roles.${chain.role}`);
  const nameOf = (id: string): string => models.find((model) => model.id === id)?.displayName ?? id;

  return (
    <FormDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={
        replacing === null
          ? t('aiAccounts.models.chain.dialog.addTitle', { job })
          : t('aiAccounts.models.chain.dialog.replaceTitle', { model: nameOf(replacing.modelId) })
      }
      description={t('aiAccounts.models.chain.dialog.description')}
      submitLabel={
        replacing === null ? t('aiAccounts.models.chain.dialog.add') : t('aiAccounts.models.chain.dialog.replace')
      }
      onSubmit={() => {
        if (modelId === '') props.onOpenChange(false);
        else props.onPick(modelId);
      }}
      pending={props.pending}
    >
      {offered.length === 0 ? (
        <Text size="sm" tone="muted">
          {t('aiAccounts.models.chain.dialog.none')}
        </Text>
      ) : (
        <Select
          label={t('aiAccounts.models.chain.dialog.model')}
          value={modelId}
          options={offered.map((model) => ({
            value: model.id,
            group: t(`aiAccounts.accounts.vendors.${model.vendor}`),
            label: t(
              model.available
                ? 'aiAccounts.models.chain.dialog.option'
                : 'aiAccounts.models.chain.dialog.optionNoAccount',
              { model: model.displayName, tier: t(`aiAccounts.models.tier.${model.tier}`) },
            ),
          }))}
          onChange={setModelId}
        />
      )}
    </FormDialog>
  );
}
