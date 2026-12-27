/**
 * The blocks that apply to a project (A4b.4): its own, which its managers change here (a draft list saved whole), and
 * its organisation's, read-only. A block names a kind and, for some kinds, which one (a vendor, a domain, a host);
 * the value is checked with the contract's grammar before Save is offered, and again by the server.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  AI_VENDOR_IDS,
  GOVERNANCE_BLOCK_KINDS,
  isGovernanceBlockValue,
  MAX_GOVERNANCE_BLOCKS,
  type CodeProjectDataTrail,
  type GovernanceBlockInput,
  type GovernanceBlockKind,
} from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Button, Chip, Inline, Select, SettingsSection, Stack, Text, TextField, useToast } from '@cuckcode/ui';
import { dataTrailKey } from './keys.ts';

/** Kinds whose value is typed (the others name no value: one block covers them all). */
const TYPED = new Set<GovernanceBlockKind>(['domain', 'git-remote', 'package-registry']);
const keyOf = (block: GovernanceBlockInput) => `${block.kind}:${block.value}`;

export function BlockSettings({
  projectId,
  trail,
}: {
  readonly projectId: string;
  readonly trail: CodeProjectDataTrail;
}) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const saved: readonly GovernanceBlockInput[] = trail.projectBlocks.map(({ kind, value }) => ({ kind, value }));
  const [draft, setDraft] = useState<readonly GovernanceBlockInput[]>(saved);
  const [kind, setKind] = useState<GovernanceBlockKind>('ai-vendor');
  const [vendor, setVendor] = useState<(typeof AI_VENDOR_IDS)[number]>('anthropic');
  const [typed, setTyped] = useState('');
  const changed = draft.map(keyOf).join() !== saved.map(keyOf).join();
  const value = kind === 'ai-vendor' ? vendor : TYPED.has(kind) ? typed.trim().toLowerCase() : '';
  const valid = isGovernanceBlockValue(kind, value);
  const duplicate = draft.some((block) => keyOf(block) === keyOf({ kind, value }));
  const save = useMutation({
    mutationFn: () => api.updateCodeProjectBlocks(projectId, { blocks: draft }),
    onSuccess: async (next) => {
      client.setQueryData(dataTrailKey(projectId), next);
      await client.invalidateQueries({ queryKey: dataTrailKey(projectId) });
      toast.show({ title: t('code.dataTrail.saved'), tone: 'success' });
    },
    onError: (error) => {
      toast.show({
        title: t('code.dataTrail.saveFailed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  const nameOf = (block: GovernanceBlockInput): string => {
    const words = t(`code.dataTrail.kinds.${block.kind}`);
    const vendorName = AI_VENDOR_IDS.find((id) => id === block.value);
    if (block.kind === 'ai-vendor' && vendorName !== undefined)
      return t('code.dataTrail.blockLabel', { kind: words, value: t(`code.dataTrail.vendors.${vendorName}`) });
    if (block.value !== '') return t('code.dataTrail.blockLabel', { kind: words, value: block.value });
    if (block.kind === 'git-remote')
      return t('code.dataTrail.blockLabel', { kind: words, value: t('code.dataTrail.everyRemote') });
    if (block.kind === 'package-registry')
      return t('code.dataTrail.blockLabel', { kind: words, value: t('code.dataTrail.everyRegistry') });
    return words;
  };
  const disabled = !trail.canChange || save.isPending;
  return (
    <SettingsSection
      id="code-data-trail-blocks"
      title={t('code.dataTrail.blocksTitle')}
      description={t('code.dataTrail.blocksDescription')}
    >
      <Stack gap="3">
        {trail.canChange ? null : <Text tone="muted">{t('code.dataTrail.readOnly')}</Text>}
        {draft.length === 0 ? (
          <Text tone="muted">{t('code.dataTrail.noBlocks')}</Text>
        ) : (
          <Inline gap="2" wrap>
            {draft.map((block) => (
              <Chip
                key={keyOf(block)}
                label={nameOf(block)}
                disabled={disabled}
                removeLabel={t('code.dataTrail.removeBlock', { name: nameOf(block) })}
                {...(trail.canChange
                  ? {
                      onRemove: () => {
                        setDraft(draft.filter((other) => keyOf(other) !== keyOf(block)));
                      },
                    }
                  : {})}
              />
            ))}
          </Inline>
        )}
        {trail.canChange ? (
          <Stack gap="2">
            <Select
              id="code-data-trail-kind"
              label={t('code.dataTrail.kind')}
              disabled={disabled}
              value={kind}
              options={GOVERNANCE_BLOCK_KINDS.map((option) => ({
                value: option,
                label: t(`code.dataTrail.kinds.${option}`),
              }))}
              onChange={setKind}
            />
            {kind === 'ai-vendor' ? (
              <Select
                id="code-data-trail-vendor"
                label={t('code.dataTrail.value')}
                description={t('code.dataTrail.valueDescription.ai-vendor')}
                disabled={disabled}
                value={vendor}
                options={AI_VENDOR_IDS.map((option) => ({
                  value: option,
                  label: t(`code.dataTrail.vendors.${option}`),
                }))}
                onChange={setVendor}
              />
            ) : TYPED.has(kind) ? (
              <TextField
                id="code-data-trail-value"
                label={t('code.dataTrail.value')}
                description={t(
                  `code.dataTrail.valueDescription.${kind as 'domain' | 'git-remote' | 'package-registry'}`,
                )}
                disabled={disabled}
                value={typed}
                autoComplete="off"
                {...(typed !== '' && !valid ? { error: t('code.dataTrail.invalidValue') } : {})}
                onChange={setTyped}
              />
            ) : null}
            <div>
              <Button
                variant="secondary"
                icon="plus"
                disabled={disabled || !valid || duplicate || draft.length >= MAX_GOVERNANCE_BLOCKS}
                onClick={() => {
                  setDraft([...draft, { kind, value }]);
                  setTyped('');
                }}
              >
                {t('code.dataTrail.add')}
              </Button>
            </div>
            <Inline gap="2" wrap>
              <Button
                variant="primary"
                disabled={!changed}
                loading={save.isPending}
                onClick={() => {
                  save.mutate();
                }}
              >
                {t('code.dataTrail.save')}
              </Button>
              {changed ? (
                <Button
                  variant="ghost"
                  disabled={save.isPending}
                  onClick={() => {
                    setDraft(saved);
                  }}
                >
                  {t('code.dataTrail.reset')}
                </Button>
              ) : null}
            </Inline>
          </Stack>
        ) : null}
        {trail.orgBlocks.length === 0 ? null : (
          <Stack gap="2">
            <Text weight="semibold">{t('code.dataTrail.orgBlocksTitle')}</Text>
            <Inline gap="2" wrap>
              {trail.orgBlocks.map((block) => (
                <Chip key={block.id} label={nameOf(block)} />
              ))}
            </Inline>
            <Text tone="muted">{t('code.dataTrail.orgBlocksNote')}</Text>
          </Stack>
        )}
      </Stack>
    </SettingsSection>
  );
}
