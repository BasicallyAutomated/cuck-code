/**
 * Editing one machine's policy (A3.15, A3.16): its tags and whether it takes work only while its person is away. The
 * change is previewed first (the server's dry run says what would move and applies nothing); Apply stays off until the
 * preview is of exactly what is in the form.
 */
import { Badge, Button, Dialog, Inline, NumberField, Stack, Switch, TagInput, Text } from '@cuckcode/ui';
import { useState } from 'react';
import type { FleetMachinePolicy, FleetPolicyChangeRequest, FleetPolicyDryRun } from '../../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import { DryRunView } from './DryRunView.tsx';
import { usePolicyChange } from './use-policy.ts';

const TAG = /^[a-z0-9][a-z0-9-]{0,29}$/;

export function PolicyDialog(props: {
  readonly machine: FleetMachinePolicy;
  readonly machines: ReadonlyMap<string, string>;
  readonly knownTags: readonly string[];
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useCopy();
  const { machine } = props;
  const { preview, apply } = usePolicyChange();
  const [tags, setTags] = useState<readonly string[]>(machine.tags);
  const [idleOnly, setIdleOnly] = useState(machine.idleOnly);
  const [minutes, setMinutes] = useState<number | null>(Math.round(machine.minIdleSeconds / 60));
  const [previewed, setPreviewed] = useState<{ readonly key: string; readonly result: FleetPolicyDryRun } | null>(null);

  const request: FleetPolicyChangeRequest = {
    machineId: machine.id,
    tags,
    idleOnly,
    minIdleSeconds: Math.max(30, Math.round((minutes ?? 5) * 60)),
  };
  const key = JSON.stringify(request);
  const current = previewed?.key === key ? previewed.result : null;
  const valid = tags.every((tag) => TAG.test(tag)) && tags.length <= 8;
  const unusedKnown = props.knownTags.filter((tag) => !tags.includes(tag));

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('fleetPolicy.dialog.title', { machine: machine.label })}
      description={t('fleetPolicy.dialog.description')}
      size="lg"
      footer={
        <Inline gap="2" wrap>
          <Button
            variant="secondary"
            disabled={!valid}
            loading={preview.isPending}
            onClick={() => {
              preview.mutate(request, {
                onSuccess: (result) => {
                  setPreviewed({ key, result });
                },
              });
            }}
          >
            {t('fleetPolicy.dialog.preview')}
          </Button>
          <Button
            disabled={current?.problem !== null}
            loading={apply.isPending}
            onClick={() => {
              apply.mutate(request, {
                onSuccess: () => {
                  props.onOpenChange(false);
                },
              });
            }}
          >
            {t('fleetPolicy.dialog.apply')}
          </Button>
        </Inline>
      }
    >
      <Stack gap="4">
        <TagInput
          label={t('fleetPolicy.dialog.newTag')}
          description={t('fleetPolicy.dialog.newTagHint')}
          value={tags}
          onChange={setTags}
          max={8}
          validate={(tag) => (TAG.test(tag) ? null : t('fleetPolicy.dialog.newTagHint'))}
        />
        {unusedKnown.length === 0 ? null : (
          <Inline gap="2" wrap align="center">
            <Text size="sm" tone="subtle">
              {t('fleetPolicy.dialog.knownTags')}
            </Text>
            {unusedKnown.map((tag) => (
              <Button
                key={tag}
                size="sm"
                variant="ghost"
                icon="plus"
                disabled={tags.length >= 8}
                onClick={() => {
                  setTags([...tags, tag]);
                }}
              >
                {tag as CopyText}
              </Button>
            ))}
          </Inline>
        )}
        {tags.includes('kiosk') ? <Badge tone="warning">{t('fleetPolicy.dialog.kioskNote')}</Badge> : null}
        <Switch label={t('fleetPolicy.dialog.idleOnly')} checked={idleOnly} onChange={setIdleOnly} />
        {idleOnly ? (
          <NumberField
            label={t('fleetPolicy.dialog.idleMinutes')}
            value={minutes}
            min={1}
            max={1440}
            step={1}
            onChange={setMinutes}
          />
        ) : null}
        {current === null ? null : <DryRunView dryRun={current} labels={props.machines} />}
      </Stack>
    </Dialog>
  );
}
