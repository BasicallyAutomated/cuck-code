/**
 * Lab › Models › Chains by job: each job's ordered models, editable. A model can be added (a picker over the live
 * catalogue, grouped by vendor), replaced in place, removed or moved; each change saves the whole chain. An entry
 * that cannot run here says why (no account pays for it, or its vendor retired it): a call skips it and its hops say
 * so. A default chain is built from the vendors this person has an account for, so it changes with them; a saved one
 * stays as saved.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import type {
  CatalogueModel,
  ModelChain,
  ModelChainEntry,
  ModelChainEntryStatus,
  ModelChainList,
  ModelEffortLevel,
} from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toApiErrorBody, toAsyncState } from '../../../app/shell/index.ts';
import { t as tPlain, useCopy, type CopyText } from '../../../copy/index.ts';
import { Button, Heading, Inline, ListRow, RowList, Select, Stack, StateView, Text, useToast } from '@cuckcode/ui';
import { ChainModelDialog } from './ChainModelDialog.tsx';
import { InUseLine } from './InUseLine.tsx';
import { addEntry, moveEntry, pickableModels, removeEntry, replaceEntry, setEntryEffort } from './chain-edit.ts';
import { EVALUATIONS_KEY } from '../views/evaluations/evaluationsKey.ts';

const CHAINS_KEY = ['models', 'chains'] as const;
const EFFORT_LEVELS: readonly ModelEffortLevel[] = ['low', 'medium', 'high', 'max'];
const DEFAULT_EFFORT = 'default';

interface DialogState {
  readonly chain: ModelChain;
  readonly replacing: { readonly index: number; readonly modelId: string } | null;
  readonly opened: number;
}

export function ChainsSection({ models }: { readonly models: readonly CatalogueModel[] }) {
  const t = useCopy();
  const { api } = useServices();
  const toast = useToast();
  const client = useQueryClient();
  const chains = useQuery({ queryKey: CHAINS_KEY, queryFn: ({ signal }) => api.listModelChains({ signal }) });
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [openings, setOpenings] = useState(0);
  const save = useMutation({
    mutationFn: (chain: { role: ModelChain['role']; featureKey: string | null; entries: ModelChainEntry[] }) =>
      api.setModelChain(chain),
    onSuccess: async () => {
      setDialog(null);
      // The save runs no evaluation; the offer beside the chains re-reads which models moved.
      await Promise.all([
        client.invalidateQueries({ queryKey: CHAINS_KEY }),
        client.invalidateQueries({ queryKey: EVALUATIONS_KEY }),
      ]);
    },
    onError: (error) => {
      toast.show({
        title: tPlain('aiAccounts.models.saveFailed'),
        description: tPlain(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  // Re-index everything after the Embedder changed (2026-11-26: a button, never automatic).
  const reindex = useMutation({
    mutationFn: () => api.reindexEmbeddings(),
    onSuccess: async (result) => {
      toast.show({ title: tPlain('aiAccounts.models.inUse.kept.started', { count: result.indexes }), tone: 'success' });
      await client.invalidateQueries({ queryKey: CHAINS_KEY });
    },
    onError: (error) => {
      toast.show({
        title: tPlain('aiAccounts.models.inUse.kept.failed'),
        description: tPlain(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  const { refetch } = chains;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const hasEffortControl = (id: string): boolean => models.find((model) => model.id === id)?.effortControl === true;
  const nameOf = (id: string): string => models.find((model) => model.id === id)?.displayName ?? id;
  const saveEntries = (chain: ModelChain, entries: ModelChainEntry[]): void => {
    save.mutate({ role: chain.role, featureKey: chain.featureKey, entries });
  };
  const open = (chain: ModelChain, replacing: DialogState['replacing']): void => {
    setOpenings((count) => count + 1);
    setDialog({ chain, replacing, opened: openings + 1 });
  };
  const statusLine = (status: ModelChainEntryStatus): CopyText | null =>
    status === 'no-account'
      ? t('aiAccounts.models.chain.status.noAccount')
      : status === 'not-listed'
        ? t('aiAccounts.models.chain.status.notListed')
        : null;

  return (
    <Stack gap="3">
      <Heading level={3} size="md">
        {t('aiAccounts.models.chains')}
      </Heading>
      <Text size="sm" tone="muted">
        {t('aiAccounts.models.chainsDescription')}
      </Text>
      <StateView
        state={toAsyncState({ status: chains.status, data: chains.data, error: chains.error }, retry)}
        label={t('aiAccounts.models.chains')}
        isEmpty={(data: ModelChainList) => data.chains.length === 0}
        empty={{
          icon: 'routeLab',
          title: t('aiAccounts.models.empty.title'),
          description: t('aiAccounts.models.empty.description'),
        }}
        errorTitle={t('aiAccounts.models.errorTitle')}
      >
        {(data) => (
          <Stack gap="6">
            {data.chains.map((chain) => {
              const job = `${t(`aiAccounts.models.roles.${chain.role}`)}${
                chain.featureKey === null ? '' : ` (${chain.featureKey})`
              }`;
              // The Embedder and the Reranker use ONE model: it is replaced, never joined by a second.
              const oneModel = chain.role === 'embedder' || chain.role === 'reranker';
              const canAdd = pickableModels(models, chain).length > 0 && !(oneModel && chain.entries.length > 0);
              const fromServer = !chain.custom && chain.inUse?.from === 'environment';
              return (
                <Stack key={`${chain.role}:${chain.featureKey ?? ''}`} gap="2">
                  <Inline justify="between" align="center" wrap>
                    <Heading level={4} size="sm">
                      {job}
                    </Heading>
                    <Inline gap="2" align="center" wrap>
                      <Text size="sm" tone="muted">
                        {chain.custom
                          ? t('aiAccounts.models.custom')
                          : fromServer
                            ? t('aiAccounts.models.shippedEnvironment')
                            : t('aiAccounts.models.shipped')}
                      </Text>
                      <Button
                        size="sm"
                        variant="secondary"
                        icon="plus"
                        disabled={save.isPending || !canAdd}
                        onClick={() => {
                          open(chain, null);
                        }}
                      >
                        {t('aiAccounts.models.chain.add')}
                      </Button>
                      {chain.custom ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={save.isPending}
                          onClick={() => {
                            saveEntries(chain, []);
                          }}
                        >
                          {t('aiAccounts.models.restore')}
                        </Button>
                      ) : null}
                    </Inline>
                  </Inline>
                  {chain.inUse !== undefined && (chain.role === 'embedder' || chain.role === 'reranker') ? (
                    <InUseLine
                      role={chain.role}
                      inUse={chain.inUse}
                      models={models}
                      onReindex={() => {
                        reindex.mutate();
                      }}
                      reindexing={reindex.isPending}
                    />
                  ) : null}
                  {chain.entries.length === 0 ? (
                    // Nothing listed: the empty sentence only when nothing at all can do the job.
                    chain.inUse === undefined ? (
                      <Text size="sm" tone="warning">
                        {t('aiAccounts.models.chain.empty')}
                      </Text>
                    ) : null
                  ) : (
                    <RowList label={t(`aiAccounts.models.roles.${chain.role}`)}>
                      {chain.entries.map((entry, index) => {
                        const line = statusLine(entry.status);
                        return (
                          <ListRow
                            key={entry.modelId}
                            title={`${String(index + 1)}. ${nameOf(entry.modelId)}`}
                            meta={line === null ? [] : [{ id: 'status', label: line, tone: 'warning' }]}
                            trailing={
                              <Inline gap="2" wrap>
                                {oneModel ? null : (
                                  <>
                                    <Select<string>
                                      label={t('aiAccounts.models.chain.effort.label', {
                                        model: nameOf(entry.modelId),
                                      })}
                                      hideLabel
                                      value={entry.effort ?? DEFAULT_EFFORT}
                                      disabled={save.isPending || !hasEffortControl(entry.modelId)}
                                      {...(hasEffortControl(entry.modelId)
                                        ? {}
                                        : { description: t('aiAccounts.models.chain.effort.none') })}
                                      options={[
                                        { value: DEFAULT_EFFORT, label: t('aiAccounts.models.chain.effort.default') },
                                        ...EFFORT_LEVELS.map((level) => ({
                                          value: level,
                                          label: t(`aiAccounts.models.chain.effort.levels.${level}`),
                                        })),
                                      ]}
                                      onChange={(value) => {
                                        saveEntries(
                                          chain,
                                          setEntryEffort(
                                            chain,
                                            index,
                                            EFFORT_LEVELS.find((level) => level === value) ?? null,
                                          ),
                                        );
                                      }}
                                    />
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      disabled={index === 0 || save.isPending}
                                      onClick={() => {
                                        saveEntries(chain, moveEntry(chain, index, -1));
                                      }}
                                    >
                                      {t('aiAccounts.models.moveUp')}
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      disabled={index === chain.entries.length - 1 || save.isPending}
                                      onClick={() => {
                                        saveEntries(chain, moveEntry(chain, index, 1));
                                      }}
                                    >
                                      {t('aiAccounts.models.moveDown')}
                                    </Button>
                                  </>
                                )}
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  disabled={save.isPending}
                                  onClick={() => {
                                    open(chain, { index, modelId: entry.modelId });
                                  }}
                                >
                                  {t('aiAccounts.models.chain.replace')}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  // A job keeps at least one model: an empty save would restore the default.
                                  disabled={chain.entries.length === 1 || save.isPending}
                                  onClick={() => {
                                    saveEntries(chain, removeEntry(chain, index));
                                  }}
                                >
                                  {t('aiAccounts.models.chain.remove')}
                                </Button>
                              </Inline>
                            }
                          />
                        );
                      })}
                    </RowList>
                  )}
                </Stack>
              );
            })}
          </Stack>
        )}
      </StateView>
      {dialog === null ? null : (
        <ChainModelDialog
          key={dialog.opened}
          open
          onOpenChange={(next) => {
            if (!next) setDialog(null);
          }}
          chain={dialog.chain}
          replacing={dialog.replacing}
          models={models}
          pending={save.isPending}
          onPick={(modelId) => {
            const { chain, replacing } = dialog;
            saveEntries(
              chain,
              replacing === null ? addEntry(chain, modelId) : replaceEntry(chain, replacing.index, modelId),
            );
          }}
        />
      )}
    </Stack>
  );
}
