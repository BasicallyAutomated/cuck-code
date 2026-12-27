/**
 * The one chat's surface (one-chat step 15a, src/app/session-chat): a feature offers its session chat in its manifest,
 * the first enabled one's is the app's, none without an offer; the Code tab offers its projectless chat page, which a
 * host places (its back control, where its URL goes). Negative control: before this step manifests had no
 * `sessionChat`, the app derived none, and the projectless page always went back to the Code tab.
 */
import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { deriveFeatures } from '../../../src/app/features/derive.ts';
import { defineFeature, type FeatureManifest } from '../../../src/app/features/manifest.ts';
import { APP_FEATURES } from '../../../src/app/features/registry.ts';
import type { RouteId } from '../../../src/app/route-paths.ts';
import type { FeatureSessionChat } from '../../../src/app/session-chat/types.ts';
import { createInProcessApiClient } from '../../../src/api/index.ts';
import { t, type CopyText } from '../../../src/copy/index.ts';
import { ChatPage } from '../../../src/features/code/views/chats/ChatPage.tsx';
import { DEFAULT_SCENARIO } from '../../../src/mocks/scenario.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from './harness.tsx';

const Component = () => null;
const load = () => Promise.resolve({ Component });
const id = (name: string): RouteId => name as RouteId;
const pathOf = (route: RouteId): string => `/${route}`;

const offer = (tag: string): FeatureSessionChat => ({
  load: () => Promise.resolve({ SessionChat: Component }),
  projectSessionPath: (projectId, sessionId) => `/${tag}/${projectId}/${sessionId}`,
});
const tab = (name: string, sessionChat?: FeatureSessionChat): FeatureManifest =>
  defineFeature({
    id: id(name),
    routes: [{ id: id(name), titleKey: 'shell.routes.chat', load }],
    nav: { icon: 'newChat', titleKey: 'shell.routes.chat', navPriority: 50 },
    ...(sessionChat === undefined ? {} : { sessionChat }),
  });

describe('the one chat’s surface', () => {
  const registry = { alpha: tab('alpha'), beta: tab('beta', offer('b')), gamma: tab('gamma', offer('g')) };
  const derive = (enabled: readonly string[]) =>
    deriveFeatures(registry as unknown as Readonly<Record<RouteId, FeatureManifest>>, enabled.map(id), {
      devSurfaces: false,
      preferredDefault: id('alpha'),
      pathOf,
    });

  it('is the first enabled feature’s offer; none when no enabled feature offers one', () => {
    expect(derive(['alpha', 'gamma', 'beta']).sessionChat?.projectSessionPath('p', 's')).toBe('/g/p/s');
    expect(derive(['alpha', 'beta']).sessionChat?.projectSessionPath('p', 's')).toBe('/b/p/s');
    expect(derive(['alpha']).sessionChat).toBeNull();
  });

  it('the app’s is the Code tab’s: a project’s session opens in its project', () => {
    expect(APP_FEATURES.sessionChat?.projectSessionPath('p-9', 's-1')).toBe('/code?project=p-9&session=s-1');
  });

  it('a host places the projectless chat page: its back control is the host’s', async () => {
    const handle = createInProcessApiClient({
      scenario: DEFAULT_SCENARIO,
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    const chat = await handle.client.startProjectlessChat({});
    renderRoutes(
      [
        {
          path: '/',
          element: (
            <ChatPage
              sessionId={chat.id}
              host={{
                pathOf: (sessionId) => `/chat/${sessionId}`,
                back: { to: '/chat', label: 'Back to your chats' as CopyText },
                leftTo: '/chat',
              }}
            />
          ),
        },
      ],
      {
        services: createTestServices({ api: handle.client, apiHandle: handle }),
        layout: createFakeLayoutController('compact'),
      },
    );
    expect(await screen.findByRole('button', { name: 'Back to your chats' }, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByRole('button', { name: t('code.chats.back') })).toBeNull();
    cleanup();
    handle.dispose();
  });
});
