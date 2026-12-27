import { describe, expect, it } from 'vitest';
import {
  ENGINE_PAGE_BASE,
  ENGINE_PAGE_TOKEN,
  localEngineBase,
  localEngineBearer,
  localEnginePress,
} from '../../../src/api/worker/local-engine.ts';

const TOKEN = 'a1'.repeat(32);

describe('localEngineBase', () => {
  it('accepts plain http on 127.0.0.1 with a port and the 64-hex launch token', () => {
    expect(localEngineBase({ baseUrl: 'http://127.0.0.1:41234', token: TOKEN })).toBe('http://127.0.0.1:41234');
  });

  it('refuses anything that is not that exact shape', () => {
    for (const baseUrl of [
      'https://127.0.0.1:41234',
      'http://localhost:41234',
      'http://127.0.0.1',
      'http://127.0.0.1:0',
      'http://127.0.0.1:65536',
      'http://127.0.0.1:41234/v1',
      'http://user:pw@127.0.0.1:41234',
      'http://127.0.0.1:41234?x=1',
      'http://127.0.0.10:41234',
      `http://${['192', '168', '1', '10'].join('.')}:41234`,
      'http://evil.example:41234',
    ]) {
      expect(localEngineBase({ baseUrl, token: TOKEN }), baseUrl).toBeNull();
    }
  });

  it('refuses a token that is not the launcher’s 32 random bytes as hex', () => {
    for (const token of ['', 'short', 'A1'.repeat(32), `${TOKEN}0`, 'g'.repeat(64)]) {
      expect(localEngineBase({ baseUrl: 'http://127.0.0.1:41234', token })).toBeNull();
    }
  });
});

describe('localEngineBearer', () => {
  it('makes the launch token the bearer on loopback (there is no token pair and nothing to refresh, L.13)', () => {
    expect(localEngineBearer({ baseUrl: 'http://127.0.0.1:1', token: TOKEN })).toBe(TOKEN);
  });

  it('sends no bearer for a page the LAN gateway serves: its cookie lets it in, the gateway adds the token', () => {
    expect(localEngineBearer({ baseUrl: ENGINE_PAGE_BASE, token: ENGINE_PAGE_TOKEN })).toBeNull();
  });
});

describe('localEnginePress', () => {
  it('hands over the window’s press key only when it is one (32 random bytes as hex)', () => {
    const press = 'b2'.repeat(32);
    expect(localEnginePress({ baseUrl: 'http://127.0.0.1:1', token: TOKEN, press })).toBe(press);
    expect(localEnginePress({ baseUrl: 'http://127.0.0.1:1', token: TOKEN })).toBeNull();
    for (const bad of ['', 'short', 'B2'.repeat(32), `${press}0`]) {
      expect(localEnginePress({ baseUrl: 'http://127.0.0.1:1', token: TOKEN, press: bad }), bad).toBeNull();
    }
  });
});
