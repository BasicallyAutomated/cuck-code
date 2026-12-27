/**
 * The "Overlay playground" gallery section: the overlay kit live. A Popout whose preset, triggers, pinning, phone
 * behaviour and arrow are picked here (and a nested popout inside it, and one opened from code), a Popout menu, a
 * Modal whose dismiss mode is picked here, and every Modal preset through `useModal().open`, with the last answer
 * shown (two critical alerts at once show the queue: the second waits for the first).
 */
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import {
  Button,
  CheckboxGroup,
  Grid,
  Inline,
  Modal,
  Popout,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextField,
  useModal,
  usePopout,
  type PopoutPin,
  type PopoutPresetName,
  type PopoutTrigger,
  type ModalDismiss,
  type CopyText,
} from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';

type PlaygroundPreset = Extract<
  PopoutPresetName,
  'popover' | 'tooltip-rich' | 'info' | 'form' | 'preview' | 'from-tab' | 'from-rail' | 'ai-result' | 'coachmark'
>;

const PRESETS: readonly { readonly value: PlaygroundPreset; readonly label: () => CopyText }[] = [
  { value: 'info', label: () => t('gallery.overlayPlayground.popout.presets.info') },
  { value: 'popover', label: () => t('gallery.overlayPlayground.popout.presets.popover') },
  { value: 'tooltip-rich', label: () => t('gallery.overlayPlayground.popout.presets.tooltipRich') },
  { value: 'form', label: () => t('gallery.overlayPlayground.popout.presets.form') },
  { value: 'preview', label: () => t('gallery.overlayPlayground.popout.presets.preview') },
  { value: 'from-tab', label: () => t('gallery.overlayPlayground.popout.presets.fromTab') },
  { value: 'from-rail', label: () => t('gallery.overlayPlayground.popout.presets.fromRail') },
  { value: 'ai-result', label: () => t('gallery.overlayPlayground.popout.presets.aiResult') },
  { value: 'coachmark', label: () => t('gallery.overlayPlayground.popout.presets.coachmark') },
];

const TRIGGERS: readonly { readonly value: PopoutTrigger; readonly label: () => CopyText }[] = [
  { value: 'click', label: () => t('gallery.overlayPlayground.popout.triggerNames.click') },
  { value: 'hover', label: () => t('gallery.overlayPlayground.popout.triggerNames.hover') },
  { value: 'focus', label: () => t('gallery.overlayPlayground.popout.triggerNames.focus') },
  { value: 'long-press', label: () => t('gallery.overlayPlayground.popout.triggerNames.longPress') },
  { value: 'context', label: () => t('gallery.overlayPlayground.popout.triggerNames.context') },
  { value: 'manual', label: () => t('gallery.overlayPlayground.popout.triggerNames.manual') },
];

function PopoutPlayground() {
  const [preset, setPreset] = useState<PlaygroundPreset>('info');
  const [triggers, setTriggers] = useState<readonly PopoutTrigger[]>(['click']);
  const [pin, setPin] = useState<PopoutPin>('float-dock');
  const [phone, setPhone] = useState<'sheet' | 'popout'>('sheet');
  const [arrow, setArrow] = useState<'on' | 'off'>('on');
  const [name, setName] = useState('');
  const handle = usePopout();
  return (
    <Stack gap="4">
      <Grid gap="4" minColumn="sm">
        <Select
          label={t('gallery.overlayPlayground.popout.preset')}
          value={preset}
          options={PRESETS.map((option) => ({ value: option.value, label: option.label() }))}
          onChange={setPreset}
        />
        <Select
          label={t('gallery.overlayPlayground.popout.pin')}
          value={pin}
          options={[
            { value: 'none', label: t('gallery.overlayPlayground.popout.pins.none') },
            { value: 'float', label: t('gallery.overlayPlayground.popout.pins.float') },
            { value: 'dock', label: t('gallery.overlayPlayground.popout.pins.dock') },
            { value: 'float-dock', label: t('gallery.overlayPlayground.popout.pins.floatDock') },
          ]}
          onChange={setPin}
        />
        <SegmentedControl
          label={t('gallery.overlayPlayground.popout.phone')}
          value={phone}
          options={[
            { value: 'sheet', label: t('gallery.overlayPlayground.popout.phones.sheet') },
            { value: 'popout', label: t('gallery.overlayPlayground.popout.phones.popout') },
          ]}
          onChange={setPhone}
        />
        <SegmentedControl
          label={t('gallery.overlayPlayground.popout.arrow')}
          value={arrow}
          options={[
            { value: 'on', label: t('gallery.overlayPlayground.popout.arrows.on') },
            { value: 'off', label: t('gallery.overlayPlayground.popout.arrows.off') },
          ]}
          onChange={setArrow}
        />
      </Grid>
      <CheckboxGroup
        label={t('gallery.overlayPlayground.popout.triggers')}
        columns={2}
        groups={[
          { id: 'triggers', options: TRIGGERS.map((option) => ({ value: option.value, label: option.label() })) },
        ]}
        value={triggers}
        onChange={setTriggers}
      />
      <Inline gap="2" wrap>
        <Popout
          // A new preset or trigger set starts a fresh popout (its own state and position).
          key={`${preset}-${triggers.join(',')}`}
          preset={preset}
          config={{ triggers: triggers.length === 0 ? ['manual'] : triggers, pin, phone, arrow: arrow === 'on' }}
          trigger={<Button variant="secondary">{t('gallery.overlayPlayground.popout.trigger')}</Button>}
          handle={handle}
          label={t('gallery.overlayPlayground.popout.label')}
          title={t('gallery.overlayPlayground.popout.title')}
          footer={t('gallery.overlayPlayground.popout.footer')}
          actions={
            preset === 'form' ? (
              <Button
                variant="primary"
                onClick={() => {
                  handle.close();
                }}
              >
                {t('gallery.overlayPlayground.popout.save')}
              </Button>
            ) : undefined
          }
        >
          <Stack gap="2">
            <Text as="p">{t('gallery.overlayPlayground.popout.body')}</Text>
            {preset === 'form' ? (
              <TextField label={t('gallery.overlayPlayground.presets.formName')} value={name} onChange={setName} />
            ) : null}
            <Inline>
              <Popout
                preset="info"
                trigger={{ label: t('gallery.overlayPlayground.popout.nested') }}
                label={t('gallery.overlayPlayground.popout.nested')}
              >
                <Text as="p">{t('gallery.overlayPlayground.popout.nestedBody')}</Text>
              </Popout>
            </Inline>
          </Stack>
        </Popout>
        <Button
          variant="ghost"
          onClick={() => {
            handle.toggle();
          }}
        >
          {t('gallery.overlayPlayground.popout.openFromCode')}
        </Button>
      </Inline>
    </Stack>
  );
}

const noop = (): void => undefined;

function ModalPlayground() {
  const [dismiss, setDismiss] = useState<ModalDismiss>('any');
  const [open, setOpen] = useState(false);
  return (
    <Stack gap="4">
      <SegmentedControl
        label={t('gallery.overlayPlayground.modal.dismiss')}
        value={dismiss}
        options={[
          { value: 'any', label: t('gallery.overlayPlayground.modal.dismissModes.any') },
          { value: 'explicit', label: t('gallery.overlayPlayground.modal.dismissModes.explicit') },
          { value: 'required', label: t('gallery.overlayPlayground.modal.dismissModes.required') },
        ]}
        onChange={setDismiss}
      />
      <Inline>
        <Button
          onClick={() => {
            setOpen(true);
          }}
        >
          {t('gallery.overlayPlayground.modal.open')}
        </Button>
      </Inline>
      <Modal
        open={open}
        onOpenChange={setOpen}
        dismiss={dismiss}
        title={t('gallery.overlayPlayground.modal.title')}
        description={t('gallery.overlayPlayground.modal.description')}
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => {
                setOpen(false);
              }}
            >
              {t('gallery.overlayPlayground.modal.cancel')}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setOpen(false);
              }}
            >
              {t('gallery.overlayPlayground.modal.publish')}
            </Button>
          </>
        }
      />
    </Stack>
  );
}

function ModalPresets() {
  const modal = useModal();
  const [answer, setAnswer] = useState<string | null>(null);
  const show = (value: unknown): void => {
    setAnswer(JSON.stringify(value));
  };
  return (
    <Stack gap="3">
      <Inline gap="2" wrap>
        <Button
          variant="secondary"
          onClick={() => {
            void modal
              .open('decision', {
                title: t('gallery.overlayPlayground.presets.decisionTitle'),
                description: t('gallery.overlayPlayground.presets.decisionDescription'),
                choices: [
                  { value: 'local', label: t('gallery.overlayPlayground.presets.keepLocal') },
                  { value: 'sync', label: t('gallery.overlayPlayground.presets.sync') },
                ],
              })
              .then(show);
          }}
        >
          {t('gallery.overlayPlayground.presets.decision')}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            void modal
              .open('blocking-form', {
                title: t('gallery.overlayPlayground.presets.formTitle'),
                fields: [
                  {
                    key: 'name',
                    label: t('gallery.overlayPlayground.presets.formName'),
                    required: t('gallery.overlayPlayground.presets.formNameRequired'),
                  },
                ],
                submitLabel: t('gallery.overlayPlayground.presets.formSubmit'),
              })
              .then(show);
          }}
        >
          {t('gallery.overlayPlayground.presets.form')}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            void modal
              .open('critical-alert', {
                title: t('gallery.overlayPlayground.presets.alertTitle'),
                description: t('gallery.overlayPlayground.presets.alertDescription'),
              })
              .then(show);
          }}
        >
          {t('gallery.overlayPlayground.presets.alert')}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            void modal
              .open('terms', {
                title: t('gallery.overlayPlayground.presets.termsTitle'),
                document: <Text as="p">{t('gallery.overlayPlayground.presets.termsBody')}</Text>,
                agreeLabel: t('gallery.overlayPlayground.presets.termsAgree'),
              })
              .then(show);
          }}
        >
          {t('gallery.overlayPlayground.presets.terms')}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            // The gallery never keeps a password: only whether one was given.
            void modal.open('reauth', {}).then((value) => {
              show(value === null ? null : { password: '•' });
            });
          }}
        >
          {t('gallery.overlayPlayground.presets.reauth')}
        </Button>
        <Button
          variant="danger"
          onClick={() => {
            void modal
              .open('destructive-typed', {
                title: t('gallery.overlayPlayground.presets.typedTitle'),
                description: t('gallery.overlayPlayground.presets.typedDescription'),
                phrase: t('gallery.overlayPlayground.presets.typedPhrase'),
                fieldLabel: t('gallery.overlayPlayground.presets.typedField'),
                confirmLabel: t('gallery.overlayPlayground.presets.typedConfirm'),
              })
              .then(show);
          }}
        >
          {t('gallery.overlayPlayground.presets.typed')}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            const alert = (): void => {
              void modal
                .open('critical-alert', {
                  title: t('gallery.overlayPlayground.presets.alertTitle'),
                  description: t('gallery.overlayPlayground.presets.alertDescription'),
                })
                .then(show);
            };
            // Two at once: the second waits in the blocking queue until the first is acknowledged.
            alert();
            alert();
          }}
        >
          {t('gallery.overlayPlayground.presets.queue')}
        </Button>
      </Inline>
      <Text tone="muted" size="sm">
        {answer === null
          ? t('gallery.overlayPlayground.presets.none')
          : t('gallery.overlayPlayground.presets.result', { value: answer })}
      </Text>
    </Stack>
  );
}

export function OverlayPlaygroundSection() {
  return (
    <GallerySection name="overlay-playground" title={t('gallery.overlayPlayground.title')}>
      <Grid gap="6" minColumn="md">
        <Specimen caption={t('gallery.overlayPlayground.popout.caption')}>
          <PopoutPlayground />
        </Specimen>
        <Specimen caption={t('gallery.overlayPlayground.menu.caption')}>
          <Inline>
            <Popout
              preset="menu"
              trigger={{ label: t('gallery.overlayPlayground.menu.label'), icon: 'more' }}
              label={t('gallery.overlayPlayground.menu.label')}
              items={[
                { id: 'rename', label: t('gallery.overlayPlayground.menu.rename'), icon: 'edit', onSelect: noop },
                { id: 'archive', label: t('gallery.overlayPlayground.menu.archive'), icon: 'archive', onSelect: noop },
                { id: 'separator', separator: true },
                {
                  id: 'delete',
                  label: t('gallery.overlayPlayground.menu.delete'),
                  icon: 'trash',
                  onSelect: noop,
                  danger: true,
                },
              ]}
            />
          </Inline>
        </Specimen>
        <Specimen caption={t('gallery.overlayPlayground.modal.caption')}>
          <ModalPlayground />
        </Specimen>
        <Specimen caption={t('gallery.overlayPlayground.presets.caption')}>
          <ModalPresets />
        </Specimen>
        {/* @gen:specimens:overlay-playground */}
      </Grid>
    </GallerySection>
  );
}
