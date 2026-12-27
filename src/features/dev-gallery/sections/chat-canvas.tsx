/**
 * The "Chat canvas" gallery section, made by pnpm new:component --section chat-canvas: the card a reply carries for a
 * document it wrote or edited. Open says what it opened (the app opens the canvas beside the conversation).
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useState } from 'react';
import { paths } from '../../../app/route-paths.ts';
import { t } from '../../../copy/index.ts';
import { Stack, Text } from '@cuckcode/ui';
import { DocumentCard } from '@cuckcode/chat-ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';

function DocumentCards() {
  const [opened, setOpened] = useState<string | null>(null);
  const title = t('gallery.chatCanvas.documentCard.title');
  const longTitle = t('gallery.chatCanvas.documentCard.longTitle');
  return (
    <Stack gap="3">
      <DocumentCard
        title={title}
        action="created"
        summary={t('gallery.chatCanvas.documentCard.summary')}
        onOpen={() => {
          setOpened(title);
        }}
        link={{ to: paths.home(), label: t('gallery.chatCanvas.documentCard.link') }}
      />
      <DocumentCard
        title={title}
        action="edited"
        summary={t('gallery.chatCanvas.documentCard.editedSummary')}
        onOpen={() => {
          setOpened(title);
        }}
      />
      <DocumentCard
        title={longTitle}
        action="created"
        onOpen={() => {
          setOpened(longTitle);
        }}
      />
      <DocumentCard
        title=""
        action="edited"
        onOpen={() => {
          setOpened(t('ui.documentCard.untitled'));
        }}
      />
      {opened === null ? null : (
        <Text as="p" size="sm" tone="muted">
          {t('gallery.chatCanvas.documentCard.opened', { title: opened })}
        </Text>
      )}
    </Stack>
  );
}

export function ChatCanvasSection() {
  return (
    <GallerySection name="chat-canvas" title={t('gallery.chatCanvas.title')}>
      <Specimen caption={t('gallery.chatCanvas.documentCard.caption')}>
        <DocumentCards />
      </Specimen>
      {/* @gen:specimens:chat-canvas */}
    </GallerySection>
  );
}
