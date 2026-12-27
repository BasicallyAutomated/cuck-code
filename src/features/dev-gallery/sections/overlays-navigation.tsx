/**
 * Overlays and navigation (Wave 1): Sheet, ConfirmDialog/useConfirm, ContextMenu, CommandPalette, HoverCard with a
 * ProfileCard, Lightbox, Breadcrumbs, Pagination, Toolbar, Stepper, and a SplitPane holding a Tree.
 */
import { useState } from 'react';
import { paths } from '../../../app/route-paths.ts';
import { t } from '../../../copy/index.ts';
import {
  Box,
  Breadcrumbs,
  Button,
  Checkbox,
  CommandPalette,
  ConfirmDialog,
  ContextMenu,
  Grid,
  HoverCard,
  Inline,
  Lightbox,
  Pagination,
  ProfileCard,
  Sheet,
  SplitPane,
  Stack,
  StatusIndicator,
  Stepper,
  Switch,
  Text,
  Toolbar,
  Tree,
  useConfirm,
  type CommandPaletteGroup,
  type LightboxImage,
  type ProfileCardProps,
  type StepSpec,
  type TreeNode,
  WorkbenchNav,
  type WorkbenchNavGroup,
} from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import styles from './overlays-navigation.module.css';

const noop = (): void => undefined;
/** The confirmed action of the async specimen takes this long (the confirm button shows its loading state). */
const SLOW_ACTION_MS = 800;
const GALLERY = paths.route('gallery');

/** WorkbenchNav's specimen: two groups (an empty third is left out). */
const WORKBENCH_GROUPS: readonly WorkbenchNavGroup[] = [
  {
    id: 'build',
    title: t('gallery.overlaysNav.workbenchNav.build'),
    items: [
      {
        id: 'assistants',
        label: t('gallery.overlaysNav.workbenchNav.assistants'),
        description: t('gallery.overlaysNav.workbenchNav.assistantsDescription'),
        icon: 'assistant',
        to: GALLERY,
      },
      {
        id: 'prompts',
        label: t('gallery.overlaysNav.workbenchNav.prompts'),
        description: t('gallery.overlaysNav.workbenchNav.promptsDescription'),
        icon: 'prompt',
        to: GALLERY,
      },
    ],
  },
  { id: 'empty', title: t('gallery.overlaysNav.workbenchNav.build'), items: [] },
  {
    id: 'observe',
    title: t('gallery.overlaysNav.workbenchNav.observe'),
    items: [
      {
        id: 'traces',
        label: t('gallery.overlaysNav.workbenchNav.traces'),
        description: t('gallery.overlaysNav.workbenchNav.tracesDescription'),
        icon: 'routeAnalytics',
        to: GALLERY,
      },
    ],
  },
];
/** Tree ids open at first (data, not copy), and the zoom button's shortcut. */
const OPEN_FOLDERS: readonly string[] = ['projects', 'launch'];
const ZOOM_SHORTCUT = 'Mod+=';
const brandImage = (file: string): string => `${import.meta.env.BASE_URL}brand/${file}`;

const PROFILE: ProfileCardProps = {
  name: t('gallery.profileCard.name'),
  avatar: { initials: t('gallery.profileCard.initials'), tone: 'accent' },
  subtitle: t('gallery.profileCard.subtitle'),
  presence: <StatusIndicator tone="success">{t('gallery.profileCard.online')}</StatusIndicator>,
  meta: [
    { id: 'team', icon: 'user', content: t('gallery.profileCard.team') },
    { id: 'time', icon: 'info', content: t('gallery.profileCard.time') },
  ],
  actions: (
    <>
      <Button size="sm" variant="secondary" icon="send">
        {t('gallery.profileCard.message')}
      </Button>
      <Button size="sm" variant="ghost">
        {t('gallery.profileCard.profile')}
      </Button>
    </>
  ),
};

const COMMANDS: readonly CommandPaletteGroup[] = [
  {
    id: 'go',
    label: t('gallery.commandPalette.goTo'),
    items: [
      { id: 'chat', title: t('gallery.commandPalette.chat'), icon: 'routeChat' },
      { id: 'dashboard', title: t('gallery.commandPalette.dashboard'), icon: 'routeDashboard' },
      {
        id: 'settings',
        title: t('gallery.commandPalette.settings'),
        icon: 'routeSettings',
        shortcut: 'Mod+,',
        keywords: [t('gallery.commandPalette.settingsKeywords')],
      },
    ],
  },
  {
    id: 'actions',
    label: t('gallery.commandPalette.actions'),
    items: [
      { id: 'new', title: t('gallery.commandPalette.newChat'), icon: 'newChat', shortcut: 'Mod+Shift+O' },
      { id: 'theme', title: t('gallery.commandPalette.theme'), icon: 'moon' },
      { id: 'sign-out', title: t('gallery.commandPalette.signOut'), icon: 'user', disabled: true },
    ],
  },
  {
    id: 'recent',
    label: t('gallery.commandPalette.recent'),
    items: [
      { id: 'c1', title: t('gallery.commandPalette.conversationOne'), hint: t('gallery.commandPalette.yesterday') },
      { id: 'c2', title: t('gallery.commandPalette.conversationTwo'), hint: t('gallery.commandPalette.lastWeek') },
    ],
  },
];

const IMAGES: readonly LightboxImage[] = [
  {
    id: 'large',
    src: brandImage('icon-512.png'),
    alt: t('gallery.lightbox.altLarge'),
    caption: t('gallery.lightbox.captionLarge'),
  },
  { id: 'medium', src: brandImage('icon-192.png'), alt: t('gallery.lightbox.altMedium') },
  { id: 'touch', src: brandImage('apple-touch-icon.png'), alt: t('gallery.lightbox.altTouch') },
];

const STEPS: readonly StepSpec[] = [
  { id: 'account', label: t('gallery.stepper.account'), description: t('gallery.stepper.accountDescription') },
  { id: 'workspace', label: t('gallery.stepper.workspace'), description: t('gallery.stepper.workspaceDescription') },
  { id: 'invite', label: t('gallery.stepper.invite'), description: t('gallery.stepper.inviteDescription') },
  { id: 'done', label: t('gallery.stepper.done'), description: t('gallery.stepper.doneDescription') },
];

const FOLDERS: readonly TreeNode[] = [
  {
    id: 'projects',
    label: t('gallery.tree.projects'),
    icon: 'collection',
    children: [
      {
        id: 'launch',
        label: t('gallery.tree.launch'),
        icon: 'collection',
        children: [
          { id: 'assets', label: t('gallery.tree.assets'), icon: 'collection', children: [] },
          { id: 'notes', label: t('gallery.tree.notes'), icon: 'document' },
        ],
      },
      { id: 'hiring', label: t('gallery.tree.hiring'), icon: 'collection', children: [] },
    ],
  },
  {
    id: 'archive',
    label: t('gallery.tree.archive'),
    icon: 'collection',
    children: [{ id: 'old', label: t('gallery.tree.old'), icon: 'collection', disabled: true }],
  },
  { id: 'readme', label: t('gallery.tree.readme'), icon: 'document' },
];

function findNode(nodes: readonly TreeNode[], id: string): TreeNode | undefined {
  for (const node of nodes) {
    if (node.id === id) return node;
    const inner = findNode(node.children ?? [], id);
    if (inner !== undefined) return inner;
  }
  return undefined;
}

function SheetSpecimen() {
  const [side, setSide] = useState(false);
  const [bottom, setBottom] = useState(false);
  const [unread, setUnread] = useState(true);
  const [files, setFiles] = useState(false);
  return (
    <Specimen caption={t('gallery.sheet.caption')}>
      <Inline gap="2" wrap>
        <Button
          onClick={() => {
            setSide(true);
          }}
        >
          {t('gallery.sheet.openEnd')}
        </Button>
        <Button
          onClick={() => {
            setBottom(true);
          }}
        >
          {t('gallery.sheet.openBottom')}
        </Button>
      </Inline>
      <Sheet
        open={side}
        onOpenChange={setSide}
        title={t('gallery.sheet.endTitle')}
        description={t('gallery.sheet.endDescription')}
        footer={
          <Button
            variant="primary"
            onClick={() => {
              setSide(false);
            }}
          >
            {t('gallery.sheet.apply')}
          </Button>
        }
      >
        <Stack gap="4">
          <Switch label={t('gallery.sheet.unread')} checked={unread} onChange={setUnread} />
          <Checkbox label={t('gallery.sheet.attachments')} checked={files} onChange={setFiles} />
        </Stack>
      </Sheet>
      <Sheet open={bottom} onOpenChange={setBottom} title={t('gallery.sheet.bottomTitle')} edge="bottom">
        <Stack gap="1">
          <Button variant="ghost" icon="copy" align="start" fullWidth>
            {t('gallery.sheet.copyLink')}
          </Button>
          <Button variant="ghost" icon="externalLink" align="start" fullWidth>
            {t('gallery.sheet.openBrowser')}
          </Button>
        </Stack>
      </Sheet>
    </Specimen>
  );
}

function ConfirmSpecimen() {
  const confirm = useConfirm();
  const [answer, setAnswer] = useState<boolean | null>(null);
  const [leaving, setLeaving] = useState(false);
  return (
    <Specimen caption={t('gallery.confirmDialog.caption')}>
      <Inline gap="2" wrap>
        <Button
          variant="danger"
          onClick={() => {
            void confirm({
              title: t('gallery.confirmDialog.deleteTitle'),
              description: t('gallery.confirmDialog.deleteDescription'),
              confirmLabel: t('gallery.confirmDialog.deleteConfirm'),
              tone: 'danger',
            }).then(setAnswer);
          }}
        >
          {t('gallery.confirmDialog.delete')}
        </Button>
        <Button
          onClick={() => {
            setLeaving(true);
          }}
        >
          {t('gallery.confirmDialog.leave')}
        </Button>
      </Inline>
      <Text size="sm" tone="muted">
        {answer === null
          ? t('gallery.confirmDialog.none')
          : t('gallery.confirmDialog.answered', {
              answer: answer ? t('gallery.confirmDialog.confirmed') : t('gallery.confirmDialog.cancelled'),
            })}
      </Text>
      <ConfirmDialog
        open={leaving}
        onOpenChange={setLeaving}
        title={t('gallery.confirmDialog.leaveTitle')}
        description={t('gallery.confirmDialog.leaveDescription')}
        confirmLabel={t('gallery.confirmDialog.leaveConfirm')}
        onConfirm={() =>
          new Promise<void>((resolve) => {
            setTimeout(resolve, SLOW_ACTION_MS);
          })
        }
      />
    </Specimen>
  );
}

function PaletteSpecimen() {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <Specimen caption={t('gallery.commandPalette.caption')}>
      <Inline gap="2" wrap>
        <Button
          icon="search"
          onClick={() => {
            setOpen(true);
          }}
        >
          {t('gallery.commandPalette.open')}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            setLoading(true);
          }}
        >
          {t('gallery.commandPalette.openLoading')}
        </Button>
      </Inline>
      <Text size="sm" tone="muted">
        {picked === null ? t('gallery.commandPalette.nothing') : t('gallery.commandPalette.picked', { title: picked })}
      </Text>
      <CommandPalette
        open={open}
        onOpenChange={setOpen}
        label={t('gallery.commandPalette.label')}
        groups={COMMANDS}
        onSelect={(item) => {
          setPicked(item.title);
        }}
      />
      <CommandPalette
        open={loading}
        onOpenChange={setLoading}
        label={t('gallery.commandPalette.label')}
        groups={[]}
        loading
        filter={null}
        onSelect={noop}
      />
    </Specimen>
  );
}

function LightboxSpecimen() {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  return (
    <Specimen caption={t('gallery.lightbox.caption')}>
      <Inline>
        <Button
          icon="image"
          onClick={() => {
            setIndex(0);
            setOpen(true);
          }}
        >
          {t('gallery.lightbox.open')}
        </Button>
      </Inline>
      <Lightbox open={open} onOpenChange={setOpen} images={IMAGES} index={index} onIndexChange={setIndex} />
    </Specimen>
  );
}

function SplitSpecimen() {
  const [selected, setSelected] = useState<string | null>('notes');
  const node = selected === null ? undefined : findNode(FOLDERS, selected);
  return (
    <Specimen caption={t('gallery.splitPane.caption')}>
      <div className={styles['split-frame']}>
        <SplitPane
          label={t('gallery.splitPane.label')}
          defaultSize={40}
          min="25%"
          max="75%"
          collapsible
          primary={
            <Box padding="2">
              <Tree
                label={t('gallery.tree.label')}
                nodes={FOLDERS}
                defaultExpandedIds={OPEN_FOLDERS}
                selectedId={selected}
                onSelect={(picked) => {
                  setSelected(picked.id);
                }}
              />
            </Box>
          }
          secondary={
            <Box padding="4">
              <Text tone={node === undefined ? 'muted' : 'default'}>
                {node === undefined
                  ? t('gallery.splitPane.none')
                  : t('gallery.splitPane.selected', { name: node.label })}
              </Text>
            </Box>
          }
        />
      </div>
    </Specimen>
  );
}

export function OverlaysNavigationSection() {
  const [page, setPage] = useState(4);
  const [compactPage, setCompactPage] = useState(1);
  const [zoomed, setZoomed] = useState(false);
  const [linked, setLinked] = useState(true);
  return (
    <GallerySection name="overlays-navigation" title={t('gallery.overlaysNav.title')}>
      <Grid gap="6" minColumn="sm">
        <SheetSpecimen />
        <ConfirmSpecimen />
        <PaletteSpecimen />
        <LightboxSpecimen />
        <Specimen caption={t('gallery.contextMenu.caption')}>
          <ContextMenu
            label={t('gallery.contextMenu.label')}
            items={[
              { id: 'open', label: t('gallery.contextMenu.open'), icon: 'externalLink', onSelect: noop },
              { id: 'rename', label: t('gallery.contextMenu.rename'), icon: 'document', onSelect: noop, chord: 'F2' },
              { id: 'duplicate', label: t('gallery.contextMenu.duplicate'), icon: 'copy', onSelect: noop },
              { id: 'separator', separator: true },
              { id: 'delete', label: t('gallery.contextMenu.delete'), icon: 'close', onSelect: noop, danger: true },
            ]}
          >
            <Box surface="sunken" radius="container" padding="3">
              <Stack gap="2">
                <Inline>
                  <Button variant="ghost" icon="document">
                    {t('gallery.contextMenu.file')}
                  </Button>
                </Inline>
                <Text size="sm" tone="muted">
                  {t('gallery.contextMenu.hint')}
                </Text>
              </Stack>
            </Box>
          </ContextMenu>
        </Specimen>
        <Specimen caption={t('gallery.hoverCard.caption')}>
          <Text as="p">
            {t('gallery.hoverCard.sentence')}{' '}
            <HoverCard to={GALLERY} label={t('gallery.profileCard.name')}>
              <ProfileCard {...PROFILE} />
            </HoverCard>
          </Text>
        </Specimen>
      </Grid>
      <Grid gap="6" minColumn="md">
        <Specimen caption={t('gallery.profileCard.caption')}>
          <Box surface="raised" radius="container" padding="4" border>
            <ProfileCard {...PROFILE} />
          </Box>
        </Specimen>
        <Specimen caption={t('gallery.toolbarSpecimen.caption')}>
          <Toolbar
            label={t('gallery.toolbarSpecimen.label')}
            groups={[
              {
                id: 'zoom',
                label: t('gallery.toolbarSpecimen.zoom'),
                items: [
                  {
                    id: 'in',
                    label: t('gallery.toolbarSpecimen.zoomIn'),
                    icon: 'zoomIn',
                    pressed: zoomed,
                    onClick: () => {
                      setZoomed(!zoomed);
                    },
                    shortcut: ZOOM_SHORTCUT,
                  },
                  { id: 'out', label: t('gallery.toolbarSpecimen.zoomOut'), icon: 'zoomOut', onClick: noop },
                ],
              },
              {
                id: 'edit',
                label: t('gallery.toolbarSpecimen.edit'),
                items: [
                  { id: 'copy', label: t('gallery.toolbarSpecimen.copy'), icon: 'copy', onClick: noop },
                  {
                    id: 'link',
                    label: t('gallery.toolbarSpecimen.link'),
                    icon: 'link',
                    pressed: linked,
                    onClick: () => {
                      setLinked(!linked);
                    },
                  },
                  {
                    id: 'regenerate',
                    label: t('gallery.toolbarSpecimen.regenerate'),
                    icon: 'regenerate',
                    onClick: noop,
                    disabled: true,
                  },
                ],
              },
            ]}
          />
        </Specimen>
      </Grid>
      <Specimen caption={t('gallery.breadcrumbs.caption')}>
        <Breadcrumbs
          items={[
            { id: 'files', label: t('gallery.breadcrumbs.files'), to: GALLERY },
            { id: 'projects', label: t('gallery.breadcrumbs.projects'), to: GALLERY },
            { id: 'launch', label: t('gallery.breadcrumbs.launch'), to: GALLERY },
            { id: 'assets', label: t('gallery.breadcrumbs.assets'), to: GALLERY },
            { id: 'hero', label: t('gallery.breadcrumbs.hero') },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.pagination.caption')}>
        <Stack gap="3">
          <Pagination page={page} pageCount={12} onPageChange={setPage} label={t('gallery.pagination.results')} />
          <Pagination page={compactPage} pageCount={12} onPageChange={setCompactPage} variant="compact" />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.stepper.caption')}>
        <Grid gap="6" minColumn="md">
          <Stepper label={t('gallery.stepper.label')} steps={STEPS} current={1} />
          <Stepper label={t('gallery.stepper.label')} steps={STEPS} current={2} orientation="vertical" />
        </Grid>
      </Specimen>
      <SplitSpecimen />
      <Specimen caption={t('gallery.overlaysNav.workbenchNav.caption')}>
        <Grid gap="6" minColumn="md">
          <WorkbenchNav
            label={t('gallery.overlaysNav.workbenchNav.label')}
            groups={WORKBENCH_GROUPS}
            currentId="prompts"
          />
          <WorkbenchNav label={t('gallery.overlaysNav.workbenchNav.label')} groups={WORKBENCH_GROUPS} layout="list" />
        </Grid>
      </Specimen>
      {/* @gen:specimens:overlays-navigation */}
    </GallerySection>
  );
}
