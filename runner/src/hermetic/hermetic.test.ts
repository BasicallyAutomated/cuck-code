/**
 * A3.29's pure parts: which spawns are openers, what environment a run gets, how breaches are read back and folded,
 * what the file and network guards allow, and the namespace's mount order. The end-to-end proof (planted tests
 * through the real test path, with mutants) is scripts/verify/hermetic-runs.ts.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { describeBreach, fold, parseLine } from './breaches.ts';
import { hermeticEnv, runLayout, STRIPPED_EXAMPLES } from './env.ts';
import { judge } from './guard/fs.ts';
import { hostAllowed } from './guard/net.ts';
import type { GuardConfig } from './guard/state.ts';
import { bwrapArgs } from './isolation.ts';
import { openerTarget } from './openers.ts';
import { CONTROL, type Breach } from './types.ts';

describe('openerTarget', () => {
  it('names the openers, by name, path, shell line and Windows built-in', () => {
    expect(openerTarget('xdg-open', ['https://a.example'])).toBe('xdg-open https://a.example');
    expect(openerTarget('/usr/bin/xdg-open', ['x'])).toBe('xdg-open x');
    expect(openerTarget('open https://a.example', [], true)).toBe('open https://a.example');
    expect(openerTarget('sh', ['-c', 'BROWSER=x exec xdg-open https://a'])).toContain('xdg-open');
    expect(openerTarget('rundll32', ['url.dll,FileProtocolHandler', 'https://a'])).not.toBeNull();
    expect(openerTarget('cmd', ['/c', 'start', 'https://a'])).not.toBeNull();
    expect(openerTarget('powershell', ['-Command', 'Start-Process https://a'])).not.toBeNull();
  });
  it('lets everything else through (negative control)', () => {
    expect(openerTarget('git', ['status'])).toBeNull();
    expect(openerTarget('node', ['-e', 'open()'])).toBeNull();
    expect(openerTarget('rundll32', ['printui.dll'])).toBeNull();
    expect(openerTarget('sh', ['-c', 'echo open'])).toBeNull();
  });
});

describe('hermeticEnv', () => {
  const layout = runLayout('/runs/r1');
  const parent: NodeJS.ProcessEnv = {
    PATH: '/usr/bin',
    LANG: 'es_ES.UTF-8',
    HOME: '/home/someone',
    DISPLAY: ':0',
    WAYLAND_DISPLAY: 'wayland-0',
    BROWSER: 'firefox',
    SSH_AUTH_SOCK: '/run/agent',
    GITHUB_TOKEN: 'ghp_x',
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/bus',
    NODE_OPTIONS: '--require /evil.js --max-old-space-size=4096',
    [CONTROL.log]: '/somewhere/else',
  };
  const env = hermeticEnv(parent, {
    layout,
    realHome: '/home/someone',
    roots: ['/work'],
    readable: [],
    hosts: [],
    preload: '/r/preload.ts',
  });
  it('leaves every desktop, agent and credential variable behind', () => {
    for (const name of STRIPPED_EXAMPLES) {
      if (name !== 'BROWSER') expect(env[name], name).toBeUndefined();
    }
    expect(env['BROWSER']).toBe(path.join(layout.shims, process.platform === 'win32' ? 'xdg-open.cmd' : 'xdg-open'));
    expect(env['LANG']).toBe('es_ES.UTF-8');
  });
  it('points the home, temp and XDG folders into the run, and the shims first on PATH', () => {
    for (const name of ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'TMPDIR']) {
      expect(env[name]?.startsWith(layout.runDir), name).toBe(true);
    }
    expect(env['PATH']?.split(path.delimiter)[0]).toBe(layout.shims);
    expect(env[CONTROL.log]).toBe(layout.log);
  });
  it('keeps only the memory flags of the parent NODE_OPTIONS, after its own guard', () => {
    expect(env['NODE_OPTIONS']).toBe(`--import=${pathToFileURL('/r/preload.ts').href} --max-old-space-size=4096`);
  });
});

describe('reading breaches back', () => {
  it('reads the guard and the shim forms, and skips a torn line', () => {
    const guard = parseLine(JSON.stringify({ kind: 'network', target: 'x.example:80', test: 's › t', file: null }));
    expect(guard).toEqual({ kind: 'network', target: 'x.example:80', test: 's › t', file: null, source: 'process' });
    const shim = parseLine('shim\tbrowser\ts › t\t/f.test.ts\txdg-open https://a ');
    expect(shim).toEqual({
      kind: 'browser',
      target: 'xdg-open https://a',
      test: 's › t',
      file: '/f.test.ts',
      source: 'shim',
    });
    expect(parseLine('{"kind":"network","tar')).toBeNull();
    expect(parseLine(JSON.stringify({ kind: 'nonsense', target: 'x' }))).toBeNull();
  });
  it('folds repeats and says each in a sentence, in each language', () => {
    const one: Breach = { kind: 'home-write', target: '/h/.x', test: 'a', file: null, source: 'process' };
    expect(fold([one, one, { ...one, test: 'b' }])).toHaveLength(2);
    expect(describeBreach(one)).toBe('a: tried to write to the real home directory (/h/.x)');
    expect(describeBreach(one, 'es')).toContain('carpeta personal real');
    expect(describeBreach(one, 'pt')).toContain('pasta pessoal real');
    expect(describeBreach({ ...one, test: null })).toContain('no test could be named');
  });
});

// The guards' paths are POSIX here; Windows paths go through the same `within` (case-insensitive) in the verify.
describe.skipIf(process.platform === 'win32')('the guards', () => {
  const config: GuardConfig = {
    log: '/runs/r1/breaches.jsonl',
    roots: ['/home/p/work', '/runs/r1'],
    readable: ['/home/p/.nvm'],
    realHome: '/home/p',
    hosts: ['api.example.com', '*.cdn.example.com'],
    proxy: '127.0.0.1:4000',
  };
  it('refuses writes outside the roots and reads of the home dotfiles, and allows the rest', () => {
    expect(judge(config, '/home/p/work/out.txt', 'write')).toBeNull();
    expect(judge(config, '/runs/r1/home/.npmrc', 'write')).toBeNull();
    expect(judge(config, '/dev/null', 'write')).toBeNull();
    expect(judge(config, '/home/p/.config/app.json', 'write')).toBe('home-write');
    expect(judge(config, '/etc/hosts', 'write')).toBe('write');
    expect(judge(config, '/home/p/.ssh/id_ed25519', 'read')).toBe('home-read');
    expect(judge(config, '/home/p/.nvm/versions/node/bin/node', 'read')).toBeNull();
    expect(judge(config, '/home/p/package.json', 'read')).toBeNull();
    expect(judge(config, '/etc/hosts', 'read')).toBeNull();
  });
  it('lets loopback, the proxy and declared hosts through, and nothing else (default: none)', () => {
    expect(hostAllowed(config, '127.0.0.1', 5432)).toBe(true);
    expect(hostAllowed(config, 'localhost', 80)).toBe(true);
    expect(hostAllowed(config, 'api.example.com', 443)).toBe(true);
    expect(hostAllowed(config, 'img.cdn.example.com', 443)).toBe(true);
    expect(hostAllowed(config, 'example.com', 443)).toBe(false);
    expect(hostAllowed(config, 'api.example.com', 8443)).toBe(false);
    expect(hostAllowed({ ...config, hosts: [] }, 'api.example.com', 443)).toBe(false);
  });
});

describe('the namespace', () => {
  it('hides the home before binding the cwd and Node back inside it', () => {
    const args = bwrapArgs({
      realHome: '/home/p',
      trap: '/runs/r1/home-trap',
      tmp: '/runs/r1/tmp',
      writable: ['/home/p/work', '/runs/r1'],
      readable: ['/home/p/.nvm'],
    });
    const at = (target: string) => args.lastIndexOf(target);
    expect(args.slice(0, 2)).toEqual(['--die-with-parent', '--unshare-net']);
    expect(at('/home/p')).toBeLessThan(at('/home/p/work'));
    expect(at('/home/p')).toBeLessThan(at('/home/p/.nvm'));
    expect(args[args.indexOf('/runs/r1/home-trap') + 1]).toBe('/home/p');
  });
});
