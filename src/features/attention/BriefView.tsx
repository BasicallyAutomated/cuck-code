/** The morning brief (A2b.14): what finished, what failed, what waits on the person and what it cost, and the brief's settings. */
import { useState } from 'react';
import type { BriefEntry, BriefPreferences, BriefView as BriefData } from '../../api/contract/index.ts';
import { formatCalendarDate, formatDate, pluralForm } from '../../app/shell/index.ts';
import { t, type CopyText } from '../../copy/index.ts';
import {
  Button,
  EmptyState,
  Heading,
  ListRow,
  NumberField,
  RowList,
  Stack,
  Switch,
  Text,
  TextField,
} from '@cuckcode/ui';
import { useAttentionActions } from './use-attention.ts';

export function BriefView({ view }: { readonly view: BriefData }) {
  const brief = view.brief;
  return (
    <Stack gap="6">
      {brief === null ? (
        <EmptyState
          icon="routeInbox"
          title={t('attention.brief.empty.title')}
          description={t('attention.brief.empty.description')}
        />
      ) : (
        <Stack gap="4">
          <Heading level={2}>{t('attention.brief.heading', { day: formatCalendarDate(brief.day) })}</Heading>
          <Text tone="muted">
            {t('attention.brief.window', { from: formatDate(brief.from), to: formatDate(brief.to) })}
          </Text>
          {brief.quiet ? (
            <EmptyState
              icon="routeInbox"
              title={t('attention.brief.quiet.title')}
              description={t('attention.brief.quiet.description')}
            />
          ) : (
            <>
              <Section title={t('attention.brief.finished')} entries={brief.finished} />
              <Section title={t('attention.brief.failed')} entries={brief.failed} />
              <Section title={t('attention.brief.waiting')} entries={brief.waiting} />
              <Stack gap="1">
                <Heading level={3}>{t('attention.brief.cost.title')}</Heading>
                <Text>
                  {t('attention.brief.cost.line', { usd: `$${brief.cost.usd.toFixed(2)}`, calls: brief.cost.calls })}
                </Text>
                {brief.cost.unpricedCalls > 0 ? (
                  <Text tone="muted">
                    {t(`attention.brief.cost.unpriced.${pluralForm(brief.cost.unpricedCalls)}`, {
                      count: brief.cost.unpricedCalls,
                    })}
                  </Text>
                ) : null}
              </Stack>
            </>
          )}
        </Stack>
      )}
      <Settings preferences={view.preferences} />
    </Stack>
  );
}

function Section({ title, entries }: { readonly title: CopyText; readonly entries: readonly BriefEntry[] }) {
  return (
    <Stack gap="1">
      <Heading level={3}>{title}</Heading>
      <RowList label={title} isEmpty={entries.length === 0} empty={t('attention.brief.none')}>
        {entries.map((entry) => (
          <ListRow
            key={`${entry.sessionId ?? entry.projectId}:${entry.at}:${entry.title}`}
            title={entry.title}
            meta={[{ id: 'at', label: formatDate(entry.at) }]}
          />
        ))}
      </RowList>
    </Stack>
  );
}

function Settings({ preferences }: { readonly preferences: BriefPreferences }) {
  const { savePreferences } = useAttentionActions();
  const [draft, setDraft] = useState(preferences);
  return (
    <Stack gap="3">
      <Heading level={3}>{t('attention.brief.settings.title')}</Heading>
      <Switch
        label={t('attention.brief.settings.enabled')}
        checked={draft.enabled}
        onChange={(enabled) => {
          setDraft({ ...draft, enabled });
        }}
      />
      <NumberField
        label={t('attention.brief.settings.hour')}
        value={draft.hour}
        min={0}
        max={23}
        onChange={(hour) => {
          if (hour !== null) setDraft({ ...draft, hour });
        }}
      />
      <TextField
        label={t('attention.brief.settings.timeZone')}
        description={t('attention.brief.settings.timeZoneDescription')}
        value={draft.timeZone}
        onChange={(timeZone) => {
          setDraft({ ...draft, timeZone });
        }}
      />
      <Button
        loading={savePreferences.isPending}
        onClick={() => {
          savePreferences.mutate(draft);
        }}
      >
        {t('attention.brief.settings.save')}
      </Button>
    </Stack>
  );
}
