/** Overlays (dialog, drawer, menu, tooltip, popover) and feedback (toast, announcer). */
import { useState } from 'react';
import { paths } from '../../../app/route-paths.ts';
import { t } from '../../../copy/index.ts';
import {
  BlockingScreen,
  Button,
  Dialog,
  Grid,
  Inline,
  IssueList,
  Menu,
  NavItem,
  Popover,
  Stack,
  Text,
  TextField,
  Tooltip,
  UpdateStatus,
  useAnnounce,
  useToast,
} from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';

const noop = (): void => undefined;

export function OverlaysSection() {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [title, setTitle] = useState('');
  return (
    <GallerySection name="overlays" title={t('gallery.sections.overlays')}>
      <Grid gap="6" minColumn="sm">
        <Specimen caption={t('gallery.captions.dialog')}>
          <Inline>
            <Button
              onClick={() => {
                setDialogOpen(true);
              }}
            >
              {t('gallery.overlays.dialogOpen')}
            </Button>
          </Inline>
          <Dialog
            open={dialogOpen}
            onOpenChange={setDialogOpen}
            title={t('gallery.overlays.dialogTitle')}
            description={t('gallery.overlays.dialogDescription')}
            size="sm"
            footer={
              <>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setDialogOpen(false);
                  }}
                >
                  {t('gallery.overlays.dialogCancel')}
                </Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    setDialogOpen(false);
                  }}
                >
                  {t('gallery.overlays.dialogConfirm')}
                </Button>
              </>
            }
          >
            <TextField label={t('gallery.overlays.dialogField')} value={title} onChange={setTitle} />
          </Dialog>
        </Specimen>
        <Specimen caption={t('gallery.captions.drawer')}>
          <Inline>
            <Button
              icon="menu"
              onClick={() => {
                setDrawerOpen(true);
              }}
            >
              {t('gallery.overlays.drawerOpen')}
            </Button>
          </Inline>
          <Dialog
            open={drawerOpen}
            onOpenChange={setDrawerOpen}
            title={t('gallery.overlays.drawerTitle')}
            presentation="drawer"
          >
            <Stack as="nav" gap="1" aria-label={t('gallery.overlays.drawerTitle')}>
              <NavItem
                to={paths.route('chat')}
                icon="routeChat"
                label={t('shell.routes.chat')}
                current
                placement="drawer"
              />
              <NavItem
                to={paths.route('gallery')}
                icon="routeLibrary"
                label={t('gallery.navigation.sampleDestination')}
                current={false}
                placement="drawer"
              />
              <NavItem
                to={paths.route('settings')}
                icon="routeSettings"
                label={t('shell.routes.settings')}
                current={false}
                placement="drawer"
              />
            </Stack>
          </Dialog>
        </Specimen>
        <Specimen caption={t('gallery.captions.menu')}>
          <Inline gap="2">
            <Menu
              label={t('gallery.overlays.menuLabel')}
              icon="more"
              items={[
                {
                  id: 'rename',
                  label: t('gallery.overlays.menuRename'),
                  icon: 'document',
                  onSelect: noop,
                  chord: 'Mod+R',
                },
                { id: 'duplicate', label: t('gallery.overlays.menuDuplicate'), icon: 'copy', onSelect: noop },
                // A setting (`checked`): ticked while on.
                { id: 'pinned', label: t('gallery.overlays.menuPinned'), icon: 'pin', checked: true, onSelect: noop },
                {
                  id: 'archive',
                  label: t('gallery.overlays.menuArchive'),
                  icon: 'collection',
                  onSelect: noop,
                  disabled: true,
                },
                { id: 'separator', separator: true },
                { id: 'delete', label: t('gallery.overlays.menuDelete'), icon: 'close', onSelect: noop, danger: true },
              ]}
            />
            <Menu
              label={t('gallery.overlays.menuTextLabel')}
              variant="secondary"
              items={[
                // Group headings (a separator with `heading`): each names the items under it, up to the next one.
                { id: 'by-date', separator: true, heading: t('gallery.overlays.menuGroupDate') },
                { id: 'newest', label: t('gallery.overlays.menuNewest'), onSelect: noop },
                { id: 'oldest', label: t('gallery.overlays.menuOldest'), onSelect: noop },
                { id: 'by-name', separator: true, heading: t('gallery.overlays.menuGroupName') },
                { id: 'a-to-z', label: t('gallery.overlays.menuAtoZ'), onSelect: noop },
              ]}
            />
          </Inline>
        </Specimen>
        <Specimen caption={t('gallery.captions.tooltip')}>
          <Inline>
            <Tooltip content={t('gallery.overlays.tooltipContent')} side="bottom">
              <Button variant="ghost">{t('gallery.overlays.tooltipTrigger')}</Button>
            </Tooltip>
          </Inline>
        </Specimen>
        <Specimen caption={t('gallery.captions.popover')}>
          <Inline gap="2">
            <Popover
              trigger={{ label: t('gallery.overlays.popoverTrigger') }}
              title={t('gallery.overlays.popoverTitle')}
            >
              <Text as="p">{t('gallery.overlays.popoverBody')}</Text>
            </Popover>
            <Popover trigger={{ icon: 'info', label: t('gallery.overlays.popoverTrigger') }}>
              <Text as="p">{t('gallery.overlays.popoverBody')}</Text>
            </Popover>
          </Inline>
        </Specimen>
        {/* @gen:specimens:overlays */}
      </Grid>
    </GallerySection>
  );
}

export function FeedbackSection() {
  const toast = useToast();
  const announce = useAnnounce();
  return (
    <GallerySection name="feedback" title={t('gallery.sections.feedback')}>
      <Grid gap="6" minColumn="sm">
        <Specimen caption={t('gallery.captions.toast')}>
          <Inline gap="2" wrap>
            <Button
              onClick={() => {
                toast.show({
                  title: t('gallery.feedback.toastTitle'),
                  description: t('gallery.feedback.toastDescription'),
                  action: { label: t('gallery.feedback.toastUndo'), onClick: noop },
                });
              }}
            >
              {t('gallery.feedback.toastNeutral')}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                toast.show({
                  title: t('gallery.feedback.toastErrorTitle'),
                  description: t('gallery.feedback.toastErrorDescription'),
                  tone: 'danger',
                });
              }}
            >
              {t('gallery.feedback.toastDanger')}
            </Button>
          </Inline>
        </Specimen>
        <Specimen caption={t('gallery.captions.announcer')}>
          <Inline>
            <Button
              onClick={() => {
                announce(t('gallery.feedback.announcement'));
              }}
            >
              {t('gallery.feedback.announce')}
            </Button>
          </Inline>
        </Specimen>
        <Specimen caption={t('gallery.feedback.blockingScreen.caption')}>
          <BlockingScreen
            presentation="inline"
            headingLevel={3}
            title={t('gallery.feedback.blockingScreen.title')}
            description={t('gallery.feedback.blockingScreen.description')}
            detail={t('gallery.feedback.blockingScreen.detail')}
            action={{ label: t('gallery.feedback.blockingScreen.action'), onClick: noop }}
            secondaryAction={{ label: t('gallery.feedback.blockingScreen.secondary'), onClick: noop }}
          />
        </Specimen>
        <Specimen caption={t('gallery.feedback.updateStatus.caption')}>
          <Stack gap="5">
            <UpdateStatus state={{ kind: 'upToDate', currentVersion: '2.4.0' }} onCheck={noop} onRestart={noop} />
            <UpdateStatus
              state={{ kind: 'downloading', version: '2.5.0', loadedBytes: 4_200_000, totalBytes: 10_500_000 }}
              onRestart={noop}
            />
            <UpdateStatus state={{ kind: 'ready', version: '2.5.0' }} onRestart={noop} />
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.feedback.issueList.caption')}>
          <IssueList
            title={t('gallery.feedback.issueList.title')}
            issues={[
              { id: 'first', text: t('gallery.feedback.issueList.first'), onSelect: noop },
              { id: 'second', text: t('gallery.feedback.issueList.second') },
            ]}
          />
        </Specimen>
        {/* @gen:specimens:feedback */}
      </Grid>
    </GallerySection>
  );
}
