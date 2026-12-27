/**
 * The AppCodeFrame specimen of the "Apps" section: a sample code app (../sample-code-app.html, a counter) in its
 * sandbox, its bridge storage an in-memory map. On the dev server it runs (`srcdoc`); a CSP-enforcing build (the e2e
 * build) shows the frame's "can't run here" notice instead, as production does without a user-content origin.
 */
import { useMemo } from 'react';
import type { CodeAppDocument } from '../../../api/contract/index.ts';
import { t } from '../../../copy/index.ts';
import { AppCodeFrame, type AppBridgeHandlers } from '@cuckcode/ui';
import html from '../sample-code-app.html?raw';

const COUNTER: CodeAppDocument = {
  schemaVersion: 1,
  kind: 'code',
  html,
  permissions: { storage: true, ai: false, fetchOrigins: [] },
};

export function CodeFrameSpecimen() {
  const handlers = useMemo<AppBridgeHandlers>(() => {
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
      ask: () => Promise.reject(new Error('not declared')),
      fetchUrl: () => Promise.reject(new Error('not declared')),
    };
  }, []);
  return <AppCodeFrame document={COUNTER} title={t('gallery.apps.appCodeFrame.label')} handlers={handlers} />;
}
