/** Lists and scrolling (VirtualList with 1,000 rows, a keyboard-scrollable ScrollArea) and code/tables. */
import { useCallback, useMemo, useState } from 'react';
import { t } from '../../../copy/index.ts';
import {
  Badge,
  CodeBlock,
  Figure,
  FolderGrid,
  Inline,
  ItemCard,
  Kbd,
  ScrollArea,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Text,
  VersionList,
  VirtualList,
  useAnnounce,
} from '@cuckcode/ui';
import { longSample, shortSample } from '../code-sample.tsx';
import { useSampleImages } from '../sample-images.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import styles from '../gallery.module.css';

const noop = (): void => undefined;

interface Conversation {
  readonly id: string;
  readonly n: number;
  readonly messages: number;
}

const ROW_COUNT = 1000;
const SCROLL_LINES = 30;

function makeConversations(): Conversation[] {
  return Array.from({ length: ROW_COUNT }, (_, i) => ({
    id: `c${String(i + 1)}`,
    n: i + 1,
    messages: ((i * 7) % 90) + 1,
  }));
}

const getKey = (conversation: Conversation): string => conversation.id;

function renderConversation(conversation: Conversation, { selected }: { readonly selected: boolean }) {
  return (
    <Stack gap="0">
      <Text weight={selected ? 'semibold' : 'medium'} truncate>
        {t('gallery.lists.item', { n: conversation.n })}
      </Text>
      <Text size="xs" tone="muted">
        {t('gallery.lists.itemDetail', { count: conversation.messages })}
      </Text>
    </Stack>
  );
}

export function ListsSection() {
  const conversations = useMemo(() => makeConversations(), []);
  const [selected, setSelected] = useState<string | null>('c3');
  const announce = useAnnounce();
  const onActivate = useCallback(
    (conversation: Conversation) => {
      setSelected(conversation.id);
      announce(t('gallery.lists.activated', { n: conversation.n }));
    },
    [announce],
  );
  return (
    <GallerySection name="lists" title={t('gallery.sections.lists')}>
      <Stack gap="6">
        <Specimen caption={t('gallery.captions.virtualList')}>
          <div className={styles['list-frame']}>
            <VirtualList
              items={conversations}
              getKey={getKey}
              renderItem={renderConversation}
              label={t('gallery.lists.listLabel')}
              selectedKey={selected}
              onActivate={onActivate}
              estimateItemHeight={56}
            />
          </div>
        </Specimen>
        <Specimen caption={t('gallery.captions.scrollArea')}>
          <div className={styles['scroll-frame']}>
            <ScrollArea label={t('gallery.lists.scrollLabel')} focusable>
              <Stack gap="2" padding="3">
                {Array.from({ length: SCROLL_LINES }, (_, i) => (
                  <Text key={i} as="p" size="sm">
                    {t('gallery.lists.scrollLine', { n: i + 1 })}
                  </Text>
                ))}
              </Stack>
            </ScrollArea>
          </div>
        </Specimen>
        <Specimen caption={t('gallery.lists.itemCard.caption')}>
          <ItemCard
            layout="inline"
            variant="outline"
            icon="document"
            title={t('gallery.lists.itemCard.label')}
            headingLevel={null}
            subtitle={t('gallery.lists.itemCard.meta')}
            badges={<Badge tone="accent">{t('gallery.lists.itemCard.badge')}</Badge>}
            actions={[{ id: 'open', label: t('gallery.lists.itemCard.action'), onSelect: noop }]}
          />
        </Specimen>
        <Specimen caption={t('gallery.lists.versionList.caption')}>
          <VersionList
            label={t('gallery.lists.versionList.label')}
            current={3}
            onRestore={() => undefined}
            versions={[
              { version: 3, createdAt: daysAgo(1), author: 'user', restoredFrom: 1 },
              {
                version: 2,
                createdAt: daysAgo(2),
                author: 'assistant',
                summary: t('gallery.lists.versionList.summary'),
              },
              { version: 1, createdAt: daysAgo(4), author: 'assistant' },
            ]}
          />
        </Specimen>
        <Specimen caption={t('gallery.lists.figure.caption')}>
          <FigureDemo />
        </Specimen>
        <Specimen caption={t('gallery.lists.folderGrid.caption')}>
          <FolderGridDemo />
        </Specimen>
        {/* @gen:specimens:lists */}
      </Stack>
    </GallerySection>
  );
}

export function CodeSection() {
  const short = useMemo(() => shortSample(), []);
  const long = useMemo(() => longSample(60), []);
  const [steps, setSteps] = useState(0);
  return (
    <GallerySection name="code" title={t('gallery.sections.code')}>
      <Stack gap="6">
        <Specimen caption={t('gallery.captions.codeShort')}>
          <CodeBlock language={t('gallery.code.language')} code={short.code}>
            {short.highlighted}
          </CodeBlock>
        </Specimen>
        <Specimen caption={t('gallery.captions.codeLong')}>
          <CodeBlock code={long.code} collapsedLines={8} expandedSteps={steps} onExpandedStepsChange={setSteps}>
            {long.highlighted}
          </CodeBlock>
        </Specimen>
        <Specimen caption={t('gallery.captions.table')}>
          <Table label={t('gallery.code.tableLabel')}>
            <TableHead>
              <TableRow>
                <TableCell header>{t('gallery.code.tableAction')}</TableCell>
                <TableCell header>{t('gallery.code.tableShortcut')}</TableCell>
                <TableCell header>{t('gallery.code.tableScope')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              <TableRow>
                <TableCell header>{t('gallery.code.rowNewChat')}</TableCell>
                <TableCell>
                  <Kbd chord="Mod+Shift+O" />
                </TableCell>
                <TableCell>{t('gallery.code.scopeGlobal')}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell header>{t('gallery.code.rowSearch')}</TableCell>
                <TableCell>
                  <Kbd chord="Mod+K" />
                </TableCell>
                <TableCell>{t('gallery.code.scopeGlobal')}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell header>{t('gallery.code.rowSend')}</TableCell>
                <TableCell>
                  <Inline gap="1">
                    <Kbd chord="Enter" />
                  </Inline>
                </TableCell>
                <TableCell>{t('gallery.code.scopeComposer')}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </Specimen>
        {/* @gen:specimens:code */}
      </Stack>
    </GallerySection>
  );
}

/** Figure: a painted stand-in picture with its caption, and one still resolving (its shape). */
const GRID_FOLDERS = [
  { id: 'design', label: t('gallery.lists.folderGrid.design') },
  { id: 'archive', label: t('gallery.lists.folderGrid.archive') },
] as const;
const GRID_CARDS = [
  { id: 'website', label: t('gallery.lists.folderGrid.website') },
  { id: 'app', label: t('gallery.lists.folderGrid.app') },
  { id: 'docs', label: t('gallery.lists.folderGrid.docs') },
] as const;

/** Three cards and two folders: a mouse drag files a card in a folder (it leaves the grid, the folder counts it). */
function FolderGridDemo() {
  const announce = useAnnounce();
  const [placed, setPlaced] = useState<Readonly<Record<string, string>>>({});
  const countIn = (folderId: string): number => Object.values(placed).filter((id) => id === folderId).length;
  return (
    <FolderGrid
      label={t('gallery.lists.folderGrid.label')}
      targets={GRID_FOLDERS}
      items={GRID_CARDS.filter((card) => placed[card.id] === undefined)}
      renderTarget={(folder) => {
        const count = countIn(folder.id);
        return (
          <ItemCard
            as="div"
            variant="outline"
            icon="folder"
            title={folder.label}
            description={t(`gallery.lists.folderGrid.inFolder.${count === 1 ? 'one' : 'other'}`, { count })}
          />
        );
      }}
      renderItem={(card) => <ItemCard as="div" icon="routeCode" title={card.label} onOpen={noop} />}
      onMove={({ itemId, targetId }) => {
        setPlaced((before) => ({ ...before, [itemId]: targetId }));
        const item = GRID_CARDS.find((card) => card.id === itemId)?.label ?? '';
        const target = GRID_FOLDERS.find((folder) => folder.id === targetId)?.label ?? '';
        announce(t('gallery.lists.folderGrid.moved', { item, target }));
      }}
    />
  );
}

function FigureDemo() {
  const [picture = ''] = useSampleImages(1);
  return (
    <Inline gap="4" align="start">
      <Figure src={picture} alt={t('gallery.lists.figure.alt')} caption={t('gallery.lists.figure.label')} />
      <Figure src={null} alt={t('gallery.lists.figure.alt')} />
    </Inline>
  );
}

const DAY_MS = 86_400_000;
/** A time `days` before a fixed day (the gallery's screenshots never move). */
const daysAgo = (days: number): string => new Date(Date.UTC(2026, 9, 16, 9) - days * DAY_MS).toISOString();
