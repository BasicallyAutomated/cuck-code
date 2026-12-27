/**
 * The one-line composer as a sample (A2.40, UI-SPEC § 6): Add (a menu), the text, the one options menu (ComposerMenu:
 * the model, effort, web search, memory, connectors, knowledge, voice) and Send. The gallery's specimen and the kit's
 * browser test (packages/chat-ui/src/ComposerMenu/ComposerMenu.browser.test.tsx) both draw it.
 */
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import { ComposerAction, ComposerField, Menu } from '@cuckcode/ui';
import { ComposerMenu, type ComposerMenuItem } from '@cuckcode/chat-ui';

const EFFORTS = ['low', 'medium', 'high', 'max'] as const;

export function ComposerSample({ defaultOpen = false }: { readonly defaultOpen?: boolean }) {
  const [draft, setDraft] = useState('');
  const [open, setOpen] = useState(defaultOpen);
  const [model, setModel] = useState('swift');
  const [effort, setEffort] = useState<string>('medium');
  const [web, setWeb] = useState(true);
  const [memory, setMemory] = useState(true);
  const [github, setGithub] = useState(true);
  const sections: (readonly ComposerMenuItem[])[] = [
    [
      {
        kind: 'choice',
        id: 'model',
        label: t('gallery.assistantParts.modelLabel'),
        value: model,
        options: [
          {
            value: 'swift',
            label: t('gallery.assistantParts.models.swift'),
            description: t('gallery.assistantParts.models.swiftDescription'),
          },
          {
            value: 'glide',
            label: t('gallery.assistantParts.models.glide'),
            description: t('gallery.assistantParts.models.glideDescription'),
          },
          {
            value: 'soar',
            label: t('gallery.assistantParts.models.soar'),
            description: t('gallery.assistantParts.models.soarDescription'),
            disabledReason: t('gallery.assistantParts.models.soarReason'),
          },
        ],
        onChange: setModel,
      },
      {
        kind: 'segmented',
        id: 'effort',
        label: t('gallery.assistantParts.composer.effort'),
        value: effort,
        options: EFFORTS.map((value) => ({ value, label: t(`gallery.assistantParts.composer.efforts.${value}`) })),
        onChange: setEffort,
      },
    ],
    [
      {
        kind: 'switch',
        id: 'web',
        label: t('gallery.assistantParts.composer.webSearch'),
        checked: web,
        onChange: setWeb,
      },
      {
        kind: 'switch',
        id: 'memory',
        label: t('gallery.assistantParts.composer.memory'),
        checked: memory,
        onChange: setMemory,
      },
      {
        kind: 'group',
        id: 'connectors',
        label: t('gallery.assistantParts.composer.connectors'),
        ...(github ? { summary: t('gallery.assistantParts.composer.onCount', { count: 1 }) } : {}),
        items: [
          {
            kind: 'switch',
            id: 'github',
            label: t('gallery.assistantParts.composer.github'),
            checked: github,
            onChange: setGithub,
          },
          {
            kind: 'switch',
            id: 'linear',
            label: t('gallery.assistantParts.composer.linear'),
            checked: false,
            onChange: () => undefined,
            disabledReason: t('gallery.assistantParts.composer.linearOff'),
          },
        ],
      },
      {
        kind: 'group',
        id: 'knowledge',
        label: t('gallery.assistantParts.composer.knowledge'),
        items: [],
        empty: t('gallery.assistantParts.composer.knowledgeEmpty'),
      },
    ],
    [
      {
        kind: 'action',
        id: 'voice',
        label: t('gallery.assistantParts.composer.voice'),
        icon: 'voiceMode',
        onSelect: () => undefined,
      },
    ],
  ];
  return (
    <ComposerField
      label={t('gallery.forms.messageLabel')}
      placeholder={t('gallery.forms.messagePlaceholder')}
      value={draft}
      onChange={setDraft}
      leading={
        <Menu
          label={t('gallery.assistantParts.composer.add')}
          icon="plus"
          items={[
            {
              id: 'files',
              label: t('gallery.assistantParts.composer.addFiles'),
              icon: 'attach',
              onSelect: () => undefined,
            },
            {
              id: 'photo',
              label: t('gallery.assistantParts.composer.addPhoto'),
              icon: 'camera',
              onSelect: () => undefined,
            },
          ]}
        />
      }
      actions={
        <>
          <ComposerMenu
            sections={sections}
            modelName={
              model === 'glide' ? t('gallery.assistantParts.models.glide') : t('gallery.assistantParts.models.swift')
            }
            changed={model !== 'swift' || effort !== 'medium' || !web}
            context={{ usedTokens: 24_000, contextWindow: 200_000 }}
            open={open}
            onOpenChange={setOpen}
          />
          <ComposerAction
            mode="send"
            sendLabel={t('gallery.composer.send')}
            stopLabel={t('gallery.composer.stop')}
            disabled={draft.trim() === ''}
            onSend={() => {
              setDraft('');
            }}
            onStop={() => undefined}
          />
        </>
      }
    />
  );
}
