import { lazy, Suspense, useCallback, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router';
import { Button, Callout, Stack, StateView, Text, type AsyncState } from '@cuckcode/ui';
import { useAccountAccess } from '../../app/shell/account/account-access.ts';
import { adminsOnly } from '../../app/shell/account/admins-only.ts';
import { currentOrganizationOf, useMyOrganizations } from '../../app/shell/account/my-organizations.ts';
import { formatCount, ShellPage, toAsyncState, useShellLayout } from '../../app/shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import styles from './fleet.module.css';
import { Waiting } from './board/index.ts';
import { MachineDetail } from './detail/MachineDetail.tsx';
import { inDeployment } from './list/groups.ts';
import { MachineList } from './list/MachineList.tsx';
import { mergeMachines, type MachineRow } from './list/merge.ts';
import { AddMachine, useMachines } from './machines/index.ts';
import { Operations } from './ops/index.ts';
import { machinePath, machinesPath } from './params.ts';
import { useFleet } from './use-fleet.ts';

/** The policy section is its own chunk: the list does not wait for it. */
const PolicyPanel = lazy(() => import('./policy/index.ts').then((module) => ({ default: module.PolicyPanel })));
/** The Merge checks panel (A3.31) is its own chunk too. */
const MergeChecks = lazy(() => import('./merge-checks/index.ts').then((module) => ({ default: module.MergeChecks })));

interface ListData {
  readonly rows: readonly MachineRow[];
  readonly hidden: number;
  readonly historySince: string;
}

const isEmpty = (data: ListData): boolean => data.rows.length === 0;

/**
 * /fleet (and /fleet/<machineId>): the ONE Machines list (worker tunnel contract § 11.2). Every machine the person may
 * use — GET /v1/machines merged with the fleet board's GET /v1/fleet by id (./list/merge.ts) — this machine first,
 * then the connected ones, each row with its state, how it is connected, the caller's level, its capacity and its
 * leases. The open machine's details sit beside the list on wide screens (the first machine until another is
 * chosen) and replace it, with Back, on a phone. "Add a machine" in the header is the one place to pair a machine
 * with a code or add one over SSH. The placement queue, Needs a look, the policy and Merge checks follow the list.
 *
 * Either read may fail alone: the list shows what the other one has, says what is missing and offers a retry. Both
 * failing is the error state. An id the list does not hold (revoked, or an old link) goes back to /fleet.
 *
 * Accounts phase 5 (2026-12-06): someone who is not one of this app's admins is here only with machines assigned
 * to them (the tab's `shown`, src/app/shell/account/admins-only.ts). Their page is GET /v1/machines alone, their
 * machines only (not the one the app runs on, which is nobody's assignment): the fleet board and everything of it
 * (its capacity, the queue, Needs a look, the policy, Merge checks) is never asked for (the engine refuses it to
 * them), and nothing an admin decides is offered (Add a machine, a machine's access, its opt-in, kill switch and
 * revoke). A quiet line says who adds machines and decides who uses them.
 *
 * Grouped by AutoHUB deployment, then business (./list/groups.ts, the list's headings). An admin acting in a business's
 * organisation (one a hub's directory made: MyOrganization.hub) sees only that deployment's machines in the list, and a
 * quiet line says so and how to see every one (Personal); its details still open any machine by its address.
 */
export function FleetPage({ openId = null }: { readonly openId?: string | null }) {
  const t = useCopy();
  const navigate = useNavigate();
  const { layout } = useShellLayout();
  const compact = layout === 'compact';
  // Where the build has no people, everyone is this app's admin (adminsOnly).
  const admin = adminsOnly(useAccountAccess());
  const machines = useMachines();
  const fleet = useFleet(admin);
  // A business's organisation (accounts phase 5): an admin's list holds that deployment's machines only.
  const acting = currentOrganizationOf(useMyOrganizations().data);
  const business = admin && acting?.hub != null ? { name: acting.name, hub: acting.hub } : null;
  const refetchMachines = machines.refetch;
  const refetchFleet = fleet.refetch;
  const retryMachines = useCallback(() => {
    void refetchMachines();
  }, [refetchMachines]);
  const retryFleet = useCallback(() => {
    void refetchFleet();
  }, [refetchFleet]);
  const retryBoth = useCallback(() => {
    retryMachines();
    retryFleet();
  }, [retryFleet, retryMachines]);

  const machinesFailed = machines.data === undefined && machines.status === 'error';
  const fleetFailed = admin && fleet.data === undefined && fleet.status === 'error';
  const state = useMemo<AsyncState<ListData>>(() => {
    if (machinesFailed && (fleetFailed || !admin)) {
      return toAsyncState<ListData>({ status: 'error', data: undefined, error: machines.error }, retryBoth);
    }
    const machinesDone = machines.data !== undefined || machinesFailed;
    const fleetDone = !admin || fleet.data !== undefined || fleetFailed;
    if (!machinesDone || !fleetDone) return { status: 'loading' };
    if (!admin) {
      // Theirs only: the machine the app runs on is listed to everyone and assigned to nobody.
      const theirs = mergeMachines(machines.data, undefined).filter((row) => row.entry?.isHubHost !== true);
      return { status: 'success', data: { rows: theirs, hidden: 0, historySince: new Date(0).toISOString() } };
    }
    return {
      status: 'success',
      data: {
        rows: mergeMachines(machines.data, fleet.data, { hostName: String(t('fleet.route.badge.host')) }),
        hidden: machines.data?.hidden ?? 0,
        historySince: fleet.data?.historySince ?? new Date(0).toISOString(),
      },
    };
  }, [admin, fleet.data, fleetFailed, machines.data, machines.error, machinesFailed, retryBoth, t]);

  const rows = state.status === 'success' ? state.data.rows : null;
  const unknown = rows !== null && openId !== null && !rows.some((row) => row.id === openId);
  // Only an id neither read holds goes back to the list: while one read has failed, the retry may still bring it, so
  // the address is kept (and the list shows, with its warning).
  const missing = unknown && !machinesFailed && !fleetFailed;
  useEffect(() => {
    if (missing) void navigate(machinesPath(), { replace: true });
  }, [missing, navigate]);

  const open = useCallback(
    (id: string) => {
      void navigate(machinePath(id), { replace: !compact && openId !== null });
    },
    [compact, navigate, openId],
  );
  const detailOnly = compact && openId !== null && !unknown;

  return (
    <ShellPage
      title={t('shell.routes.fleet')}
      {...(admin ? { actions: <AddMachine /> } : {})}
      {...(detailOnly ? { back: { to: machinesPath(), label: t('fleet.list.back') } } : {})}
    >
      <div className={styles['content']}>
        {detailOnly ? null : <Text tone="subtle">{admin ? t('fleet.intro') : t('fleet.holder.intro')}</Text>}
        <StateView
          state={state}
          label={t('fleet.regionLabel')}
          isEmpty={isEmpty}
          empty={
            admin
              ? { icon: 'server', title: t('fleet.empty.title'), description: t('fleet.empty.description') }
              : {
                  icon: 'server',
                  title: t('fleet.holder.empty.title'),
                  description: t('fleet.holder.empty.description'),
                }
          }
          errorTitle={t('fleet.errorTitle')}
        >
          {(data) => {
            const allDevices = machines.data?.devices ?? [];
            const shown =
              business === null
                ? { rows: data.rows, devices: allDevices }
                : inDeployment(business.hub.linkId, data.rows, allDevices);
            const chosen = data.rows.find((row) => row.id === openId) ?? (compact ? undefined : shown.rows[0]);
            const detail =
              chosen === undefined ? null : (
                <div className={styles['detail']}>
                  <MachineDetail
                    key={chosen.id}
                    row={chosen}
                    historySince={data.historySince}
                    devices={machines.data?.devices ?? []}
                    entries={machines.data?.machines ?? []}
                    admin={admin}
                  />
                </div>
              );
            if (detailOnly) return detail;
            return (
              <Stack gap="4">
                <Partial
                  machinesFailed={machinesFailed}
                  fleetFailed={fleetFailed}
                  onRetryMachines={retryMachines}
                  onRetryFleet={retryFleet}
                />
                {business === null ? null : (
                  <Text size="sm" tone="subtle">
                    {t('fleet.groups.view', { organization: business.name, hub: business.hub.hubName })}
                  </Text>
                )}
                <div className={styles['board']}>
                  <div className={styles['list']}>
                    <Stack gap="2">
                      {shown.rows.length === 0 && business !== null ? (
                        <Text size="sm" tone="subtle">
                          {t('fleet.groups.viewEmpty', { hub: business.hub.hubName })}
                        </Text>
                      ) : (
                        <MachineList
                          rows={shown.rows}
                          selectedId={chosen?.id ?? null}
                          onOpen={open}
                          devices={shown.devices}
                        />
                      )}
                      {data.hidden === 0 ? null : (
                        <Text size="sm" tone="subtle">
                          {t('machines.hidden', { count: formatCount(data.hidden) })}
                        </Text>
                      )}
                    </Stack>
                  </div>
                  {detail}
                </div>
                {!admin || fleet.data === undefined ? null : (
                  <>
                    <Waiting data={fleet.data} />
                    <Operations data={fleet.data} />
                  </>
                )}
              </Stack>
            );
          }}
        </StateView>
        {detailOnly || !admin ? null : (
          <>
            <Suspense fallback={null}>
              <PolicyPanel />
            </Suspense>
            <Suspense fallback={null}>
              <MergeChecks />
            </Suspense>
          </>
        )}
      </div>
    </ShellPage>
  );
}

/** One read failed while the other answered: say what is missing, and offer to read it again. */
function Partial({
  machinesFailed,
  fleetFailed,
  onRetryMachines,
  onRetryFleet,
}: {
  readonly machinesFailed: boolean;
  readonly fleetFailed: boolean;
  readonly onRetryMachines: () => void;
  readonly onRetryFleet: () => void;
}) {
  const t = useCopy();
  if (!machinesFailed && !fleetFailed) return null;
  return (
    <Callout tone="warning">
      <Stack gap="2" align="start">
        <Text size="sm">{machinesFailed ? t('fleet.list.partialMachines') : t('fleet.list.partialFleet')}</Text>
        <Button variant="secondary" size="sm" onClick={machinesFailed ? onRetryMachines : onRetryFleet}>
          {t('fleet.list.retry')}
        </Button>
      </Stack>
    </Callout>
  );
}
