/**
 * /approvals: the approvals center. Every request an agent, a model, an automation, the mail send gate, a coding
 * session or a plugin files lands here (the same records the chat shows as cards: deciding in one updates the other).
 *
 *  - Waiting or History (`?view=history`), how many wait, how many are assigned to the user, how many are high risk.
 *  - Filters, in ONE row with Waiting / History (A2.40, UI-SPEC § 9.4): a Filter button (with the active count) opens
 *    a popover (a sheet on phones) with assignee (the server's), source, agent or model, tool, risk, age (narrowing
 *    the loaded page) and Group by run (each run's requests under its title); active filters show as removable chips
 *    under the row.
 *  - The list (oldest first) and the open request beside it (`/approvals/<id>`; alone on a phone, with Previous / Next
 *    for a quick review). Deciding moves on to the next request.
 *  - Keys (listed in the keyboard help): J / K next and previous, A approve, R reject, E edit, C comment, X select.
 *  - Bulk (`approvals.bulkApprove`): select requests, approve the low-risk ones at once, or reject them.
 *
 * Live: realtime `resource.changed` (`approvals`, `approval:<id>`) refetches what is on screen.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { ApprovalRequest, CursorPage } from '../../api/contract/index.ts';
import { approvalCountsQuery, approvalRoutingQuery } from '../../app/approvals/queries.ts';
import { APP_APPROVAL_REGISTRY } from '../../app/approvals/registry.ts';
import { useApprovalsLive, useDecideApproval } from '../../app/approvals/use-decide.ts';
import { errorSentence } from '../../app/mutation-toast.ts';
import { useServices } from '../../app/services.ts';
import {
  pluralForm,
  ShellPage,
  toAsyncState,
  useShellLayout,
  useShortcutSet,
  type ShortcutSetEntry,
} from '../../app/shell/index.ts';
import { t } from '../../copy/index.ts';
import {
  ApprovalBatchBar,
  ApprovalProvider,
  ApprovalQueueRow,
  Button,
  Chip,
  Heading,
  Inline,
  MetaLine,
  Popout,
  RowList,
  SegmentedControl,
  Select,
  Stack,
  StateView,
  Switch,
  riskLevelFor,
  Text,
  useApprovalRegistry,
  useToast,
  type MetaItem,
} from '@cuckcode/ui';
import { ApprovalDetail, type DetailCommands } from './ApprovalDetail.tsx';
import {
  AGE_FILTERS,
  applyFilters,
  bulkApprovable,
  filterChoices,
  groupByRun,
  isFiltered,
  NO_FILTERS,
  walkOrder,
  type AgeFilter,
  type CenterFilters,
} from './filters.ts';
import { approvalPath, approvalsPath, VIEW_PARAM, type CenterView } from './params.ts';
import { centerQuery, type AssigneeFilter } from './queries.ts';
import styles from './approvals.module.css';

const isEmpty = (data: CursorPage<ApprovalRequest>): boolean => data.data.length === 0;

/** Registry id prefix of the center's keys (unique among the app's shortcut sets): `approvals-next`… */
const SHORTCUT_PREFIX = 'approvals-';

type ShortcutId = 'next' | 'previous' | 'approve' | 'reject' | 'edit' | 'comment' | 'select';
const SHORTCUT_KEYS: Readonly<Record<ShortcutId, string>> = {
  next: 'j',
  previous: 'k',
  approve: 'a',
  reject: 'r',
  edit: 'e',
  comment: 'c',
  select: 'x',
};

export interface ApprovalsPageProps {
  /** The open request (`/approvals/<id>`), or null. */
  readonly openId?: string | null;
}

export function ApprovalsPage({ openId = null }: ApprovalsPageProps) {
  const { api } = useServices();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const view: CenterView = params.get(VIEW_PARAM) === 'history' ? 'history' : 'pending';
  const [assignee, setAssignee] = useState<AssigneeFilter>('anyone');
  const [filters, setFilters] = useState<CenterFilters>(NO_FILTERS);
  const [grouped, setGrouped] = useState(false);
  useApprovalsLive();
  const query = useQuery(centerQuery(api, view, assignee));
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, retry);
  const loaded = query.data?.data;
  const choices = useMemo(() => filterChoices(loaded ?? []), [loaded]);

  return (
    <ShellPage
      title={t('shell.routes.approvals')}
      {...(openId === null ? {} : { back: { to: approvalsPath(view), label: t('approvals.detail.back') } })}
    >
      <ApprovalProvider registry={APP_APPROVAL_REGISTRY}>
        <div className={styles['content']}>
          <Summary />
          <Inline gap="3" wrap align="center">
            <SegmentedControl
              label={t('approvals.view.label')}
              value={view}
              options={[
                { value: 'pending', label: t('approvals.view.pending') },
                { value: 'history', label: t('approvals.view.history') },
              ]}
              onChange={(next) => {
                void navigate(approvalsPath(next));
              }}
            />
            <Filters
              choices={choices}
              filters={filters}
              onChange={setFilters}
              assignee={assignee}
              onAssigneeChange={setAssignee}
              grouped={grouped}
              onGroupedChange={setGrouped}
            />
          </Inline>
          <ActiveFilters
            filters={filters}
            onChange={setFilters}
            assignee={assignee}
            onAssigneeChange={setAssignee}
            choices={choices}
          />
          <StateView
            state={state}
            label={t('approvals.regionLabel')}
            isEmpty={isEmpty}
            empty={
              view === 'history'
                ? {
                    icon: 'routeApprovals',
                    title: t('approvals.emptyHistory.title'),
                    description: t('approvals.emptyHistory.description'),
                  }
                : {
                    icon: 'routeApprovals',
                    title: t('approvals.empty.title'),
                    description: t('approvals.empty.description'),
                  }
            }
            errorTitle={t('approvals.errorTitle')}
          >
            {(data) => (
              <Center
                requests={data.data}
                view={view}
                openId={openId}
                filters={filters}
                onFiltersChange={setFilters}
                grouped={grouped}
              />
            )}
          </StateView>
        </div>
      </ApprovalProvider>
    </ShellPage>
  );
}

/** How many wait, how many are the user's, how many are high risk. */
function Summary() {
  const { api } = useServices();
  const counts = useQuery(approvalCountsQuery(api)).data;
  if (counts === undefined) return null;
  const items: MetaItem[] = [
    { id: 'pending', label: t(`approvals.summary.pending.${pluralForm(counts.pending)}`, { count: counts.pending }) },
    {
      id: 'mine',
      label: t(`approvals.summary.mine.${pluralForm(counts.assignedToMe)}`, { count: counts.assignedToMe }),
    },
    { id: 'high', label: t(`approvals.summary.high.${pluralForm(counts.highRisk)}`, { count: counts.highRisk }) },
  ];
  return <MetaLine items={items} />;
}

function Center({
  requests,
  view,
  openId,
  filters,
  onFiltersChange,
  grouped,
}: {
  readonly requests: readonly ApprovalRequest[];
  readonly view: CenterView;
  readonly openId: string | null;
  readonly filters: CenterFilters;
  readonly onFiltersChange: (filters: CenterFilters) => void;
  readonly grouped: boolean;
}) {
  const { api } = useServices();
  const navigate = useNavigate();
  const toast = useToast();
  const { layout } = useShellLayout();
  const compact = layout === 'compact';
  const { decide, decideMany, dialog } = useDecideApproval();
  const routing = useQuery({ ...approvalRoutingQuery(api), enabled: CAPABILITIES.approvals.oneTap }).data;
  const oneTap = CAPABILITIES.approvals.oneTap && routing?.lowRiskOneTap === true;

  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const commands = useRef<DetailCommands | null>(null);

  // Ages count from when the center opened (a stable "now" for the age filter).
  const [now] = useState(() => Date.now());
  const shown = useMemo(() => applyFilters(requests, filters, now), [requests, filters, now]);
  const order = useMemo(() => walkOrder(shown, grouped), [shown, grouped]);
  const openIndex = order.findIndex((request) => request.id === openId);
  const open = openIndex === -1 ? (requests.find((request) => request.id === openId) ?? null) : order[openIndex];
  const pending = view === 'pending';
  const selectable = pending && CAPABILITIES.approvals.bulkApprove;
  const chosen = order.filter((request) => selected.has(request.id));
  const approvable = bulkApprovable(chosen);

  const openAt = useCallback(
    (index: number) => {
      const target = order[Math.max(0, Math.min(order.length - 1, index))];
      if (target !== undefined) void navigate(approvalPath(target.id, view), { replace: openId !== null });
    },
    [navigate, openId, order, view],
  );

  /** After a decision: the next request in the list (the previous one at its end), or the list. */
  const moveOn = useCallback(
    (decidedId: string) => {
      if (!pending) return;
      const at = order.findIndex((request) => request.id === decidedId);
      const next = order[at + 1] ?? order[at - 1];
      void navigate(next === undefined ? approvalsPath(view) : approvalPath(next.id, view), { replace: true });
    },
    [navigate, order, pending, view],
  );

  const onDecision = useCallback(
    async (draft: Parameters<typeof decide>[0]) => {
      const decided = await decide(draft);
      if (decided !== null && decided.status !== 'pending') moveOn(decided.id);
    },
    [decide, moveOn],
  );

  const toggle = (id: string, on: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const bulk = async (effect: 'approve' | 'reject') => {
    const items = effect === 'approve' ? approvable : chosen;
    if (items.length === 0) return;
    setBusy(true);
    try {
      const result = await decideMany(items, effect);
      if (result === null) return;
      const done = result.results.filter((item) => item.error === null).length;
      const refused = result.results.length - done;
      toast.show({
        title:
          effect === 'approve'
            ? t(`approvals.bulk.approved.${pluralForm(done)}`, { count: done })
            : t(`approvals.bulk.rejected.${pluralForm(done)}`, { count: done }),
        ...(refused > 0
          ? { description: t(`approvals.bulk.refused.${pluralForm(refused)}`, { count: refused }), tone: 'warning' }
          : {}),
      });
      setSelected(new Set());
    } catch (error) {
      toast.show({ title: t('approvals.bulk.failed'), description: errorSentence(error), tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const shortcuts: ShortcutSetEntry<ShortcutId>[] = (Object.keys(SHORTCUT_KEYS) as ShortcutId[]).map((id) => ({
    id,
    keys: [SHORTCUT_KEYS[id]],
    label: t(`approvals.shortcuts.${id}`),
  }));
  useShortcutSet(
    shortcuts,
    {
      next: () => {
        openAt(openIndex + 1);
      },
      previous: () => {
        openAt(openIndex === -1 ? 0 : openIndex - 1);
      },
      ...(pending
        ? {
            approve: () => commands.current?.approve(),
            reject: () => commands.current?.reject(),
            edit: () => commands.current?.edit(),
            comment: () => commands.current?.comment(),
          }
        : {}),
      ...(selectable && open !== null && open !== undefined
        ? {
            select: () => {
              toggle(open.id, !selected.has(open.id));
            },
          }
        : {}),
    },
    { enabled: true, idPrefix: SHORTCUT_PREFIX },
  );

  const row = (request: ApprovalRequest) => (
    <ApprovalQueueRow
      key={request.id}
      request={request}
      active={request.id === openId}
      selected={selected.has(request.id)}
      {...(selectable
        ? {
            onSelectedChange: (on: boolean) => {
              toggle(request.id, on);
            },
          }
        : {})}
      onOpen={() => {
        void navigate(approvalPath(request.id, view));
      }}
    />
  );

  const list = (
    <Stack gap="3">
      {selectable ? (
        <ApprovalBatchBar
          selected={chosen.length}
          approvable={approvable.length}
          busy={busy}
          onApprove={() => {
            void bulk('approve');
          }}
          onReject={() => {
            void bulk('reject');
          }}
          onClear={() => {
            setSelected(new Set());
          }}
        />
      ) : null}
      {shown.length === 0 ? (
        <Stack gap="2" align="start">
          <Text tone="muted">{t('approvals.noMatch.title')}</Text>
          <Button
            variant="secondary"
            onClick={() => {
              onFiltersChange(NO_FILTERS);
            }}
          >
            {t('approvals.noMatch.clear')}
          </Button>
        </Stack>
      ) : grouped ? (
        groupByRun(shown).map((group) => (
          <section key={group.id ?? 'none'} className={styles['group']} aria-label={groupName(group.title)}>
            <Heading level={2} size="sm">
              {groupName(group.title)}
            </Heading>
            <RowList label={groupName(group.title)}>{group.requests.map(row)}</RowList>
          </section>
        ))
      ) : (
        <RowList label={t('approvals.list.label')}>{shown.map(row)}</RowList>
      )}
    </Stack>
  );

  const detail =
    open === null || open === undefined ? (
      // A pane with nothing in it yet: one quiet line, no illustration (UI-SPEC § 10).
      <Text size="sm" tone="subtle">
        {t('approvals.detail.choose')}
      </Text>
    ) : (
      <Stack gap="3">
        {compact && openIndex !== -1 ? (
          <Inline gap="2" align="center" justify="between">
            <Text size="sm" tone="muted">
              {t('approvals.detail.position', { index: String(openIndex + 1), total: String(order.length) })}
            </Text>
            <Inline gap="2">
              <Button
                variant="secondary"
                size="sm"
                icon="chevronLeft"
                disabled={openIndex === 0}
                onClick={() => {
                  openAt(openIndex - 1);
                }}
              >
                {t('approvals.detail.previous')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon="chevronRight"
                disabled={openIndex === order.length - 1}
                onClick={() => {
                  openAt(openIndex + 1);
                }}
              >
                {t('approvals.detail.next')}
              </Button>
            </Inline>
          </Inline>
        ) : null}
        <ApprovalDetail
          key={open.id}
          request={open}
          oneTap={oneTap}
          compact={compact}
          commandsRef={commands}
          {...(open.status === 'pending' ? { onDecision } : {})}
        />
      </Stack>
    );

  return (
    <>
      {compact ? (
        openId === null ? (
          list
        ) : (
          <section aria-label={t('approvals.detail.label')}>{detail}</section>
        )
      ) : (
        <div className={styles['layout']}>
          <div className={styles['list']}>{list}</div>
          <section className={styles['detail']} aria-label={t('approvals.detail.label')}>
            {detail}
          </section>
        </div>
      )}
      {dialog}
    </>
  );
}

const groupName = (title: string | null) =>
  title === null ? t('approvals.list.noRun') : t('approvals.list.run', { title });

function Filters({
  choices,
  filters,
  onChange,
  assignee,
  onAssigneeChange,
  grouped,
  onGroupedChange,
}: {
  readonly choices: ReturnType<typeof filterChoices>;
  readonly filters: CenterFilters;
  readonly onChange: (filters: CenterFilters) => void;
  readonly assignee: AssigneeFilter;
  readonly onAssigneeChange: (assignee: AssigneeFilter) => void;
  readonly grouped: boolean;
  readonly onGroupedChange: (grouped: boolean) => void;
}) {
  const registry = useApprovalRegistry();
  const any = { value: '', label: t('approvals.filters.any') };
  const data = (value: string) => ({ value, label: t('approvals.filters.value', { value }) });
  const active = activeCount(filters, assignee) + (grouped ? 1 : 0);
  return (
    <Popout
      preset="popover"
      config={{ phone: 'sheet', placement: { side: 'bottom', align: 'start' } }}
      trigger={
        <Button variant="secondary" icon="filter">
          {active === 0 ? t('approvals.filters.button') : t('approvals.filters.buttonCount', { count: active })}
        </Button>
      }
      label={t('approvals.filters.label')}
      title={t('approvals.filters.label')}
    >
      <div role="group" aria-label={t('approvals.filters.label')} className={styles['filters']}>
        <Select
          label={t('approvals.filters.assignee')}
          value={assignee}
          options={[
            { value: 'anyone', label: t('approvals.filters.assignees.anyone') },
            { value: 'me', label: t('approvals.filters.assignees.me') },
          ]}
          onChange={onAssigneeChange}
        />
        <Select
          label={t('approvals.filters.source')}
          value={filters.source}
          options={[any, ...choices.sources.map(data)]}
          onChange={(source) => {
            onChange({ ...filters, source });
          }}
        />
        <Select
          label={t('approvals.filters.requester')}
          value={filters.requester}
          options={[
            any,
            ...choices.requesters.map((requester) => ({
              value: requester.id,
              label: t('approvals.filters.value', { value: requester.name }),
            })),
          ]}
          onChange={(requester) => {
            onChange({ ...filters, requester });
          }}
        />
        <Select
          label={t('approvals.filters.tool')}
          value={filters.tool}
          options={[any, ...choices.tools.map(data)]}
          onChange={(tool) => {
            onChange({ ...filters, tool });
          }}
        />
        <Select
          label={t('approvals.filters.risk')}
          value={filters.risk}
          options={[
            any,
            ...choices.risks.map((risk) => ({ value: risk, label: riskLevelFor(registry, risk).label() })),
          ]}
          onChange={(risk) => {
            onChange({ ...filters, risk });
          }}
        />
        <Select<AgeFilter>
          label={t('approvals.filters.age')}
          value={filters.age}
          options={AGE_FILTERS.map((age) => ({ value: age, label: t(`approvals.filters.ages.${age}`) }))}
          onChange={(age) => {
            onChange({ ...filters, age });
          }}
        />
        <Switch label={t('approvals.filters.group')} checked={grouped} onChange={onGroupedChange} />
        {isFiltered(filters) || assignee !== 'anyone' ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              onChange(NO_FILTERS);
              onAssigneeChange('anyone');
            }}
          >
            {t('approvals.filters.clear')}
          </Button>
        ) : null}
      </div>
    </Popout>
  );
}

/** How many filters narrow the list (the Filter button's count). */
function activeCount(filters: CenterFilters, assignee: AssigneeFilter): number {
  return (
    (assignee === 'anyone' ? 0 : 1) +
    (filters.source === '' ? 0 : 1) +
    (filters.requester === '' ? 0 : 1) +
    (filters.tool === '' ? 0 : 1) +
    (filters.risk === '' ? 0 : 1) +
    (filters.age === 'any' ? 0 : 1)
  );
}

/** The active filters as removable chips under the row (nothing when none is set). */
function ActiveFilters({
  filters,
  onChange,
  assignee,
  onAssigneeChange,
  choices,
}: {
  readonly filters: CenterFilters;
  readonly onChange: (filters: CenterFilters) => void;
  readonly assignee: AssigneeFilter;
  readonly onAssigneeChange: (assignee: AssigneeFilter) => void;
  readonly choices: ReturnType<typeof filterChoices>;
}) {
  const registry = useApprovalRegistry();
  const chips: { readonly id: string; readonly label: string; readonly remove: () => void }[] = [];
  if (assignee !== 'anyone') {
    chips.push({
      id: 'assignee',
      label: t('approvals.filters.assignees.me'),
      remove: () => {
        onAssigneeChange('anyone');
      },
    });
  }
  const chip = (id: keyof CenterFilters, value: string, label: string): void => {
    if (value === '') return;
    chips.push({
      id,
      label,
      remove: () => {
        onChange({ ...filters, [id]: id === 'age' ? 'any' : '' });
      },
    });
  };
  chip('source', filters.source, filters.source);
  chip(
    'requester',
    filters.requester,
    choices.requesters.find((requester) => requester.id === filters.requester)?.name ?? filters.requester,
  );
  chip('tool', filters.tool, filters.tool);
  chip('risk', filters.risk, filters.risk === '' ? '' : riskLevelFor(registry, filters.risk).label());
  if (filters.age !== 'any') chip('age', filters.age, t(`approvals.filters.ages.${filters.age}`));
  if (chips.length === 0) return null;
  return (
    <Inline gap="2" wrap>
      {chips.map((entry) => (
        <Chip key={entry.id} label={entry.label} onRemove={entry.remove} />
      ))}
    </Inline>
  );
}
