/**
 * Settings → Personalization (capability `agents.personalization`): custom instructions the assistant follows in
 * every conversation ("What should it know about you?", "How should it respond?", saved with Save) and, while the
 * memory section does not ship (`agents.memory` off), the memory switch (applies at once): with it, the switch lives
 * in Settings › What the AI remembers about you (./MemorySection.tsx), next to what is remembered.
 * Below them, the person's own rules for Auto mode's reviewer (`reviewerRules`, saved with the same Save): added after
 * the reviewer's fixed rules in their sessions, never removing one (packages/agent-runtime/src/gate/reviewer.ts), and
 * how strict it is (`reviewerStrictness`: Relaxed by default, Balanced, Strict; saved at once).
 * The section's rows render through StateView over GET /v1/personalization (four states).
 */
import { useCallback, useState } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { REVIEWER_STRICTNESS, type Personalization } from '../../../api/contract/index.ts';
import { toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { Button, Inline, Select, SettingRow, Stack, StateView, Switch, TextArea, useAnnounce } from '@cuckcode/ui';
import { ReviewerModelRow } from './ReviewerModelRow.tsx';
import { usePendingUseMemory, usePersonalization, useUpdatePersonalization } from './use-personalization.ts';

/** The longest reviewer rules the server keeps (REVIEWER_GUIDANCE_MAX in the agent runtime). */
const REVIEWER_RULES_MAX = 2000;

export function PersonalizationSection() {
  const t = useCopy();
  const query = usePersonalization();
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <StateView
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
      label={t('agents.personalization.regionLabel')}
      errorTitle={t('agents.personalization.errorTitle')}
    >
      {(personalization) => <PersonalizationRows server={personalization} />}
    </StateView>
  );
}

function PersonalizationRows({ server }: { readonly server: Personalization }) {
  const t = useCopy();
  const announce = useAnnounce();
  const update = useUpdatePersonalization();
  const pendingMemory = usePendingUseMemory();
  // The instructions are a draft until Save; the switch applies at once and leaves the draft alone.
  const [aboutYou, setAboutYou] = useState(server.aboutYou);
  const [responseStyle, setResponseStyle] = useState(server.responseStyle);
  const [reviewerRules, setReviewerRules] = useState(server.reviewerRules);
  const [saving, setSaving] = useState(false);
  // The strictness applies at once, like the memory switch (it leaves the instructions' draft alone).
  const [strictness, setStrictness] = useState(server.reviewerStrictness);
  const dirty =
    aboutYou !== server.aboutYou || responseStyle !== server.responseStyle || reviewerRules !== server.reviewerRules;
  const rulesTooLong = reviewerRules.length > REVIEWER_RULES_MAX;

  const save = (): void => {
    if (saving || rulesTooLong) return;
    setSaving(true);
    update.mutate(
      { patch: { aboutYou, responseStyle, reviewerRules }, failureKey: 'agents.personalization.saveFailed' },
      {
        onSuccess: () => {
          announce(t('agents.personalization.saved'));
        },
        onSettled: () => {
          setSaving(false);
        },
      },
    );
  };

  return (
    <Stack gap="4">
      <SettingRow>
        <TextArea
          id="agents-personalization-about"
          label={t('agents.personalization.aboutYou.label')}
          description={t('agents.personalization.aboutYou.description')}
          value={aboutYou}
          onChange={setAboutYou}
          rows={3}
        />
      </SettingRow>
      <SettingRow>
        <TextArea
          id="agents-personalization-style"
          label={t('agents.personalization.responseStyle.label')}
          description={t('agents.personalization.responseStyle.description')}
          value={responseStyle}
          onChange={setResponseStyle}
          rows={3}
        />
      </SettingRow>
      <SettingRow>
        <TextArea
          id="agents-personalization-reviewer-rules"
          label={t('agents.personalization.reviewerRules.label')}
          description={t('agents.personalization.reviewerRules.description')}
          placeholder={t('agents.personalization.reviewerRules.placeholder')}
          {...(rulesTooLong
            ? {
                error: t('agents.personalization.reviewerRules.tooLong', {
                  max: REVIEWER_RULES_MAX,
                  count: reviewerRules.length,
                }),
              }
            : {})}
          value={reviewerRules}
          onChange={setReviewerRules}
          rows={3}
        />
      </SettingRow>
      <SettingRow>
        <Select<string>
          label={t('agents.personalization.reviewerStrictness.label')}
          description={t('agents.personalization.reviewerStrictness.description')}
          value={strictness}
          options={REVIEWER_STRICTNESS.map((level) => ({
            value: level,
            label: t(`agents.personalization.reviewerStrictness.levels.${level}`),
          }))}
          onChange={(value) => {
            const level = REVIEWER_STRICTNESS.find((candidate) => candidate === value);
            if (level === undefined || level === strictness) return;
            const before = strictness;
            setStrictness(level);
            update.mutate(
              {
                patch: { reviewerStrictness: level },
                failureKey: 'agents.personalization.reviewerStrictness.saveFailed',
              },
              {
                onError: () => {
                  setStrictness(before);
                },
              },
            );
          }}
        />
      </SettingRow>
      <ReviewerModelRow />
      <Inline justify="end">
        <Button variant={dirty ? 'primary' : 'secondary'} loading={saving} onClick={save}>
          {t('agents.personalization.save')}
        </Button>
      </Inline>
      {CAPABILITIES.agents.memory ? null : (
        <SettingRow>
          <Switch
            label={t('agents.personalization.memory.label')}
            description={t('agents.personalization.memory.description')}
            checked={pendingMemory ?? server.useMemory}
            onChange={(useMemory) => {
              update.mutate({ patch: { useMemory }, failureKey: 'agents.personalization.memory.saveFailed' });
            }}
          />
        </SettingRow>
      )}
    </Stack>
  );
}

export const Component = PersonalizationSection;
