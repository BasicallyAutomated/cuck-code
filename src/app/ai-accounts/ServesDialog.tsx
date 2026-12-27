/**
 * Which models an account of one's own server answers (an OpenAI-compatible, local or Ollama account): chat,
 * embedding and rerank models alike, so the Embedder and the Reranker of Lab › Models can be paid by it. A call for a
 * model goes only to an account that serves it (`serves`; none ticked: every model of its vendor). A model it served
 * that the catalogue no longer lists stays ticked until it is cleared.
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { AiAccount, CatalogueModel, ModelVendor } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import { CheckboxGroup, FormDialog, StateView } from '@cuckcode/ui';
import { useServices } from '../services.ts';
import { toAsyncState } from '../shell/index.ts';
import { useUpdateAccount } from './use-accounts.ts';

const CATALOGUE_KEY = ['models', 'catalogue'] as const;

/** The vendors whose accounts are a server of the person's own, answering whichever models it loads. */
const OWN_SERVER_VENDORS: readonly ModelVendor[] = ['openai-compatible', 'local', 'ollama'];

const kindOf = (model: CatalogueModel): 'chat' | 'embeddings' | 'rerank' =>
  model.capabilities.includes('embeddings') ? 'embeddings' : model.capabilities.includes('rerank') ? 'rerank' : 'chat';

export function ServesDialog({ account, onClose }: { readonly account: AiAccount; readonly onClose: () => void }) {
  const t = useCopy();
  const { api } = useServices();
  const catalogue = useQuery({ queryKey: CATALOGUE_KEY, queryFn: ({ signal }) => api.listModelCatalogue({ signal }) });
  const [serves, setServes] = useState<readonly string[]>(account.serves);
  const update = useUpdateAccount();

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('aiAccounts.accounts.serves.title', { label: account.label })}
      description={t('aiAccounts.accounts.serves.description')}
      submitLabel={t('aiAccounts.accounts.serves.submit')}
      onSubmit={() => {
        if (update.isPending) return;
        update.mutate({ id: account.id, patch: { serves } }, { onSuccess: onClose });
      }}
      pending={update.isPending}
      size="lg"
    >
      <StateView
        state={toAsyncState({ status: catalogue.status, data: catalogue.data, error: catalogue.error }, () => {
          void catalogue.refetch();
        })}
        label={t('aiAccounts.accounts.serves.action')}
        isEmpty={(data) => data.models.every((model) => !OWN_SERVER_VENDORS.includes(model.vendor))}
        empty={{ icon: 'routeLab', title: t('aiAccounts.accounts.serves.none') }}
        errorTitle={t('aiAccounts.models.errorTitle')}
      >
        {(data) => {
          const offered = data.models.filter((model) => OWN_SERVER_VENDORS.includes(model.vendor));
          return (
            <CheckboxGroup<string>
              label={t('aiAccounts.accounts.serves.action')}
              columns={2}
              groups={[
                {
                  id: 'models',
                  options: offered.map((model) => ({
                    value: model.id,
                    label: t('aiAccounts.accounts.serves.option', {
                      model: model.displayName,
                      kind: t(`aiAccounts.accounts.serves.kinds.${kindOf(model)}`),
                    }),
                  })),
                },
              ]}
              // A model it serves that the catalogue no longer lists is kept (it was not offered to untick).
              value={serves.filter((id) => offered.some((model) => model.id === id))}
              onChange={(next) => {
                setServes([...serves.filter((id) => !offered.some((model) => model.id === id)), ...next]);
              }}
            />
          );
        }}
      </StateView>
    </FormDialog>
  );
}
