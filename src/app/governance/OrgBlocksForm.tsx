/**
 * Admin › Governance › AI policy › the organisation's blocks (A4b.4): what every project of it is kept from (a vendor,
 * web search, a domain, git remotes, package registries, the MCP connector, the Claude Code engine). A draft list
 * saved whole; a value is checked with the contract's grammar before Add is offered, and again by the server. A
 * refused save is said in the form. Read-only for a member who may not change them.
 */
import { useState } from 'react';
import {
  AI_VENDOR_IDS,
  GOVERNANCE_BLOCK_KINDS,
  isGovernanceBlockValue,
  MAX_GOVERNANCE_BLOCKS,
  type AiVendorId,
  type GovernanceBlockInput,
  type GovernanceBlockKind,
  type GovernanceBlockList,
} from '../../api/contract/index.ts';
import { errorSentence } from '../mutation-toast.ts';
import { useCopy } from '../../copy/index.ts';
import { Button, Callout, Chip, Inline, Select, SettingsSection, Stack, Text, TextField, useToast } from '@cuckcode/ui';
import { useSetOrgBlocks } from './use-governance.ts';

/** Kinds whose value is typed (the others name no value: one block covers them all). */
const TYPED = ['domain', 'git-remote', 'package-registry'] as const;
type TypedKind = (typeof TYPED)[number];
const isTyped = (kind: GovernanceBlockKind): kind is TypedKind => (TYPED as readonly string[]).includes(kind);
const keyOf = (block: GovernanceBlockInput) => `${block.kind}:${block.value}`;

export function OrgBlocksForm({ list }: { readonly list: GovernanceBlockList }) {
  const t = useCopy();
  const toast = useToast();
  const save = useSetOrgBlocks();
  const saved: readonly GovernanceBlockInput[] = list.blocks.map(({ kind, value }) => ({ kind, value }));
  const [draft, setDraft] = useState<readonly GovernanceBlockInput[]>(saved);
  const [kind, setKind] = useState<GovernanceBlockKind>('ai-vendor');
  const [vendor, setVendor] = useState<AiVendorId>('anthropic');
  const [typed, setTyped] = useState('');
  const value = kind === 'ai-vendor' ? vendor : isTyped(kind) ? typed.trim().toLowerCase() : '';
  const valid = isGovernanceBlockValue(kind, value);
  const duplicate = draft.some((block) => keyOf(block) === keyOf({ kind, value }));
  const changed = draft.map(keyOf).join() !== saved.map(keyOf).join();
  const disabled = !list.canChange || save.isPending;
  const edit = (next: readonly GovernanceBlockInput[]) => {
    setDraft(next);
    save.reset();
  };
  const nameOf = (block: GovernanceBlockInput): string => {
    const words = t(`governance.ai.blocks.kinds.${block.kind}`);
    const vendorId = AI_VENDOR_IDS.find((id) => id === block.value);
    if (block.kind === 'ai-vendor' && vendorId !== undefined)
      return t('governance.ai.blocks.label', { kind: words, value: t(`governance.ai.blocks.vendors.${vendorId}`) });
    if (block.value !== '') return t('governance.ai.blocks.label', { kind: words, value: block.value });
    if (block.kind === 'git-remote')
      return t('governance.ai.blocks.label', { kind: words, value: t('governance.ai.blocks.everyRemote') });
    if (block.kind === 'package-registry')
      return t('governance.ai.blocks.label', { kind: words, value: t('governance.ai.blocks.everyRegistry') });
    return words;
  };
  return (
    <SettingsSection
      id="governance-org-blocks"
      headingLevel={3}
      title={t('governance.ai.blocks.title')}
      description={t('governance.ai.blocks.description')}
    >
      <Stack gap="3">
        {list.canChange ? null : <Text tone="muted">{t('governance.ai.blocks.readOnly')}</Text>}
        {draft.length === 0 ? (
          <Text tone="muted">{t('governance.ai.blocks.none')}</Text>
        ) : (
          <Inline gap="2" wrap>
            {draft.map((block) => (
              <Chip
                key={keyOf(block)}
                label={nameOf(block)}
                disabled={disabled}
                removeLabel={t('governance.ai.blocks.remove', { name: nameOf(block) })}
                {...(list.canChange
                  ? {
                      onRemove: () => {
                        edit(draft.filter((other) => keyOf(other) !== keyOf(block)));
                      },
                    }
                  : {})}
              />
            ))}
          </Inline>
        )}
        {list.canChange ? (
          <Stack gap="2">
            <Select<GovernanceBlockKind>
              id="governance-block-kind"
              label={t('governance.ai.blocks.kind')}
              disabled={disabled}
              value={kind}
              options={GOVERNANCE_BLOCK_KINDS.map((option) => ({
                value: option,
                label: t(`governance.ai.blocks.kinds.${option}`),
              }))}
              onChange={setKind}
            />
            {kind === 'ai-vendor' ? (
              <Select<AiVendorId>
                id="governance-block-vendor"
                label={t('governance.ai.blocks.value')}
                description={t('governance.ai.blocks.valueDescription.ai-vendor')}
                disabled={disabled}
                value={vendor}
                options={AI_VENDOR_IDS.map((option) => ({
                  value: option,
                  label: t(`governance.ai.blocks.vendors.${option}`),
                }))}
                onChange={setVendor}
              />
            ) : isTyped(kind) ? (
              <TextField
                id="governance-block-value"
                label={t('governance.ai.blocks.value')}
                description={t(`governance.ai.blocks.valueDescription.${kind}`)}
                disabled={disabled}
                value={typed}
                autoComplete="off"
                {...(typed !== '' && !valid
                  ? { error: t('governance.ai.blocks.invalid') }
                  : duplicate
                    ? { error: t('governance.ai.blocks.duplicate') }
                    : {})}
                onChange={setTyped}
              />
            ) : null}
            <div>
              <Button
                variant="secondary"
                icon="plus"
                disabled={disabled || !valid || duplicate || draft.length >= MAX_GOVERNANCE_BLOCKS}
                onClick={() => {
                  edit([...draft, { kind, value }]);
                  setTyped('');
                }}
              >
                {t('governance.ai.blocks.add')}
              </Button>
            </div>
            {save.isError ? (
              <Callout tone="danger" icon="warning" title={t('governance.ai.blocks.saveFailed')}>
                {errorSentence(save.error)}
              </Callout>
            ) : null}
            <Inline gap="2" wrap>
              <Button
                variant="primary"
                disabled={!changed}
                loading={save.isPending}
                onClick={() => {
                  save.mutate(draft, {
                    onSuccess: () => {
                      toast.show({ title: t('governance.ai.blocks.saved'), tone: 'success' });
                    },
                  });
                }}
              >
                {t('governance.ai.blocks.save')}
              </Button>
              {changed ? (
                <Button
                  variant="ghost"
                  disabled={save.isPending}
                  onClick={() => {
                    edit(saved);
                  }}
                >
                  {t('governance.ai.blocks.reset')}
                </Button>
              ) : null}
            </Inline>
          </Stack>
        ) : null}
      </Stack>
    </SettingsSection>
  );
}
