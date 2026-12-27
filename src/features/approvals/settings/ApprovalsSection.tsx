/**
 * Settings › Approvals (`approvals.trustPolicies`): the trust policies (the organisation's defaults, read-only unless
 * the user may change them, and the user's own, which take precedence), what the coding permission modes mean as trust
 * levels, and the user's routing (escalation, delegation while away, expiry, one-tap approval of low-risk requests).
 * Each policy saves on its own (Save / Undo changes); the routing saves as it changes.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import {
  PERMISSION_MODE_LEVELS,
  type ApprovalAssignee,
  type ApprovalRouting,
  type TrustPolicy,
  type TrustPolicyList,
} from '../../../api/contract/index.ts';
import { approvalRoutingQuery, approvalsQuery, trustPoliciesQuery } from '../../../app/approvals/queries.ts';
import { useMutationErrorToast } from '../../../app/mutation-toast.ts';
import { useServices } from '../../../app/services.ts';
import { toAsyncState } from '../../../app/shell/index.ts';
import { t } from '../../../copy/index.ts';
import {
  ApprovalRoutingEditor,
  Button,
  DescriptionList,
  Heading,
  Inline,
  Stack,
  StateView,
  Text,
  TrustPolicyEditor,
  useToast,
  type ApprovalRouteTarget,
  type ApprovalRoutingDraft,
  type TrustPolicyDraft,
} from '@cuckcode/ui';

const draftOf = (policy: TrustPolicy): TrustPolicyDraft => ({
  level: policy.level,
  toolOverrides: policy.toolOverrides,
  spendCap: policy.spendCap,
  rateCap: policy.rateCap,
  quietHours: policy.quietHours,
});

const same = (a: TrustPolicyDraft, b: TrustPolicyDraft): boolean => JSON.stringify(a) === JSON.stringify(b);

export function ApprovalsSection() {
  const { api } = useServices();
  const policies = useQuery(trustPoliciesQuery(api));
  const { refetch } = policies;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <Stack gap="6">
      <StateView
        state={toAsyncState({ status: policies.status, data: policies.data, error: policies.error }, retry)}
        label={t('approvals.settings.regionLabel')}
        errorTitle={t('approvals.settings.errorTitle')}
      >
        {(list) => <Policies list={list} />}
      </StateView>
      <Modes />
      <Routing />
    </Stack>
  );
}

function Policies({ list }: { readonly list: TrustPolicyList }) {
  const { api } = useServices();
  // Tools to offer for an override: those the user's requests name (data), plus those already overridden.
  const requests = useQuery(approvalsQuery(api, { state: 'all' })).data?.data;
  const tools = useMemo(() => {
    const names = new Set<string>();
    for (const request of requests ?? []) names.add(request.tool);
    for (const policy of list.policies) for (const override of policy.toolOverrides) names.add(override.tool);
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [list.policies, requests]);
  // The organisation's defaults first, then the user's own.
  const ordered = [...list.policies].sort((a, b) => (a.scope === b.scope ? 0 : a.scope === 'org' ? -1 : 1));
  return (
    <Stack gap="4">
      <Stack gap="1">
        <Heading level={3} size="sm">
          {t('approvals.settings.policies.title')}
        </Heading>
        <Text size="sm" tone="muted">
          {t('approvals.settings.policies.description')}
        </Text>
      </Stack>
      {ordered.map((policy) => (
        <PolicyEditor
          key={policy.id}
          policy={policy}
          tools={tools}
          readOnly={policy.scope === 'org' && !list.canEditOrg}
        />
      ))}
    </Stack>
  );
}

function PolicyEditor({
  policy,
  tools,
  readOnly,
}: {
  readonly policy: TrustPolicy;
  readonly tools: readonly string[];
  readonly readOnly: boolean;
}) {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const toast = useToast();
  const onError = useMutationErrorToast();
  const saved = draftOf(policy);
  const [draft, setDraft] = useState<TrustPolicyDraft>(saved);
  const name = policy.subject.name ?? t('approvals.settings.policies.everyone');
  const label =
    policy.scope === 'org'
      ? t('approvals.settings.policies.org', { name })
      : t('approvals.settings.policies.user', { name });
  const save = useMutation({
    mutationFn: (value: TrustPolicyDraft) => api.updateTrustPolicy(policy.id, value),
    onSuccess: (updated) => {
      queryClient.setQueryData<TrustPolicyList>(trustPoliciesQuery(api).queryKey, (current) =>
        current === undefined
          ? current
          : { ...current, policies: current.policies.map((item) => (item.id === updated.id ? updated : item)) },
      );
      setDraft(draftOf(updated));
      toast.show({ title: t('approvals.settings.policies.saved') });
    },
    onError: onError(t('approvals.settings.policies.failed')),
  });
  const changed = !same(draft, saved);
  return (
    <Stack gap="2">
      <TrustPolicyEditor label={label} value={draft} onChange={setDraft} tools={tools} readOnly={readOnly} />
      {readOnly ? null : (
        <Inline gap="2" wrap>
          <Button
            variant="primary"
            size="sm"
            disabled={!changed}
            loading={save.isPending}
            onClick={() => {
              save.mutate(draft);
            }}
          >
            {t('approvals.settings.policies.save')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={!changed || save.isPending}
            onClick={() => {
              setDraft(saved);
            }}
          >
            {t('approvals.settings.policies.reset')}
          </Button>
        </Inline>
      )}
    </Stack>
  );
}

/** The coding permission modes as trust levels (PERMISSION_MODE_LEVELS). */
function Modes() {
  const items = (Object.keys(PERMISSION_MODE_LEVELS) as (keyof typeof PERMISSION_MODE_LEVELS)[]).map((mode) => ({
    id: mode,
    term: t(`ui.code.chrome.mode.${mode}`),
    details: t(`ui.approval.trust.levels.${PERMISSION_MODE_LEVELS[mode]}.label`),
  }));
  return (
    <Stack gap="2">
      <Stack gap="1">
        <Heading level={3} size="sm">
          {t('approvals.settings.modes.title')}
        </Heading>
        <Text size="sm" tone="muted">
          {t('approvals.settings.modes.description')}
        </Text>
      </Stack>
      <DescriptionList items={items} layout="columns" label={t('approvals.settings.modes.title')} />
    </Stack>
  );
}

const asTarget = (assignee: ApprovalAssignee): ApprovalRouteTarget => ({
  kind: assignee.kind,
  id: assignee.id,
  name: assignee.name,
});

function Routing() {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const onError = useMutationErrorToast();
  const routing = useQuery(approvalRoutingQuery(api));
  const requests = useQuery(approvalsQuery(api, { state: 'all' })).data?.data ?? [];
  const save = useMutation({
    mutationFn: (value: ApprovalRoutingDraft) => api.updateApprovalRouting(value),
    onSuccess: (updated) => {
      queryClient.setQueryData<ApprovalRouting>(approvalRoutingQuery(api).queryKey, updated);
    },
    onError: onError(t('approvals.settings.routing.failed')),
  });
  const { refetch } = routing;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <Stack gap="2">
      <Stack gap="1">
        <Heading level={3} size="sm">
          {t('approvals.settings.routing.title')}
        </Heading>
        <Text size="sm" tone="muted">
          {t('approvals.settings.routing.description')}
        </Text>
      </Stack>
      <StateView
        state={toAsyncState({ status: routing.status, data: routing.data, error: routing.error }, retry)}
        label={t('approvals.settings.routing.title')}
        errorTitle={t('approvals.settings.errorTitle')}
      >
        {(value) => {
          // Whom to route to: the people and roles requests are assigned to, and those the routing names.
          const targets = new Map<string, ApprovalRouteTarget>();
          for (const request of requests)
            if (request.assignee !== null) targets.set(request.assignee.id, asTarget(request.assignee));
          if (value.escalateTo !== null) targets.set(value.escalateTo.id, asTarget(value.escalateTo));
          if (value.delegate !== null) targets.set(value.delegate.to.id, asTarget(value.delegate.to));
          return (
            <ApprovalRoutingEditor
              value={value}
              targets={[...targets.values()]}
              onChange={(next) => {
                queryClient.setQueryData<ApprovalRouting>(approvalRoutingQuery(api).queryKey, { ...value, ...next });
                save.mutate(next);
              }}
            />
          );
        }}
      </StateView>
    </Stack>
  );
}

export const Component = ApprovalsSection;
