import { describe, expect, it } from 'vitest';
import {
  APP_LINK_API_VERSION,
  APP_LINK_CAPABILITIES,
  APP_LINK_PAGE_TUNNEL_MAX_PER_LINK,
  APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW,
  agreedCapabilities,
  checkWorkerTunnelDownFrame,
  HOSTED_UI_REFUSALS,
  hostedPreviewRefusal,
  hostedUiRefusal,
  hostedUiUpgradeRefusal,
  isWorkerKind,
} from './index.ts';

const ID = 'wt_AAAAAAAAAAAAAAAAAAAAAA';

describe('hub API 2.8: the app’s own UI inside AutoHUB (the contract)', () => {
  it('arrived in 2.8, after hubCredentials, and a 2.7 peer agrees none of it', () => {
    expect(APP_LINK_API_VERSION).toBe('2.12');
    expect(APP_LINK_CAPABILITIES.indexOf('hostedUi')).toBe(APP_LINK_CAPABILITIES.indexOf('hubCredentials') + 1);
    const twoSeven = APP_LINK_CAPABILITIES.filter((cap) => cap !== 'hostedUi');
    expect(agreedCapabilities(APP_LINK_CAPABILITIES, twoSeven)).not.toContain('hostedUi');
    expect(agreedCapabilities(APP_LINK_CAPABILITIES, APP_LINK_CAPABILITIES)).toContain('hostedUi');
  });

  it('a page tunnel is the 2.4 open with kind page, and page is not a worker kind', () => {
    const open = {
      type: 'workerTunnel.open',
      tunnelId: ID,
      agentId: 'person-1',
      kind: 'page',
      window: APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW,
    };
    expect(checkWorkerTunnelDownFrame(open)).toEqual(open);
    expect(checkWorkerTunnelDownFrame({ ...open, kind: 'pages' })).toBeNull();
    expect(isWorkerKind('page')).toBe(false);
    expect(isWorkerKind('socket')).toBe(true);
    expect(isWorkerKind('transfer')).toBe(true);
    expect(APP_LINK_PAGE_TUNNEL_MAX_PER_LINK).toBeGreaterThanOrEqual(16);
  });

  it('lets the UI’s /v1 calls through, with a query', () => {
    for (const target of [
      '/v1/conversations',
      '/v1/code/projects/p1/files/a%20b.ts?ref=main',
      '/v1/code/projects/p1/tree/',
      '/v1/lanes',
      '/v1/app-links-are-not-the-link',
      '/v1/uploads/u1?offset=5242880',
    ]) {
      expect(hostedUiRefusal(target), target).toBeNull();
    }
  });

  it('refuses the engine’s control routes, in any case', () => {
    for (const target of [
      '/v1/lan',
      '/v1/lan/',
      '/v1/LAN?x=1',
      '/v1/app-link',
      '/v1/app-link/',
      '/v1/app-link/pair',
      '/v1/App-Link',
      '/v1/app-link/hub-cardsX',
      '/v1/app-link/status/hub-cards/x',
    ]) {
      expect(hostedUiRefusal(target), target).toBe('control');
    }
  });

  it('lets the person’s own hub cards through (a staged publish’s Publish press, 2026-11-26)', () => {
    for (const target of [
      '/v1/app-link/hub-cards/hub-publish-7ab38aa8',
      '/v1/app-link/hub-cards/publishes/7ab38aa8/decide',
      '/v1/app-link/hub-cards/approvals/a1/decide',
    ]) {
      expect(hostedUiRefusal(target), target).toBeNull();
    }
  });

  it('refuses everything outside /v1: the page files, previews, the gateway’s own routes', () => {
    for (const target of [
      '/',
      '/index.html',
      '/assets/x.js',
      '/p/abc/',
      '/pv/abc/x',
      '/__lan/login',
      '/v1',
      '/v1/',
      '/v2/x',
      '/v10/x',
    ]) {
      expect(hostedUiRefusal(target), target).toBe('outside-v1');
    }
  });

  it('refuses a path a proxy could read two ways', () => {
    for (const target of [
      '',
      'v1/x',
      '/v1/../v1/lan',
      '/v1/./lan',
      '/v1//lan',
      '/v1/%2e%2e/lan',
      '/v1/a%2Fb',
      '/v1/a%5cb',
      '/v1\\lan',
      '/v1/a%00',
      '/v1/a\u0000',
      '/v1/a\r\nx: y',
      '/v1/a?q=%00',
      '/v1/a#frag',
      '/v1/%E0%A4%A',
      `/v1/${'a'.repeat(5000)}`,
    ]) {
      expect(hostedUiRefusal(target), JSON.stringify(target)).toBe('malformed');
    }
  });

  it('an upgrade reaches the realtime socket only', () => {
    expect(hostedUiUpgradeRefusal('/v1/realtime')).toBeNull();
    expect(hostedUiUpgradeRefusal('/v1/realtime?resume=1')).toBeNull();
    expect(hostedUiUpgradeRefusal('/v1/conversations')).toBe('outside-v1');
    expect(hostedUiUpgradeRefusal('/v1/lan')).toBe('control');
    expect(hostedUiUpgradeRefusal('/v1/realtime/../lan')).toBe('malformed');
  });

  it('answers refusals with the app’s bare codes', () => {
    expect(HOSTED_UI_REFUSALS.control).toEqual({ status: 403, error: 'local-only' });
    expect(HOSTED_UI_REFUSALS['outside-v1'].status).toBe(404);
    expect(HOSTED_UI_REFUSALS.malformed.status).toBe(400);
  });
});

describe('hub API 2.10: previews inside AutoHUB (the contract)', () => {
  const CAP = `${'e'.repeat(160)}.${'s'.repeat(43)}`;
  const ID = '0b3a8c8e-4c1f-4a6e-9a43-1d2f3e4a5b6c';

  it('arrived in 2.10, after sshOutputStream, and a 2.9 peer agrees none of it', () => {
    expect(APP_LINK_API_VERSION).toBe('2.12');
    expect(APP_LINK_CAPABILITIES.indexOf('hostedPreviews')).toBe(APP_LINK_CAPABILITIES.indexOf('sshOutputStream') + 1);
    const twoNine = APP_LINK_CAPABILITIES.filter((cap) => cap !== 'hostedPreviews');
    expect(agreedCapabilities(APP_LINK_CAPABILITIES, twoNine)).not.toContain('hostedPreviews');
  });

  it('lets a GET or HEAD of a preview capability path through', () => {
    for (const target of [
      `/pf/${ID}/c/${CAP}/`,
      `/pf/${ID}/c/${CAP}/index.html`,
      `/pf/${ID}/c/${CAP}/css/site.css?cuck=1764400000000`,
      `/pf/${ID}/c/${CAP}/a%20b/page.html`,
      `/pv/${ID}/c/${CAP}/src/main.js`,
      `/p/${ID}/c/${CAP}/assets/game.wasm`,
    ]) {
      expect(hostedPreviewRefusal('GET', target), target).toBeNull();
      expect(hostedPreviewRefusal('head', target), target).toBeNull();
    }
  });

  it('never a write, the storage save included (the hub serves previews read-only)', () => {
    for (const method of ['PUT', 'POST', 'DELETE', 'PATCH', 'OPTIONS']) {
      expect(hostedPreviewRefusal(method, `/pf/${ID}/c/${CAP}/__cc/storage`), method).toBe('control');
    }
  });

  it('only a capability path: no entry page, no other route, no /v1', () => {
    for (const target of [
      `/pf/${ID}/`,
      `/pv/${ID}/`,
      `/pf/${ID}/c/${CAP}`,
      `/pf/${ID}/x/${CAP}/index.html`,
      `/px/${ID}/c/${CAP}/index.html`,
      `/pf/a.b/c/${CAP}/index.html`,
      '/v1/conversations',
      '/index.html',
      '/assets/app.js',
    ]) {
      expect(hostedPreviewRefusal('GET', target), target).toBe('outside-v1');
    }
  });

  it('refuses a path a proxy could read two ways, as the UI’s rule does', () => {
    for (const target of [
      `/pf/${ID}/c/${CAP}/../../v1/lan`,
      `/pf/${ID}/c/${CAP}/a/%2e%2e/x`,
      `/pf/${ID}/c/${CAP}/a%2Fb`,
      `/pf/${ID}/c/${CAP}//x`,
      `/pf/${ID}/c/${CAP}/a\\b`,
      `/pf/${ID}/c/${CAP}/a#frag`,
      `/pf/${ID}/c/${CAP}/a%00`,
    ]) {
      expect(hostedPreviewRefusal('GET', target), JSON.stringify(target)).toBe('malformed');
    }
  });

  it('the UI’s rule still keeps previews out (a preview never rides the /v1 road)', () => {
    expect(hostedUiRefusal(`/pf/${ID}/c/${CAP}/index.html`)).toBe('outside-v1');
  });
});
