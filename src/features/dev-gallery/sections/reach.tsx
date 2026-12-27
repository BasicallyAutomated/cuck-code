/**
 * The "Reach" gallery section, made by pnpm new:component --section reach: the soft asks before a permission prompt,
 * the notification preferences matrix and its parts, and the "Share to…" picker with its parts, with sample data
 * (gallery copy, so the pseudo-locale marks it).
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  ChannelToggle,
  Inline,
  NotificationMatrix,
  PushSoftAsk,
  ShareDestination,
  SharePicker,
  SharePreview,
  SoftAsk,
  Stack,
  type NotificationChannelSpec,
} from '@cuckcode/ui';

const noop = (): void => undefined;

const channels = (): readonly NotificationChannelSpec[] => [
  { id: 'inApp', label: t('gallery.reach.notificationMatrix.inApp') },
  { id: 'push', label: t('gallery.reach.notificationMatrix.push'), unavailable: true },
  { id: 'email', label: t('gallery.reach.notificationMatrix.email') },
];

const files = () => [
  { id: 'f1', name: t('gallery.reach.sharePreview.photo'), mimeType: 'image/jpeg', sizeBytes: 2_400_000 },
  { id: 'f2', name: t('gallery.reach.sharePreview.pdf'), mimeType: 'application/pdf', sizeBytes: 380_000 },
];

export function ReachSection() {
  return (
    <GallerySection name="reach" title={t('gallery.reach.title')}>
      <Specimen caption={t('gallery.reach.softAsk.caption')}>
        <Stack gap="4">
          <SoftAsk
            icon="info"
            title={t('gallery.reach.softAsk.title')}
            description={t('gallery.reach.softAsk.description')}
            benefits={[t('gallery.reach.softAsk.benefit')]}
            note={t('gallery.reach.softAsk.note')}
            acceptLabel={t('gallery.reach.softAsk.accept')}
            dismissLabel={t('gallery.reach.softAsk.dismiss')}
            onAccept={noop}
            onDismiss={noop}
          />
          <SoftAsk
            icon="info"
            title={t('gallery.reach.softAsk.title')}
            description={t('gallery.reach.softAsk.description')}
            acceptLabel={t('gallery.reach.softAsk.accept')}
            dismissLabel={t('gallery.reach.softAsk.dismiss')}
            onAccept={noop}
            onDismiss={noop}
            blocked={t('gallery.reach.softAsk.blocked')}
            headingLevel={4}
          />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.reach.pushSoftAsk.caption')}>
        <Stack gap="4">
          <PushSoftAsk onAccept={noop} onDismiss={noop} pending />
          <PushSoftAsk onAccept={noop} onDismiss={noop} blocked headingLevel={4} />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.reach.notificationMatrix.caption')}>
        <NotificationMatrix
          label={t('gallery.reach.notificationMatrix.label')}
          channels={channels()}
          onToggle={noop}
          groups={[
            {
              id: 'chat',
              label: t('gallery.reach.notificationMatrix.chat'),
              kinds: [
                {
                  id: 'mention',
                  icon: 'mention',
                  label: t('gallery.reach.notificationMatrix.mentions'),
                  description: t('gallery.reach.notificationMatrix.mentionsDescription'),
                  channels: { inApp: true, push: true, email: false },
                  locked: ['inApp'],
                },
                {
                  id: 'message',
                  icon: 'message',
                  label: t('gallery.reach.notificationMatrix.messages'),
                  channels: { inApp: true, push: true, email: true },
                  pending: ['email'],
                },
              ],
            },
            {
              id: 'work',
              label: t('gallery.reach.notificationMatrix.work'),
              kinds: [
                {
                  id: 'assignment',
                  icon: 'routeTasks',
                  label: t('gallery.reach.notificationMatrix.assignments'),
                  channels: { inApp: true, push: false, email: true },
                },
              ],
            },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.reach.channelToggle.caption')}>
        <Inline gap="2">
          <ChannelToggle label={t('gallery.reach.channelToggle.on')} checked onChange={noop} />
          <ChannelToggle label={t('gallery.reach.channelToggle.off')} checked={false} onChange={noop} />
          <ChannelToggle label={t('gallery.reach.channelToggle.saving')} checked onChange={noop} pending />
          <ChannelToggle label={t('gallery.reach.channelToggle.unavailable')} checked onChange={noop} unavailable />
        </Inline>
      </Specimen>
      <Specimen caption={t('gallery.reach.sharePicker.caption')}>
        <SharePicker
          label={t('gallery.reach.sharePicker.label')}
          headingLevel={3}
          preview={{
            title: t('gallery.reach.sharePreview.title'),
            text: t('gallery.reach.sharePreview.text'),
            url: t('gallery.reach.sharePreview.url'),
          }}
          groups={[
            {
              id: 'new',
              label: t('gallery.reach.sharePicker.newGroup'),
              destinations: [
                {
                  id: 'chat',
                  icon: 'newChat',
                  title: t('gallery.reach.sharePicker.newChat'),
                  description: t('gallery.reach.sharePicker.newChatDescription'),
                  onSelect: noop,
                },
                {
                  id: 'document',
                  icon: 'document',
                  title: t('gallery.reach.sharePicker.document'),
                  description: t('gallery.reach.sharePicker.documentDescription'),
                  onSelect: noop,
                  pending: true,
                },
              ],
            },
            {
              id: 'conversations',
              label: t('gallery.reach.sharePicker.conversationGroup'),
              destinations: [
                {
                  id: 'c1',
                  icon: 'routeChat',
                  title: t('gallery.reach.sharePreview.conversationA'),
                  description: t('gallery.reach.sharePreview.conversationMeta'),
                  onSelect: noop,
                },
                {
                  id: 'c2',
                  icon: 'routeChat',
                  title: t('gallery.reach.sharePreview.conversationB'),
                  onSelect: noop,
                },
              ],
            },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.reach.sharePreview.caption')}>
        <Stack gap="4">
          <SharePreview text={t('gallery.reach.sharePreview.text')} url={t('gallery.reach.sharePreview.url')} />
          <SharePreview files={files()} skipped={3} headingLevel={4} />
          <ShareDestination
            icon="upload"
            title={t('gallery.reach.sharePicker.files')}
            description={t('gallery.reach.sharePicker.filesDescription')}
            onSelect={noop}
          />
        </Stack>
      </Specimen>
      {/* @gen:specimens:reach */}
    </GallerySection>
  );
}
