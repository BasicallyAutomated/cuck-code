/**
 * The "Plugins" gallery section (Wave 6C): the apps sandbox's generic frame (SandboxFrame, with a bridge that answers
 * nothing) and a plugin in it (PluginFrame: the Quick note sample plugin's panel, its storage an in-memory map). On the
 * dev server they run (`srcdoc`); a CSP-enforcing build (the e2e build) shows the frames' "can't run here" notice, as
 * production does without a user-content origin.
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useMemo } from 'react';
import { t } from '../../../copy/index.ts';
import { QUICK_NOTE_MANIFEST, QUICK_NOTE_SOURCE } from '../../../mocks/integrations.mock.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import { PluginFrame, SandboxFrame, type PluginBridgeHandlers } from '@cuckcode/ui';

/** The SandboxFrame specimen's content: one paragraph of catalog text. */
const SAMPLE_HTML = ['<p>', t('gallery.plugins.sandboxFrame.html'), '</p>'].join('');

function PluginSpecimen() {
  const handlers = useMemo<PluginBridgeHandlers>(() => {
    const storage = new Map<string, string>();
    return {
      storageGet: (key) => Promise.resolve(storage.get(key) ?? null),
      storageSet: (key, value) => {
        storage.set(key, value);
        return Promise.resolve();
      },
      storageRemove: (key) => {
        storage.delete(key);
        return Promise.resolve();
      },
      storageKeys: () => Promise.resolve([...storage.keys()]),
      notify: () => undefined,
      openPanel: () => undefined,
      insertIntoComposer: () => Promise.resolve(false),
      conversation: () => null,
    };
  }, []);
  return (
    <PluginFrame
      manifest={QUICK_NOTE_MANIFEST}
      source={QUICK_NOTE_SOURCE}
      handlers={handlers}
      title={t('gallery.plugins.pluginFrame.label')}
      view={{ kind: 'panel', id: 'note' }}
    />
  );
}

export function PluginsSection() {
  return (
    <GallerySection name="plugins" title={t('gallery.plugins.title')}>
      <Specimen caption={t('gallery.plugins.sandboxFrame.caption')}>
        <SandboxFrame html={SAMPLE_HTML} title={t('gallery.plugins.sandboxFrame.label')} onMessage={() => null} />
      </Specimen>
      <Specimen caption={t('gallery.plugins.pluginFrame.caption')}>
        <PluginSpecimen />
      </Specimen>
      {/* @gen:specimens:plugins */}
    </GallerySection>
  );
}
