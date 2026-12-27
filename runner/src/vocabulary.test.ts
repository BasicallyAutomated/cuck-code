import { describe, expect, it } from 'vitest';
import { parseRequest } from './vocabulary.ts';

const PROJECT = {
  scope: 'org',
  ownerId: '6f1d3a52-6a0c-4f2e-9a43-0c8b3f5e2a11',
  projectId: '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d',
};
const LEASE = '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d';
const SANDBOX = 'a'.repeat(64);

describe('the closed vocabulary', () => {
  it('reads every operation it has', () => {
    expect(parseRequest({ op: 'info' })).toEqual({ op: 'info' });
    expect(
      parseRequest({ op: 'ensureSandbox', args: { project: PROJECT, profile: 'small', lease: LEASE } }),
    ).toMatchObject({
      op: 'ensureSandbox',
    });
    expect(parseRequest({ op: 'exec', args: { sandboxId: SANDBOX, argv: ['ls', '-la'] } })).toEqual({
      op: 'exec',
      sandboxId: SANDBOX,
      argv: ['ls', '-la'],
      cwd: '/work',
      timeoutSeconds: null,
    });
  });

  it.each([
    ['a privileged flag', { project: PROJECT, profile: 'small', lease: LEASE, privileged: true }],
    ['an image', { project: PROJECT, profile: 'small', lease: LEASE, image: 'alpine' }],
    ['a mount', { project: PROJECT, profile: 'small', lease: LEASE, mounts: ['/:/host'] }],
    ['raw HostConfig', { project: PROJECT, profile: 'small', lease: LEASE, HostConfig: { Privileged: true } }],
    ['a network mode', { project: PROJECT, profile: 'small', lease: LEASE, network: 'host' }],
  ])('refuses %s on ensureSandbox', (_label, args) => {
    expect(() => parseRequest({ op: 'ensureSandbox', args })).toThrow(/unknown field/);
  });

  it('refuses operations outside the vocabulary', () => {
    expect(() => parseRequest({ op: 'createContainer', args: {} })).toThrow(/expected one of/);
    expect(() => parseRequest({ op: 'info', extra: 1 })).toThrow(/unknown field/);
  });

  it.each([
    ['a dotted id', { ...PROJECT, projectId: '../../etc' }],
    ['an upper-case id', { ...PROJECT, projectId: PROJECT.projectId.toUpperCase() }],
    ['a server project with a real owner', { ...PROJECT, scope: 'server' }],
    ['an unknown scope', { ...PROJECT, scope: 'host' }],
  ])('refuses %s', (_label, project) => {
    expect(() => parseRequest({ op: 'ensureSandbox', args: { project, profile: 'small', lease: LEASE } })).toThrow();
  });

  it('takes container ids only, never names', () => {
    expect(() => parseRequest({ op: 'stop', args: { sandboxId: 'cc-postgres' } })).toThrow();
    expect(() => parseRequest({ op: 'stop', args: { sandboxId: SANDBOX.slice(0, 12) } })).toThrow();
  });

  it.each(['/etc', '/work/..', '/work/../etc', '/work/a/../../x', 'work', '/workx'])('refuses cwd %s', (cwd) => {
    expect(() => parseRequest({ op: 'exec', args: { sandboxId: SANDBOX, argv: ['true'], cwd } })).toThrow();
  });

  it('accepts cwd under /work', () => {
    expect(
      parseRequest({ op: 'exec', args: { sandboxId: SANDBOX, argv: ['true'], cwd: '/work/src/.hidden' } }),
    ).toMatchObject({
      cwd: '/work/src/.hidden',
    });
  });

  it('reads the terminal operations, and nothing more', () => {
    const PTY = '7c1d3a52-6a0c-4f2e-9a43-0c8b3f5e2a11';
    expect(parseRequest({ op: 'ptyOpen', args: { sandboxId: SANDBOX, cols: 80, rows: 24 } })).toEqual({
      op: 'ptyOpen',
      sandboxId: SANDBOX,
      cwd: '/work',
      cols: 80,
      rows: 24,
    });
    expect(parseRequest({ op: 'ptyInput', args: { ptyId: PTY, data: 'ls\r' } })).toEqual({
      op: 'ptyInput',
      ptyId: PTY,
      data: 'ls\r',
    });
    expect(parseRequest({ op: 'ptyResize', args: { ptyId: PTY, cols: 120, rows: 40 } })).toMatchObject({ cols: 120 });
    expect(parseRequest({ op: 'ptyClose', args: { ptyId: PTY } })).toEqual({ op: 'ptyClose', ptyId: PTY });
    // A shell, a user, an environment or a privileged flag has no field to go in.
    for (const extra of [{ shell: '/bin/bash' }, { user: 'root' }, { env: ['A=1'] }, { privileged: true }]) {
      expect(() => parseRequest({ op: 'ptyOpen', args: { sandboxId: SANDBOX, cols: 80, rows: 24, ...extra } })).toThrow(
        /unknown field/,
      );
    }
    expect(() =>
      parseRequest({ op: 'ptyOpen', args: { sandboxId: SANDBOX, cols: 80, rows: 24, cwd: '/etc' } }),
    ).toThrow();
    expect(() => parseRequest({ op: 'ptyInput', args: { ptyId: 'not-an-id', data: 'x' } })).toThrow();
    expect(() => parseRequest({ op: 'ptyInput', args: { ptyId: PTY, data: 'x'.repeat(64 * 1024 + 1) } })).toThrow();
    expect(() => parseRequest({ op: 'ptyResize', args: { ptyId: PTY, cols: 0, rows: 24 } })).toThrow();
  });
});
