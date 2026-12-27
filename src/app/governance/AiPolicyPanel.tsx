/**
 * Admin › Governance › AI policy (A4b.1, A4b.4): the organisation's AI policy (./PolicyForm.tsx) and its blocks
 * (./OrgBlocksForm.tsx), each read on its own with its four states through StateView, so one failing never hides
 * the other. The section is shown only with `org.manage`; the server checks every save again.
 */
import { useCallback } from 'react';
import type { AiPolicyView, GovernanceBlockList } from '../../api/contract/index.ts';
import { toAsyncState } from '../shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import { Skeleton, Stack, StateView, Text } from '@cuckcode/ui';
import { OrgBlocksForm } from './OrgBlocksForm.tsx';
import { PolicyForm } from './PolicyForm.tsx';
import { useAiPolicy, useOrgBlocks } from './use-governance.ts';

/** A key over what was saved: a save elsewhere (another tab, another manager) resets the form's draft. */
const policyKey = (view: AiPolicyView) => `${view.updatedAt ?? 'open'}:${JSON.stringify(view.policy)}`;
const blocksKey = (list: GovernanceBlockList) => list.blocks.map((block) => block.id).join();

function PolicySection() {
  const t = useCopy();
  const query = useAiPolicy();
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <StateView<AiPolicyView>
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
      label={t('governance.ai.policy.regionLabel')}
      errorTitle={t('governance.ai.policy.errorTitle')}
      loading={<Skeleton lines={6} />}
      // Empty: no policy saved and nothing to change it with. A manager gets the form (the open policy) instead.
      isEmpty={(view) => !view.stored && !view.canChange}
      empty={{
        illustration: 'empty',
        title: t('governance.ai.policy.empty.title'),
        description: t('governance.ai.policy.empty.description'),
      }}
    >
      {(view) => <PolicyForm key={policyKey(view)} view={view} />}
    </StateView>
  );
}

function BlocksSection() {
  const t = useCopy();
  const query = useOrgBlocks();
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <StateView<GovernanceBlockList>
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
      label={t('governance.ai.blocks.regionLabel')}
      errorTitle={t('governance.ai.blocks.errorTitle')}
      loading={<Skeleton lines={4} />}
      isEmpty={(list) => list.blocks.length === 0 && !list.canChange}
      empty={{
        illustration: 'empty',
        title: t('governance.ai.blocks.title'),
        description: t('governance.ai.blocks.none'),
      }}
    >
      {(list) => <OrgBlocksForm key={blocksKey(list)} list={list} />}
    </StateView>
  );
}

export function AiPolicyPanel() {
  const t = useCopy();
  return (
    <Stack gap="6">
      <Text>{t('governance.ai.intro')}</Text>
      <PolicySection />
      <BlocksSection />
    </Stack>
  );
}
