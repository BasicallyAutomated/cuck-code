/** Actions: Button variants × sizes × states, IconButton, and the composer's pill with its persistent send/stop action. */
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import { Button, ComposerAction, ComposerField, ComposerSendSlot, Grid, IconButton, Inline, Stack } from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';

export function ActionsSection() {
  const [pinned, setPinned] = useState(false);
  return (
    <GallerySection name="actions" title={t('gallery.sections.actions')}>
      <Grid gap="6" minColumn="md">
        <Specimen caption={t('gallery.captions.variants')}>
          <Inline gap="2" wrap>
            <Button variant="primary">{t('gallery.actions.primary')}</Button>
            <Button variant="secondary">{t('gallery.actions.secondary')}</Button>
            <Button variant="ghost">{t('gallery.actions.ghost')}</Button>
            <Button variant="danger">{t('gallery.actions.danger')}</Button>
          </Inline>
        </Specimen>
        <Specimen caption={t('gallery.captions.sizes')}>
          <Inline gap="2" wrap>
            <Button size="sm">{t('gallery.actions.small')}</Button>
            <Button size="md">{t('gallery.actions.medium')}</Button>
            <Button size="lg">{t('gallery.actions.large')}</Button>
          </Inline>
        </Specimen>
        <Specimen caption={t('gallery.captions.withIcon')}>
          <Inline gap="2" wrap>
            <Button variant="primary" icon="newChat">
              {t('gallery.actions.newChat')}
            </Button>
            <Button icon="arrowRight" iconPosition="end">
              {t('gallery.actions.next')}
            </Button>
          </Inline>
        </Specimen>
        <Specimen caption={t('gallery.captions.states')}>
          <Inline gap="2" wrap>
            <Button variant="primary" disabled>
              {t('gallery.actions.disabled')}
            </Button>
            <Button variant="primary" loading>
              {t('gallery.actions.loading')}
            </Button>
          </Inline>
        </Specimen>
        <Specimen caption={t('gallery.captions.longText')}>
          <Stack gap="2">
            <Button fullWidth>{t('gallery.actions.long')}</Button>
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.captions.iconOnly')}>
          <Inline gap="2" wrap>
            <IconButton icon="settings" label={t('gallery.actions.iconSettings')} size="sm" />
            <IconButton icon="search" label={t('gallery.actions.iconSearch')} />
            <IconButton icon="settings" label={t('gallery.actions.iconSettings')} variant="secondary" size="lg" />
            <IconButton icon="plus" label={t('gallery.actions.newChat')} variant="primary" />
            <IconButton
              icon="link"
              label={t('gallery.actions.iconPin')}
              pressed={pinned}
              onClick={() => {
                setPinned((value) => !value);
              }}
            />
            <IconButton icon="regenerate" label={t('gallery.actions.iconDisabled')} disabled />
            {/* Toggled AND disabled: muted, with a neutral "on" indicator — never the enabled accent fill. */}
            <IconButton icon="link" label={t('gallery.actions.iconPinnedDisabled')} pressed disabled />
          </Inline>
        </Specimen>
        {/* @gen:specimens:actions */}
      </Grid>
    </GallerySection>
  );
}

export function ComposerSection() {
  const [streaming, setStreaming] = useState(false);
  const [draft, setDraft] = useState('');
  const [steer, setSteer] = useState('');
  return (
    <GallerySection name="composer" title={t('gallery.sections.composer')}>
      <Stack gap="4">
        <ComposerField
          label={t('gallery.forms.messageLabel')}
          placeholder={t('gallery.forms.messagePlaceholder')}
          value={draft}
          onChange={setDraft}
          enterKeyHint="enter"
          actions={
            <ComposerAction
              mode={streaming ? 'stop' : 'send'}
              sendLabel={t('gallery.composer.send')}
              stopLabel={t('gallery.composer.stop')}
              sendShortcut="Enter"
              stopShortcut="Escape"
              disabled={!streaming && draft.trim() === ''}
              onSend={() => {
                setStreaming(true);
              }}
              onStop={() => {
                setStreaming(false);
              }}
            />
          }
        />
        <Inline gap="2">
          <Button
            size="sm"
            variant="ghost"
            icon={streaming ? 'stop' : 'send'}
            onClick={() => {
              setStreaming((value) => !value);
            }}
          >
            {t('gallery.composer.toggle')}
          </Button>
        </Inline>
      </Stack>
      <Specimen caption={t('gallery.composer.sendSlot')}>
        <ComposerField
          label={t('gallery.forms.messageLabel')}
          placeholder={t('gallery.forms.messagePlaceholder')}
          value={steer}
          onChange={setSteer}
          actions={
            <ComposerSendSlot
              running
              midTurn
              canSend={steer.trim() !== ''}
              sendLabel={t('gallery.composer.send')}
              stopLabel={t('gallery.composer.stop')}
              onSend={() => {
                setSteer('');
              }}
              onStop={() => undefined}
            />
          }
        />
      </Specimen>
      {/* @gen:specimens:composer */}
    </GallerySection>
  );
}
