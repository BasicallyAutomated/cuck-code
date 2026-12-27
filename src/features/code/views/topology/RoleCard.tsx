/**
 * One role of a run on the topology (A4.4): where it runs (the server host's sandbox, or a paired machine at Sandbox
 * or Direct), its state, the address it listens at, why it failed or stopped, which earlier roles it was handed and
 * over what (loopback, the run network, a relay, the LAN; A4.2), which it cannot reach and why, and its output.
 */
import { useId } from 'react';
import type { Run, RunRole, RunRoleState } from '../../../../api/contract/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Badge, Card, Disclosure, Inline, Stack, Text, type Tone } from '@cuckcode/ui';

const STATE_TONE: Readonly<Record<RunRoleState, Tone>> = {
  waiting: 'neutral',
  placing: 'warning',
  starting: 'neutral',
  ready: 'accent',
  exited: 'success',
  failed: 'danger',
  stopped: 'neutral',
};

export function RoleCard({ run, role }: { readonly run: Run; readonly role: RunRole }) {
  const t = useCopy();
  const headingId = useId();
  const incoming = run.edges.filter((edge) => edge.consumer === role.name);
  return (
    <Card as="li" variant="outline" padding="3" aria-labelledby={headingId}>
      <Stack gap="2">
        <Inline gap="2" align="center" wrap>
          <Text weight="semibold" mono id={headingId}>
            {role.name}
          </Text>
          <Badge tone={STATE_TONE[role.state]}>{t(`code.runs.roleState.${role.state}`)}</Badge>
        </Inline>
        <Text size="sm" tone="muted">
          {t(`code.runs.placement.${role.placement}`, { machine: role.machineName })}
        </Text>
        {role.address === null ? null : (
          <Text size="sm" mono>
            {t('code.runs.address', { address: role.address })}
          </Text>
        )}
        {role.exitCode === null ? null : <Text size="sm">{t('code.runs.exitCode', { code: role.exitCode })}</Text>}
        {role.reason === null ? null : (
          <Text size="sm" tone={role.state === 'failed' ? 'danger' : 'muted'}>
            {role.reason}
          </Text>
        )}
        {incoming.length === 0 ? null : (
          <Stack gap="1">
            {incoming.map((edge) => (
              <Stack key={`${edge.provider}:${edge.variable}`} gap="0">
                <Text size="sm" tone={edge.reachable ? 'success' : 'warning'}>
                  {edge.reachable
                    ? edge.via === undefined || edge.via === null
                      ? t('code.runs.reaches', { provider: edge.provider, variable: edge.variable })
                      : t('code.runs.reachesVia', {
                          provider: edge.provider,
                          variable: edge.variable,
                          via: t(`code.runs.via.${edge.via}`),
                        })
                    : t('code.runs.unreachable', { provider: edge.provider, variable: edge.variable })}
                </Text>
                {edge.reachable || edge.why === undefined || edge.why === null ? null : (
                  <Text size="sm" tone="muted">
                    {edge.why}
                  </Text>
                )}
              </Stack>
            ))}
          </Stack>
        )}
        <Disclosure
          showLabel={t('code.runs.output', { name: role.name })}
          hideLabel={t('code.runs.output', { name: role.name })}
        >
          <Text size="sm" mono preserveLines>
            {role.logTail === '' ? t('code.runs.noOutput') : role.logTail}
          </Text>
        </Disclosure>
      </Stack>
    </Card>
  );
}
