/**
 * Data and feedback (Wave 1): progress, presence, avatar groups, counts, banners, the timeline, the data table,
 * and the specimens Sparkline and EmptyState were missing.
 */
import { useState } from 'react';
import { LOCALE, t } from '../../../copy/index.ts';
import {
  Avatar,
  AvatarGroup,
  Banner,
  Button,
  CountBadge,
  DataTable,
  EmptyState,
  Grid,
  IconButton,
  Inline,
  PresenceDot,
  ProgressBar,
  Sparkline,
  Stack,
  Text,
  Timeline,
  type AvatarGroupPerson,
  type DataTableColumn,
  type Presence,
} from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';

const PEOPLE = ['ada', 'grace', 'linus', 'mae', 'alan', 'katherine', 'tim'] as const;
type Person = (typeof PEOPLE)[number];

const TONES = ['accent', 'success', 'warning', 'neutral', 'danger', 'accent', 'success'] as const;

function person(id: Person, index: number): AvatarGroupPerson {
  return {
    id,
    label: t(`gallery.people.${id}`),
    initials: t(`gallery.people.initials.${id}`),
    tone: TONES[index] ?? 'neutral',
  };
}

const EVERYONE = PEOPLE.map(person);
const PRESENCES: readonly Presence[] = ['online', 'away', 'busy', 'offline'];

interface Member {
  readonly id: Person;
  readonly role: 'owner' | 'admin' | 'member' | 'guest';
  readonly messages: number;
  /** ISO date. */
  readonly joined: string;
}

const MEMBERS: readonly Member[] = [
  { id: 'ada', role: 'owner', messages: 1280, joined: '2024-03-02' },
  { id: 'grace', role: 'admin', messages: 942, joined: '2024-05-17' },
  { id: 'linus', role: 'member', messages: 87, joined: '2025-01-09' },
  { id: 'mae', role: 'member', messages: 310, joined: '2025-06-21' },
  { id: 'alan', role: 'guest', messages: 12, joined: '2026-02-14' },
  { id: 'katherine', role: 'member', messages: 455, joined: '2025-11-30' },
  { id: 'tim', role: 'admin', messages: 640, joined: '2024-08-08' },
];

const dateFormat = new Intl.DateTimeFormat(LOCALE, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

const COLUMNS: readonly DataTableColumn<Member>[] = [
  {
    id: 'name',
    header: t('gallery.dataTable.columns.name'),
    cell: (member) => t(`gallery.people.${member.id}`),
    sortValue: (member) => t(`gallery.people.${member.id}`),
    rowHeader: true,
  },
  {
    id: 'role',
    header: t('gallery.dataTable.columns.role'),
    cell: (member) => t(`gallery.dataTable.roles.${member.role}`),
  },
  {
    id: 'messages',
    header: t('gallery.dataTable.columns.messages'),
    cell: (member) => member.messages.toLocaleString(LOCALE),
    sortValue: (member) => member.messages,
    align: 'end',
  },
  {
    id: 'joined',
    header: t('gallery.dataTable.columns.joined'),
    cell: (member) => dateFormat.format(new Date(member.joined)),
    sortValue: (member) => member.joined,
  },
];

const getMemberId = (member: Member): string => member.id;
const memberLabel = (member: Member) => t('gallery.dataTable.selectRow', { name: t(`gallery.people.${member.id}`) });

const TIMELINE_AT = '2026-09-30T09:10:00.000Z';
const minutesLater = (minutes: number): string => new Date(Date.parse(TIMELINE_AT) + minutes * 60_000).toISOString();

function BannerSpecimen() {
  const [open, setOpen] = useState(true);
  return (
    <Specimen caption={t('gallery.banner.caption')}>
      <Stack gap="3">
        {open ? (
          <Banner
            title={t('gallery.banner.title')}
            description={t('gallery.banner.description')}
            action={{ label: t('gallery.banner.action'), onClick: () => undefined }}
            onDismiss={() => {
              setOpen(false);
            }}
          />
        ) : (
          <Inline gap="3" wrap>
            <Text tone="muted">{t('gallery.banner.dismissed')}</Text>
            <Button
              size="sm"
              onClick={() => {
                setOpen(true);
              }}
            >
              {t('gallery.banner.restore')}
            </Button>
          </Inline>
        )}
        <Banner preset="offline" action={{ label: t('gallery.banner.offlineRetry'), onClick: () => undefined }} />
        <Banner
          tone="danger"
          title={t('gallery.banner.readOnlyTitle')}
          description={t('gallery.banner.readOnlyDescription')}
        />
      </Stack>
    </Specimen>
  );
}

function DataTableSpecimens() {
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(['grace']));
  const selection = { selectedIds: selected, onChange: setSelected, rowLabel: memberLabel };
  return (
    <Stack gap="6">
      <Specimen caption={t('gallery.dataTable.caption')}>
        <DataTable
          label={t('gallery.dataTable.label')}
          columns={COLUMNS}
          rows={MEMBERS}
          getRowId={getMemberId}
          defaultSort={{ columnId: 'name', direction: 'ascending' }}
          selection={selection}
          maxHeight="sm"
        />
      </Specimen>
      <Grid gap="6" minColumn="md">
        <Specimen caption={t('gallery.dataTable.emptyCaption')}>
          <DataTable
            label={t('gallery.dataTable.label')}
            columns={COLUMNS}
            rows={[]}
            getRowId={getMemberId}
            empty={{
              title: t('gallery.dataTable.emptyTitle'),
              description: t('gallery.dataTable.emptyDescription'),
              icon: 'user',
            }}
          />
        </Specimen>
        <Specimen caption={t('gallery.dataTable.loadingCaption')}>
          <DataTable label={t('gallery.dataTable.label')} columns={COLUMNS} rows={[]} getRowId={getMemberId} loading />
        </Specimen>
      </Grid>
    </Stack>
  );
}

export function DataFeedbackSection() {
  return (
    <GallerySection name="data-feedback" title={t('gallery.sections.dataFeedback')}>
      <BannerSpecimen />
      <Grid gap="6" minColumn="sm">
        <Specimen caption={t('gallery.progressBar.caption')}>
          <Stack gap="4">
            <ProgressBar label={t('gallery.progressBar.upload')} value={40} />
            <ProgressBar
              label={t('gallery.progressBar.import')}
              value={3}
              max={12}
              valueText={t('gallery.progressBar.files')}
            />
            <ProgressBar label={t('gallery.progressBar.export')} value={null} />
            <ProgressBar label={t('gallery.progressBar.small')} value={75} size="sm" />
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.presenceDot.caption')}>
          <Stack gap="4">
            <Inline gap="3" wrap>
              {PRESENCES.map((presence, index) => (
                <Avatar key={presence} {...person(PEOPLE[index] ?? 'ada', index)} presence={presence} />
              ))}
            </Inline>
            <Inline gap="3" wrap>
              <Avatar {...person('ada', 0)} size="sm" presence="online" />
              <Avatar {...person('grace', 1)} size="lg" presence="busy" />
            </Inline>
            <Inline gap="4" wrap>
              {PRESENCES.map((presence) => (
                <Inline key={presence} gap="2">
                  <PresenceDot presence={presence} />
                  <Text size="sm">{t(`ui.presence.label.${presence}`)}</Text>
                </Inline>
              ))}
            </Inline>
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.avatarGroup.caption')}>
          <Stack gap="4">
            <AvatarGroup people={EVERYONE.slice(0, 3)} />
            <AvatarGroup people={EVERYONE} label={t('gallery.avatarGroup.editors')} />
            <AvatarGroup people={EVERYONE} size="sm" max={3} />
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.countBadge.caption')}>
          <Inline gap="4" wrap>
            <CountBadge count={3} />
            <CountBadge count={120} />
            <CountBadge count={12} tone="neutral" description={t('gallery.countBadge.total', { count: 12 })} />
            <IconButton icon="routeChat" label={t('gallery.countBadge.messages')} badge={5} />
            <IconButton icon="routeChat" label={t('gallery.countBadge.messages')} variant="secondary" badge={240} />
          </Inline>
        </Specimen>
        <Specimen caption={t('gallery.sparkline.caption')}>
          <Stack gap="3">
            <Sparkline values={[12, 18, 15, 22, 28, 26, 34, 31, 40]} />
            <Sparkline values={[40, 36, 38, 30, 26, 27, 20, 18, 14]} series={2} />
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.timeline.caption')}>
          <Timeline
            label={t('gallery.timeline.label')}
            timeFormat="time"
            items={[
              {
                id: 'opened',
                title: t('gallery.timeline.events.opened'),
                detail: t('gallery.timeline.events.openedDetail'),
                at: TIMELINE_AT,
                icon: 'user',
                tone: 'accent',
              },
              { id: 'checks', title: t('gallery.timeline.events.checks'), at: minutesLater(6), tone: 'success' },
              {
                id: 'warning',
                title: t('gallery.timeline.events.warning'),
                detail: t('gallery.timeline.events.warningDetail'),
                at: minutesLater(14),
                icon: 'warning',
                tone: 'warning',
              },
              { id: 'live', title: t('gallery.timeline.events.live'), at: minutesLater(21) },
            ]}
          />
        </Specimen>
      </Grid>
      <DataTableSpecimens />
      <Specimen caption={t('gallery.emptyState.caption')}>
        <EmptyState
          icon="collection"
          title={t('gallery.emptyState.title')}
          description={t('gallery.emptyState.description')}
          action={<Button variant="primary">{t('gallery.emptyState.action')}</Button>}
        />
      </Specimen>
      {/* @gen:specimens:data-feedback */}
    </GallerySection>
  );
}
