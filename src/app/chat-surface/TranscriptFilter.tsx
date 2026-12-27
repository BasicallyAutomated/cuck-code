/**
 * "Choose what this chat shows" (2026-12-21): a button in the transcript's corner that opens a popover of
 * switches, one per kind of content (src/app/message-parts/reply-filter.ts): your messages, replies, thinking, tool
 * calls, and the work cards. The choice is this device's, for every chat (../message-parts/transcript-filter.ts). While
 * anything is hidden the button counts it, so a quieter chat never reads as a broken one.
 */
import { Button, Popover, Stack, Text, ToggleGroupList } from '@cuckcode/ui';
import { useCopy } from '../../copy/index.ts';
import {
  TRANSCRIPT_SHOWS,
  type TranscriptFilter as Hidden,
  type TranscriptShow,
} from '../message-parts/reply-filter.ts';

export function TranscriptFilter({
  hidden,
  onShow,
  onShowEverything,
}: {
  readonly hidden: Hidden;
  readonly onShow: (kind: TranscriptShow, shown: boolean) => void;
  readonly onShowEverything: () => void;
}) {
  const t = useCopy();
  return (
    <Popover
      trigger={{
        icon: 'filter',
        label: t('chatSurface.view.filter'),
        // It floats over the transcript, beside the jump buttons: their solid look, so text never shows through.
        variant: 'secondary',
        ...(hidden.size > 0 ? { badge: hidden.size } : {}),
      }}
      title={t('chatSurface.view.title')}
    >
      <Stack gap="3">
        <ToggleGroupList
          headingLevel={4}
          groups={[
            {
              id: 'show',
              title: t('chatSurface.view.group'),
              items: TRANSCRIPT_SHOWS.map((kind) => ({
                id: kind,
                label: t(`chatSurface.view.kind.${kind}`),
                checked: !hidden.has(kind),
              })),
            },
          ]}
          onToggle={(_group, kind, shown) => {
            onShow(kind as TranscriptShow, shown);
          }}
        />
        <Text size="sm" tone="subtle">
          {t('chatSurface.view.note')}
        </Text>
        {hidden.size === 0 ? null : (
          <Button variant="secondary" size="sm" onClick={onShowEverything}>
            {t('chatSurface.view.showAll')}
          </Button>
        )}
      </Stack>
    </Popover>
  );
}
