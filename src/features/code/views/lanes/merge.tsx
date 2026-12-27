/**
 * Merge back's pieces of UI (server/features/lanes/merge-back.ts), for the Lanes panel and a lane's chat card: the
 * merge state's badge, the Merge back action (`markCodeLaneReady`), which puts the lane's committed work in the
 * project's merge queue, and Discard (`discardCodeLane`), which ends it unmerged. Their model is ./merge-model.ts.
 */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { LaneSummary } from '../../../../api/contract/index.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Badge, Button, ConfirmDialog, useToast } from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';
import { MERGE_TONE, useLanesKey } from './merge-model.ts';

export function MergeBadge({ lane }: { readonly lane: LaneSummary }) {
  const t = useCopy();
  return <Badge tone={MERGE_TONE[lane.merge.state]}>{t(`code.lanes.merge.states.${lane.merge.state}`)}</Badge>;
}

/** The Merge back action for one lane. */
export function MergeBackButton({ lane }: { readonly lane: LaneSummary }) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const { project } = useWorkspace();
  const client = useQueryClient();
  const key = useLanesKey();
  const merge = useMutation({
    mutationFn: () => api.markCodeLaneReady(project.id, lane.id),
    onSuccess: async () => {
      toast.show({ title: t('code.lanes.merge.queued', { title: lane.title }), tone: 'success' });
      await client.invalidateQueries({ queryKey: key });
    },
    onError: (error) => {
      const body = toApiErrorBody(error);
      toast.show({
        title: t('code.lanes.merge.refused'),
        description: t('code.lanes.merge.refusedReason', { reason: body.message }),
        tone: 'danger',
      });
    },
  });
  return (
    <Button
      size="sm"
      variant="secondary"
      icon="branch"
      loading={merge.isPending}
      onClick={() => {
        merge.mutate();
      }}
    >
      {t('code.lanes.merge.action')}
    </Button>
  );
}

/** "Discard this lane", asked first with what it means (`discardCodeLane`): the lane ends unmerged. */
export function DiscardLaneButton({ lane }: { readonly lane: LaneSummary }) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const { project } = useWorkspace();
  const client = useQueryClient();
  const key = useLanesKey();
  const [open, setOpen] = useState(false);
  const discard = async (): Promise<void> => {
    try {
      await api.discardCodeLane(project.id, lane.id);
      toast.show({ title: t('code.lanes.merge.discard.done'), tone: 'success' });
      await client.invalidateQueries({ queryKey: key });
    } catch (error) {
      toast.show({
        title: t('code.lanes.merge.discard.refused'),
        description: t('code.lanes.merge.refusedReason', { reason: toApiErrorBody(error).message }),
        tone: 'danger',
      });
    }
  };
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        icon="trash"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('code.lanes.merge.discard.action')}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t('code.lanes.merge.discard.title', { title: lane.title })}
        description={t('code.lanes.merge.discard.description', { base: lane.base, branch: lane.branch })}
        confirmLabel={t('code.lanes.merge.discard.confirm')}
        tone="danger"
        onConfirm={discard}
      />
    </>
  );
}
