/**
 * Lab › Models, beside the chains: "Evaluate these models" (A4b.10). A chain or ladder save never runs the suite by
 * itself (it costs real model calls with the person's keys), so the models that moved since their last evaluation
 * are offered here, with their count and an estimate of the calls (one per task), and run only when a manager presses
 * the button (`runModelEvaluations` `changed`). Nothing to offer, or a reader who may not run it: nothing shown.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ModelEvaluations } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { t as tPlain, useCopy } from '../../../../copy/index.ts';
import { Button, Callout, Inline, Stack, Text, useToast } from '@cuckcode/ui';
import { EVALUATIONS_KEY } from './evaluationsKey.ts';

export function EvaluateChangedOffer({ nameOf }: { readonly nameOf: (modelId: string) => string }) {
  const t = useCopy();
  const { api } = useServices();
  const toast = useToast();
  const client = useQueryClient();
  const evaluations = useQuery({
    queryKey: EVALUATIONS_KEY,
    queryFn: ({ signal }) => api.listModelEvaluations({ signal }),
  });
  const run = useMutation({
    mutationFn: () => api.runModelEvaluations({ changed: true }),
    onSuccess: (next: ModelEvaluations) => {
      client.setQueryData(EVALUATIONS_KEY, next);
      toast.show({ title: tPlain('lab.evaluations.pending.queued'), tone: 'success' });
    },
    onError: (error) => {
      toast.show({
        title: tPlain('lab.evaluations.runFailed'),
        description: tPlain(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  const data = evaluations.data;
  if (data === undefined || !data.canManage || data.pending.length === 0) return null;
  const count = data.pending.length;
  return (
    <Callout tone="warning" title={t('lab.evaluations.pending.title', { count })}>
      <Stack gap="2">
        <Text size="sm">{t('lab.evaluations.pending.models', { models: data.pending.map(nameOf).join(', ') })}</Text>
        <Text size="sm">
          {t('lab.evaluations.pending.estimate', { calls: count * data.callsPerModel, perModel: data.callsPerModel })}
        </Text>
        {data.autoRun ? <Text size="sm">{t('lab.evaluations.pending.autoRun')}</Text> : null}
        <Inline>
          <Button
            size="sm"
            variant="secondary"
            disabled={run.isPending}
            onClick={() => {
              run.mutate();
            }}
          >
            {t('lab.evaluations.pending.run')}
          </Button>
        </Inline>
      </Stack>
    </Callout>
  );
}
