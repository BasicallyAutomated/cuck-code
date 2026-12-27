/**
 * How firmly a machine holds a job to its request, per resource (protocol 1.2's report: hard, best effort, not
 * capped; GPU is admission only), its GPUs, and the pressure ladder's step (DESIGN.md § Enforcement, § Pressure).
 */
import { Badge, DescriptionList, formatBytes, Inline, Stack, Text } from '@cuckcode/ui';
import type { FleetMachine } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';

const RESOURCES = ['memory', 'cpu', 'pids', 'gpu'] as const;
const TONE = { hard: 'success', weak: 'warning', none: 'neutral' } as const;

export function Enforcement({ machine }: { readonly machine: FleetMachine }) {
  const t = useCopy();
  const report = machine.enforcement;
  const step = machine.pressureStep;
  return (
    <Stack gap="2">
      {step === 'normal' ? null : (
        <Inline gap="2" wrap>
          <Badge tone={step === 'tight' ? 'warning' : 'danger'}>{t(`fleet.board.step.${step}`)}</Badge>
        </Inline>
      )}
      {report === null ? (
        <Text size="sm" tone="subtle">
          {t('fleet.board.enforcement.unknown')}
        </Text>
      ) : (
        <DescriptionList
          layout="columns"
          label={t('fleet.board.enforcement.label', { machine: machine.label })}
          items={RESOURCES.map((resource) => {
            const level = report[resource];
            const words =
              resource === 'gpu' && level === 'weak'
                ? t('fleet.board.enforcement.gpuWeak')
                : t(`fleet.board.enforcement.${level}`);
            return {
              id: resource,
              term: t(`fleet.board.enforcement.${resource}`),
              details: <Badge tone={TONE[level]}>{words}</Badge>,
            };
          })}
        />
      )}
      {machine.gpus.length === 0 ? null : (
        <DescriptionList
          layout="properties"
          label={t('fleet.board.gpus.title')}
          items={machine.gpus.map((gpu) => ({
            id: String(gpu.index),
            term: t('fleet.board.gpus.title'),
            details: t('fleet.board.gpus.item', {
              name: gpu.name,
              used: formatBytes(gpu.usedBytes),
              total: formatBytes(gpu.totalBytes),
            }),
          }))}
        />
      )}
    </Stack>
  );
}
