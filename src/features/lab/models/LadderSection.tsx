/**
 * Lab › Models › Routing ladder (A2.39): the organisation's one ordered list of model + effort entries, simplest first.
 * A one-column board: drag a card (or Space, the arrow keys, Space) to reorder, Enter or a click to edit it. Every
 * change saves at once, unless the list is out of order (a weaker tier after a stronger one): then the cards say
 * which, and nothing is saved until it is fixed, because the server refuses that list too.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import {
  MODEL_LADDER_LIMITS,
  type CatalogueModel,
  type ModelLadder,
  type ModelLadderEntry,
} from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toApiErrorBody, toAsyncState } from '../../../app/shell/index.ts';
import { t as tPlain, useCopy, type CopyText } from '../../../copy/index.ts';
import {
  Badge,
  Button,
  Callout,
  Heading,
  Inline,
  KanbanBoard,
  Stack,
  StateView,
  Text,
  useConfirm,
  useToast,
} from '@cuckcode/ui';
import { EVALUATIONS_KEY } from '../views/evaluations/evaluationsKey.ts';
import { LadderEntryDialog } from './LadderEntryDialog.tsx';
import { LADDER_MAX_ENTRIES, ladderSaveProblem, moveEntry, orderWarnings, type LadderField } from './ladder-edit.ts';

const LADDER_KEY = ['models', 'ladder'] as const;
const COLUMN = 'ladder';

const LIMIT = MODEL_LADDER_LIMITS;
const REASON: Readonly<Record<LadderField, () => CopyText>> = {
  entries: () => tPlain('aiAccounts.models.ladder.reason.entries', { max: String(LIMIT.entries) }),
  id: () => tPlain('aiAccounts.models.ladder.reason.id', { max: String(LIMIT.idLength) }),
  modelId: () => tPlain('aiAccounts.models.ladder.reason.modelId'),
  effort: () => tPlain('aiAccounts.models.ladder.reason.effort'),
  description: () => tPlain('aiAccounts.models.ladder.reason.description', { max: String(LIMIT.descriptionLength) }),
  examples: () =>
    tPlain('aiAccounts.models.ladder.reason.examples', {
      count: String(LIMIT.examples),
      max: String(LIMIT.exampleLength),
    }),
};

/** Why a save was refused: the entry and the field the server named, else what its error code means. */
function saveFailureReason(error: unknown, sent: readonly ModelLadderEntry[]): CopyText {
  const body = toApiErrorBody(error);
  const problem = body.code === 'validation' ? ladderSaveProblem(body.message) : null;
  if (problem === null) return tPlain(`errors.code.${body.code}`);
  const reason = REASON[problem.field]();
  const entry = problem.index === null ? undefined : sent[problem.index];
  if (problem.index === null || entry === undefined) return reason;
  return tPlain('aiAccounts.models.ladder.reasonAt', { n: String(problem.index + 1), id: entry.id, reason });
}

interface Editing {
  readonly entry: ModelLadderEntry;
  readonly index: number;
}

export function LadderSection({ models }: { readonly models: readonly CatalogueModel[] }) {
  const t = useCopy();
  const { api } = useServices();
  const toast = useToast();
  const confirm = useConfirm();
  const client = useQueryClient();
  const ladder = useQuery({ queryKey: LADDER_KEY, queryFn: ({ signal }) => api.getModelLadder({ signal }) });
  /** An unsaved order (out of order, so the server would refuse it), kept only while the list it edits is current. */
  const [draft, setDraft] = useState<{
    readonly of: ModelLadder | undefined;
    readonly entries: readonly ModelLadderEntry[];
  } | null>(null);
  /** `opened` counts openings: the dialog is remounted for each, so its form starts from the entry it opens. */
  const [dialog, setDialog] = useState<{
    readonly open: boolean;
    readonly editing: Editing | null;
    readonly opened: number;
  }>({ open: false, editing: null, opened: 0 });
  const openDialog = (editing: Editing | null): void => {
    setDialog((current) => ({ open: true, editing, opened: current.opened + 1 }));
  };
  const closeDialog = (): void => {
    setDialog((current) => ({ ...current, open: false, editing: null }));
  };
  const save = useMutation({
    mutationFn: (entries: readonly ModelLadderEntry[]) => api.setModelLadder({ entries }),
    onSuccess: (saved: ModelLadder) => {
      client.setQueryData(LADDER_KEY, saved);
      // The save runs no evaluation; the offer beside the chains re-reads which models moved.
      void client.invalidateQueries({ queryKey: EVALUATIONS_KEY });
      setDraft(null);
      closeDialog();
    },
    onError: (error, sent) => {
      toast.show({
        title: tPlain('aiAccounts.models.ladder.saveFailed'),
        description: saveFailureReason(error, sent),
        tone: 'danger',
      });
    },
  });
  const { refetch, data } = ladder;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);

  const entries = draft !== null && draft.of === data ? draft.entries : (data?.entries ?? []);
  const warnings = orderWarnings(entries, models);
  const full = entries.length >= LADDER_MAX_ENTRIES;
  const change = (next: readonly ModelLadderEntry[]): void => {
    setDraft({ of: data, entries: next });
    save.mutate(next);
  };
  const modelName = (id: string): string => models.find((model) => model.id === id)?.displayName ?? id;
  const text = (value: string) => t('aiAccounts.models.ladder.text', { value });

  return (
    <Stack gap="3">
      <Inline justify="between" align="center" wrap>
        <Heading level={3} size="md">
          {t('aiAccounts.models.ladder.title')}
        </Heading>
        <Inline gap="2" align="center" wrap>
          <Text size="sm" tone="muted">
            {t('aiAccounts.models.ladder.count', { count: String(entries.length), max: String(LADDER_MAX_ENTRIES) })}
          </Text>
          <Text size="sm" tone="muted">
            {data?.custom === true ? t('aiAccounts.models.ladder.custom') : t('aiAccounts.models.ladder.shipped')}
          </Text>
          {data?.custom === true ? (
            <Button
              size="md"
              variant="secondary"
              disabled={save.isPending}
              onClick={() => {
                void confirm({
                  title: t('aiAccounts.models.ladder.restoreConfirm.title'),
                  description: t('aiAccounts.models.ladder.restoreConfirm.description'),
                  confirmLabel: t('aiAccounts.models.ladder.restoreConfirm.confirm'),
                  tone: 'danger',
                }).then((yes) => {
                  if (yes) save.mutate([]);
                });
              }}
            >
              {t('aiAccounts.models.ladder.restore')}
            </Button>
          ) : null}
          <Button
            size="md"
            variant="primary"
            disabled={save.isPending || models.length === 0 || full}
            onClick={() => {
              openDialog(null);
            }}
          >
            {t('aiAccounts.models.ladder.add')}
          </Button>
        </Inline>
      </Inline>
      <Text size="sm" tone="muted">
        {t('aiAccounts.models.ladder.description')}
      </Text>
      {full ? (
        <Text size="sm" tone="muted">
          {t('aiAccounts.models.ladder.limitReached', { max: String(LADDER_MAX_ENTRIES) })}
        </Text>
      ) : null}
      {warnings.size > 0 ? <Callout tone="neutral">{t('aiAccounts.models.ladder.blocked')}</Callout> : null}
      <StateView
        state={toAsyncState({ status: ladder.status, data: ladder.data, error: ladder.error }, retry)}
        label={t('aiAccounts.models.ladder.title')}
        isEmpty={(value: ModelLadder) => value.entries.length === 0 && draft?.of !== value}
        empty={{
          icon: 'routeLab',
          title: t('aiAccounts.models.ladder.empty.title'),
          description: t('aiAccounts.models.ladder.empty.description'),
        }}
        errorTitle={t('aiAccounts.models.errorTitle')}
      >
        {() => (
          <KanbanBoard
            label={t('aiAccounts.models.ladder.boardLabel')}
            columns={[{ id: COLUMN, title: t('aiAccounts.models.ladder.column') }]}
            items={entries.map((entry) => ({ id: entry.id, columnId: COLUMN, label: entry.id }))}
            onMove={(move) => {
              if (!save.isPending) change(moveEntry(entries, move.itemId, move.toIndex));
            }}
            onOpen={(item) => {
              const index = entries.findIndex((entry) => entry.id === item.id);
              const entry = entries[index];
              if (entry !== undefined) openDialog({ entry, index });
            }}
            renderCard={(item) => {
              const index = entries.findIndex((entry) => entry.id === item.id);
              const entry = entries[index];
              if (entry === undefined) return null;
              const warning = warnings.get(index);
              return (
                <Stack gap="1">
                  <Inline gap="2" align="center" wrap>
                    <Badge>{t('aiAccounts.models.ladder.position', { n: String(index + 1) })}</Badge>
                    <Text size="sm" weight="semibold">
                      {t('aiAccounts.models.ladder.effortLine', {
                        model: modelName(entry.modelId),
                        effort: t(`aiAccounts.models.ladder.effort.${entry.effort}`),
                      })}
                    </Text>
                    <Text size="sm" tone="muted">
                      {text(entry.id)}
                    </Text>
                  </Inline>
                  <Text size="sm">{text(entry.description)}</Text>
                  <Text size="sm" tone="muted">
                    {entry.examples.length === 0
                      ? t('aiAccounts.models.ladder.noExamples')
                      : text(entry.examples.join(' · '))}
                  </Text>
                  {warning === undefined ? null : (
                    <Badge tone="warning">
                      {t('aiAccounts.models.ladder.orderWarning', { tier: t(`aiAccounts.models.tier.${warning}`) })}
                    </Badge>
                  )}
                </Stack>
              );
            }}
          />
        )}
      </StateView>
      <LadderEntryDialog
        key={dialog.opened}
        open={dialog.open}
        onOpenChange={(open) => {
          setDialog((current) => ({ ...current, open }));
        }}
        editing={dialog.editing}
        entries={entries}
        models={models}
        pending={save.isPending}
        onSave={(entry, position) => {
          const editingId = dialog.editing?.entry.id ?? null;
          const rest = entries.filter((old) => old.id !== editingId);
          const at = Math.max(0, Math.min(position, rest.length));
          closeDialog();
          change([...rest.slice(0, at), entry, ...rest.slice(at)]);
        }}
        onRemove={(id) => {
          closeDialog();
          change(entries.filter((entry) => entry.id !== id));
        }}
      />
    </Stack>
  );
}
