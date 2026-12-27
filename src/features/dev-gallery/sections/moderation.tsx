/**
 * The "Moderation" gallery section, made by pnpm new:component --section moderation: the safety notices (banner,
 * blur, withheld, the gate that picks one), a blocked person's message, the report flow (reasons, the dialog, the
 * receipt, the contact line, the user's reports), blocked people, and the moderators' queue and case view. Sample
 * data is gallery copy (the pseudo-locale marks it); times are fixed so the baselines hold.
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useState } from 'react';
import { MODERATION_CONTACT, REPORT_REASONS } from '../../../../config/moderation.ts';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  BlockedNotice,
  BlockedPeopleList,
  BlurredContent,
  Button,
  CaseAge,
  CaseContext,
  ModerationCaseView,
  ModerationContact,
  ModerationQueue,
  ReasonPicker,
  ReportDialog,
  ReportReceipt,
  ReportStatusBadge,
  ReportStatusList,
  SafetyBanner,
  SafetyGate,
  SegmentedControl,
  SeverityBadge,
  Stack,
  Inline,
  Text,
  WithheldNotice,
  type ModerationQueueItem,
  type ReportReasonOption,
  type ReportReceiptProps,
  type SafetyActionName,
} from '@cuckcode/ui';

const noop = (): void => undefined;
/** The reasons whose details are required (the registry's `detailsRequired`). */
const DETAILS_REQUIRED = REPORT_REASONS.filter((reason) => 'detailsRequired' in reason).map((reason) => reason.id);
/** A sample person's initials, from their name. */
const initialsOf = (name: string): string =>
  name
    .split(' ')
    .map((word) => word.charAt(0))
    .join('');
/** The gallery's clock: every age and deadline below is relative to it. */
const NOW = Date.parse('2026-10-01T12:00:00Z');
const hoursAgo = (hours: number): string => new Date(NOW - hours * 3_600_000).toISOString();

const reasons = (): readonly ReportReasonOption[] => [
  {
    id: 'harassment',
    label: t('gallery.moderation.samples.harassment'),
    description: t('gallery.moderation.samples.harassmentHint'),
  },
  { id: 'spam', label: t('gallery.moderation.samples.spam'), description: t('gallery.moderation.samples.spamHint') },
  { id: 'hate', label: t('gallery.moderation.samples.hate') },
  { id: 'other', label: t('gallery.moderation.samples.other'), description: t('gallery.moderation.samples.otherHint') },
];

const reply = () => <Text>{t('gallery.moderation.samples.replyText')}</Text>;

const contact = () => (
  <ModerationContact
    text={t('gallery.moderation.moderationContact.text')}
    email={MODERATION_CONTACT.email}
    emailLabel={t('gallery.moderation.moderationContact.email')}
    guidelinesUrl={MODERATION_CONTACT.guidelinesUrl}
    guidelinesLabel={t('gallery.moderation.moderationContact.guidelines')}
  />
);

const receipt = (): ReportReceiptProps => ({
  title: t('gallery.moderation.reportDialog.receiptTitle'),
  description: t('gallery.moderation.reportDialog.receiptDescription'),
  steps: [
    t('gallery.moderation.reportDialog.receiptSteps.review'),
    t('gallery.moderation.reportDialog.receiptSteps.notify'),
  ],
  actions: [{ id: 'reports', label: t('gallery.moderation.reportDialog.yourReports'), onSelect: noop }],
});

function SafetyGateSpecimen() {
  const [action, setAction] = useState<SafetyActionName>('blur');
  return (
    <Stack gap="3">
      <SegmentedControl
        label={t('gallery.moderation.safetyGate.verdict')}
        value={action}
        onChange={setAction}
        options={(['none', 'warn', 'blur', 'withhold'] as const).map((value) => ({
          value,
          label: t(`gallery.moderation.safetyGate.${value}`),
        }))}
      />
      <SafetyGate
        action={action}
        categories={[t('gallery.moderation.samples.violence')]}
        actions={[{ id: 'report', label: t('gallery.moderation.samples.report'), icon: 'report', onSelect: noop }]}
      >
        {reply()}
      </SafetyGate>
    </Stack>
  );
}

function ReasonPickerSpecimen() {
  const [value, setValue] = useState<string | null>('spam');
  return (
    <ReasonPicker label={t('gallery.moderation.samples.why')} reasons={reasons()} value={value} onChange={setValue} />
  );
}

function ReportDialogSpecimen() {
  const [open, setOpen] = useState<'message' | 'person' | null>(null);
  const [done, setDone] = useState(false);
  return (
    <>
      <Inline gap="2" wrap>
        <Button
          variant="secondary"
          icon="report"
          onClick={() => {
            setDone(false);
            setOpen('message');
          }}
        >
          {t('gallery.moderation.reportDialog.open')}
        </Button>
        <Button
          variant="secondary"
          icon="report"
          onClick={() => {
            setDone(false);
            setOpen('person');
          }}
        >
          {t('gallery.moderation.reportDialog.openPerson')}
        </Button>
      </Inline>
      <ReportDialog
        open={open !== null}
        onOpenChange={(next) => {
          if (!next) setOpen(null);
        }}
        title={
          open === 'person'
            ? t('gallery.moderation.reportDialog.titlePerson')
            : t('gallery.moderation.reportDialog.title')
        }
        description={t('gallery.moderation.reportDialog.description')}
        reasons={reasons()}
        detailsRequiredFor={DETAILS_REQUIRED}
        blockLabel={t('gallery.moderation.reportDialog.block')}
        onSubmit={() => {
          setDone(true);
        }}
        receipt={done ? receipt() : null}
        contact={contact()}
      />
    </>
  );
}

const QUEUE = (): readonly ModerationQueueItem[] => [
  {
    id: 'c1',
    title: t('gallery.moderation.samples.inGeneral'),
    kind: t('gallery.moderation.samples.message'),
    excerpt: t('gallery.moderation.samples.abuse'),
    subject: t('gallery.moderation.samples.rook'),
    reasons: t('gallery.moderation.samples.harassment'),
    reportCount: 3,
    severity: 'high',
    status: { id: 'open', label: t('gallery.moderation.samples.open') },
    reportedAt: hoursAgo(3),
    dueAt: hoursAgo(-5),
    closed: false,
  },
  {
    id: 'c2',
    title: t('gallery.moderation.samples.app'),
    kind: t('gallery.moderation.reportStatusList.kinds.app'),
    subject: t('gallery.moderation.samples.dmitri'),
    reasons: t('gallery.moderation.samples.illegal'),
    reportCount: 2,
    severity: 'critical',
    status: { id: 'open', label: t('gallery.moderation.samples.open') },
    reportedAt: hoursAgo(2),
    dueAt: hoursAgo(1),
    closed: false,
  },
  {
    id: 'c3',
    title: t('gallery.moderation.samples.casey'),
    kind: t('gallery.moderation.reportStatusList.kinds.person'),
    reasons: t('gallery.moderation.samples.impersonation'),
    reportCount: 1,
    severity: 'medium',
    status: { id: 'escalated', label: t('gallery.moderation.samples.escalated'), tone: 'accent' },
    reportedAt: hoursAgo(20),
    dueAt: hoursAgo(-4),
    closed: false,
  },
  {
    id: 'c4',
    title: t('gallery.moderation.samples.spamMessage'),
    kind: t('gallery.moderation.samples.message'),
    reasons: t('gallery.moderation.samples.spam'),
    reportCount: 1,
    severity: 'low',
    status: { id: 'actioned', label: t('gallery.moderation.samples.actioned'), tone: 'success' },
    reportedAt: hoursAgo(50),
    dueAt: hoursAgo(-22),
    closed: true,
  },
];

function ModerationQueueSpecimen() {
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(['c1']));
  const [status, setStatus] = useState('any');
  return (
    <ModerationQueue
      label={t('gallery.moderation.moderationQueue.label')}
      rows={QUEUE()}
      now={NOW}
      onOpen={noop}
      selectedIds={selected}
      onSelectionChange={setSelected}
      bulkActions={[
        { id: 'dismiss', label: t('gallery.moderation.moderationQueue.dismiss'), onSelect: noop },
        { id: 'escalate', label: t('gallery.moderation.moderationQueue.escalate'), onSelect: noop },
      ]}
      filters={[
        {
          kind: 'select',
          id: 'status',
          label: t('gallery.moderation.moderationQueue.status'),
          value: status,
          onChange: setStatus,
          options: [
            { value: 'any', label: t('gallery.moderation.moderationQueue.anyStatus') },
            { value: 'open', label: t('gallery.moderation.moderationQueue.open') },
            { value: 'escalated', label: t('gallery.moderation.moderationQueue.escalated') },
          ],
        },
      ]}
      empty={{
        illustration: 'empty',
        title: t('gallery.moderation.moderationQueue.emptyTitle'),
        description: t('gallery.moderation.moderationQueue.emptyDescription'),
      }}
    />
  );
}

const CONTEXT = () => [
  {
    id: 'm1',
    author: t('gallery.moderation.samples.sam'),
    initials: initialsOf(t('gallery.moderation.samples.sam')),
    text: t('gallery.moderation.samples.before'),
    at: hoursAgo(3.2),
    reported: false,
  },
  {
    id: 'm2',
    author: t('gallery.moderation.samples.rook'),
    initials: initialsOf(t('gallery.moderation.samples.rook')),
    text: t('gallery.moderation.samples.abuse'),
    at: hoursAgo(3.1),
    reported: true,
  },
  {
    id: 'm3',
    author: t('gallery.moderation.samples.priya'),
    initials: initialsOf(t('gallery.moderation.samples.priya')),
    text: t('gallery.moderation.samples.after'),
    at: hoursAgo(3),
    reported: false,
  },
];

export function ModerationSection() {
  return (
    <GallerySection name="moderation" title={t('gallery.moderation.title')}>
      <Specimen caption={t('gallery.moderation.safetyBanner.caption')}>
        <Stack gap="3">
          <SafetyBanner
            title={t('gallery.moderation.safetyBanner.title')}
            description={t('gallery.moderation.safetyBanner.description')}
            categories={[t('gallery.moderation.samples.misinformation')]}
            actions={[{ id: 'report', label: t('gallery.moderation.samples.report'), icon: 'report', onSelect: noop }]}
          />
          <SafetyBanner title={t('gallery.moderation.safetyBanner.high')} level="high" />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.moderation.blurredContent.caption')}>
        <BlurredContent
          notice={t('gallery.moderation.blurredContent.notice')}
          description={t('gallery.moderation.blurredContent.description')}
          actions={[{ id: 'report', label: t('gallery.moderation.samples.report'), icon: 'report', onSelect: noop }]}
        >
          {reply()}
        </BlurredContent>
      </Specimen>
      <Specimen caption={t('gallery.moderation.withheldNotice.caption')}>
        <WithheldNotice
          title={t('gallery.moderation.withheldNotice.title')}
          description={t('gallery.moderation.withheldNotice.description')}
          actions={[{ id: 'report', label: t('gallery.moderation.samples.report'), icon: 'report', onSelect: noop }]}
        />
      </Specimen>
      <Specimen caption={t('gallery.moderation.safetyGate.caption')}>
        <SafetyGateSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.moderation.blockedNotice.caption')}>
        <BlockedNotice>
          <Text>{t('gallery.moderation.samples.abuse')}</Text>
        </BlockedNotice>
      </Specimen>
      <Specimen caption={t('gallery.moderation.reasonPicker.caption')}>
        <ReasonPickerSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.moderation.reportDialog.caption')}>
        <ReportDialogSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.moderation.reportReceipt.caption')}>
        <ReportReceipt {...receipt()} />
      </Specimen>
      <Specimen caption={t('gallery.moderation.moderationContact.caption')}>{contact()}</Specimen>
      <Specimen caption={t('gallery.moderation.reportStatusBadge.caption')}>
        <Inline gap="2" wrap>
          {(['received', 'reviewing', 'actioned', 'dismissed'] as const).map((status) => (
            <ReportStatusBadge key={status} status={status} />
          ))}
        </Inline>
      </Specimen>
      <Specimen caption={t('gallery.moderation.reportStatusList.caption')}>
        <ReportStatusList
          label={t('gallery.moderation.reportStatusList.label')}
          empty={t('gallery.moderation.reportStatusList.empty')}
          items={[
            {
              id: 'r1',
              title: t('gallery.moderation.samples.app'),
              kind: t('gallery.moderation.reportStatusList.kinds.app'),
              reason: t('gallery.moderation.samples.illegal'),
              status: 'received',
              reportedAt: hoursAgo(1),
            },
            {
              id: 'r2',
              title: t('gallery.moderation.samples.dmitri'),
              kind: t('gallery.moderation.reportStatusList.kinds.person'),
              reason: t('gallery.moderation.samples.spam'),
              status: 'actioned',
              outcome: t('gallery.moderation.reportStatusList.outcomes.suspended'),
              reportedAt: hoursAgo(120),
            },
            {
              id: 'r3',
              title: t('gallery.moderation.samples.harsh'),
              kind: t('gallery.moderation.reportStatusList.kinds.message'),
              reason: t('gallery.moderation.samples.harassment'),
              status: 'dismissed',
              outcome: t('gallery.moderation.reportStatusList.outcomes.noViolation'),
              reportedAt: hoursAgo(49),
            },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.moderation.blockedPeopleList.caption')}>
        <Stack gap="4">
          <BlockedPeopleList
            label={t('gallery.moderation.blockedPeopleList.label')}
            empty={t('gallery.moderation.blockedPeopleList.empty')}
            onUnblock={noop}
            people={[
              {
                id: 'p1',
                name: t('gallery.moderation.samples.rook'),
                initials: initialsOf(t('gallery.moderation.samples.rook')),
                blockedAt: hoursAgo(26),
              },
              {
                id: 'p2',
                name: t('gallery.moderation.samples.dmitri'),
                initials: initialsOf(t('gallery.moderation.samples.dmitri')),
                blockedAt: hoursAgo(200),
                pending: true,
              },
            ]}
          />
          <BlockedPeopleList
            label={t('gallery.moderation.blockedPeopleList.label')}
            empty={t('gallery.moderation.blockedPeopleList.empty')}
            onUnblock={noop}
            people={[]}
          />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.moderation.severityBadge.caption')}>
        <Inline gap="2" wrap>
          {(['low', 'medium', 'high', 'critical'] as const).map((severity) => (
            <SeverityBadge key={severity} severity={severity} />
          ))}
        </Inline>
      </Specimen>
      <Specimen caption={t('gallery.moderation.caseAge.caption')}>
        <Stack gap="2">
          <CaseAge since={hoursAgo(2)} dueAt={hoursAgo(-20)} now={NOW} />
          <CaseAge since={hoursAgo(6)} dueAt={hoursAgo(-2)} now={NOW} />
          <CaseAge since={hoursAgo(9)} dueAt={hoursAgo(1)} now={NOW} />
          <CaseAge since={hoursAgo(50)} dueAt={hoursAgo(-22)} now={NOW} closed />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.moderation.caseContext.caption')}>
        <CaseContext label={t('gallery.moderation.caseContext.label')} messages={CONTEXT()} />
      </Specimen>
      <Specimen caption={t('gallery.moderation.moderationQueue.caption')}>
        <ModerationQueueSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.moderation.moderationCaseView.caption')}>
        <ModerationCaseView
          kind={t('gallery.moderation.samples.message')}
          title={t('gallery.moderation.samples.inGeneral')}
          severity="high"
          status={{ id: 'open', label: t('gallery.moderation.samples.open') }}
          properties={[
            {
              id: 'subject',
              term: t('gallery.moderation.moderationCaseView.subject'),
              details: t('gallery.moderation.samples.rook'),
            },
            {
              id: 'age',
              term: t('gallery.moderation.moderationCaseView.firstReported'),
              details: <CaseAge since={hoursAgo(3)} dueAt={hoursAgo(-5)} now={NOW} />,
            },
          ]}
          excerpt={t('gallery.moderation.samples.abuse')}
          context={CONTEXT()}
          reports={[
            {
              id: 'r1',
              reporter: t('gallery.moderation.samples.sam'),
              initials: initialsOf(t('gallery.moderation.samples.sam')),
              reason: t('gallery.moderation.samples.harassment'),
              details: t('gallery.moderation.samples.details'),
              at: hoursAgo(3),
              record: t('gallery.moderation.moderationCaseView.record'),
            },
          ]}
          actionsTaken={[]}
          history={[
            {
              id: 'h1',
              actor: {
                label: t('gallery.moderation.samples.rook'),
                initials: initialsOf(t('gallery.moderation.samples.rook')),
              },
              summary: t('gallery.moderation.moderationCaseView.earlier'),
              at: hoursAgo(50),
              icon: 'history',
            },
          ]}
          actions={[
            { id: 'dismiss', label: t('gallery.moderation.moderationCaseView.dismiss'), onSelect: noop },
            {
              id: 'remove',
              label: t('gallery.moderation.moderationCaseView.remove'),
              onSelect: noop,
              variant: 'primary',
            },
            { id: 'warn', label: t('gallery.moderation.moderationCaseView.warn'), onSelect: noop },
          ]}
          overflow={[
            { id: 'suspend', label: t('gallery.moderation.moderationCaseView.suspend'), onSelect: noop },
            { id: 'ban', label: t('gallery.moderation.moderationCaseView.ban'), onSelect: noop, danger: true },
            { id: 'escalate', label: t('gallery.moderation.moderationCaseView.escalate'), onSelect: noop },
          ]}
        />
      </Specimen>
      {/* @gen:specimens:moderation */}
    </GallerySection>
  );
}
