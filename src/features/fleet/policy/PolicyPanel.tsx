/**
 * The fleet page's policy section (A3.15-A3.17): tags, change rules, idle-only machines and what each machine reported,
 * in the four states of GET /v1/fleet/policy. A lazy chunk: the board does not wait for it.
 */
import { Button, Card, Grid, Heading, Inline, Stack, StateView, Text } from '@cuckcode/ui';
import { useCallback, useState } from 'react';
import type { FleetPolicyData } from '../../../api/contract/index.ts';
import { toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { PolicyMachine } from './PolicyMachine.tsx';
import { RulesDialog } from './RulesDialog.tsx';
import { usePolicy } from './use-policy.ts';
import { ruleText } from './words.ts';

const isEmpty = (data: FleetPolicyData): boolean => data.machines.length === 0;

function Rules({ data, labels }: { readonly data: FleetPolicyData; readonly labels: ReadonlyMap<string, string> }) {
  const t = useCopy();
  const [editing, setEditing] = useState(false);
  return (
    <Card>
      <Stack gap="2">
        <Heading level={3} size="md">
          {t('fleetPolicy.rules.title')}
        </Heading>
        {data.rules.length === 0 ? (
          <Text size="sm" tone="subtle">
            {t('fleetPolicy.rules.none')}
          </Text>
        ) : (
          <Stack as="ul" gap="1">
            {data.rules.map((rule) => (
              <li key={rule.id}>
                <Text size="sm">{ruleText(t, rule)}</Text>
              </li>
            ))}
          </Stack>
        )}
        <Inline>
          <Button
            size="sm"
            variant="secondary"
            icon="edit"
            onClick={() => {
              setEditing(true);
            }}
          >
            {t('fleetPolicy.rules.edit')}
          </Button>
        </Inline>
        {editing ? <RulesDialog rules={data.rules} machines={labels} open={editing} onOpenChange={setEditing} /> : null}
      </Stack>
    </Card>
  );
}

export function PolicyPanel() {
  const t = useCopy();
  const query = usePolicy();
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, retry);
  return (
    <Stack as="section" gap="4" aria-labelledby="fleet-policy-title">
      <Stack gap="2">
        <Heading level={2} size="lg" id="fleet-policy-title">
          {t('fleetPolicy.title')}
        </Heading>
        <Text tone="subtle">{t('fleetPolicy.intro')}</Text>
      </Stack>
      <StateView
        state={state}
        label={t('fleetPolicy.regionLabel')}
        isEmpty={isEmpty}
        empty={{ icon: 'server', title: t('fleetPolicy.empty.title'), description: t('fleetPolicy.empty.description') }}
        errorTitle={t('fleetPolicy.errorTitle')}
      >
        {(data) => {
          const labels = new Map(data.machines.map((machine) => [machine.id, machine.label]));
          return (
            <Stack gap="4">
              <Grid as="ul" minColumn="lg" gap="4">
                {data.machines.map((machine) => (
                  <PolicyMachine key={machine.id} machine={machine} machines={labels} knownTags={data.knownTags} />
                ))}
              </Grid>
              <Rules data={data} labels={labels} />
            </Stack>
          );
        }}
      </StateView>
    </Stack>
  );
}
