/**
 * The worker's SSH line (A6.1): the pinned host key is the only one `ssh` trusts, host / user / port cannot become
 * options, the credential never appears on the command line, and — run for real with OpenSSH's own ssh-agent and
 * ssh-add, against a stand-in `ssh` that reports what it was given — the key is offered from the throwaway agent
 * only, never written to disk, and the carrier is gone before `ssh` starts.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  CREDENTIAL_REFUSED_EXIT,
  keyscanCommand,
  parseHostKey,
  parseKeyscan,
  PIN_ALIAS,
  readSshOutcome,
  SSH_KEY_CARRIER,
  sshScript,
} from './ssh.ts';

const has = (program: string): boolean => spawnSync('sh', ['-c', `command -v ${program}`]).status === 0;
const OPENSSH = has('ssh-keygen') && has('ssh-agent') && has('ssh-add');
const dir = mkdtempSync(path.join(tmpdir(), 'cc47-ssh-'));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function keypair(name: string): { readonly secret: string; readonly pub: string } {
  const file = path.join(dir, name);
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', `cc47-${name}`, '-f', file]);
  return { secret: readFileSync(file, 'utf8'), pub: readFileSync(`${file}.pub`, 'utf8').trim() };
}

describe.skipIf(!OPENSSH || process.platform === 'win32')('the worker SSH line', () => {
  it('pins only a real key of its declared type', () => {
    const { pub } = keypair('host');
    const key = parseHostKey(`${['10', '0', '0', '1'].join('.')} ${pub}`);
    expect(key?.type).toBe('ssh-ed25519');
    const printed = execFileSync('ssh-keygen', ['-l', '-f', '-'], { input: pub, encoding: 'utf8' });
    expect(printed).toContain(key?.fingerprint ?? 'missing');
    // The blob says ssh-ed25519; claiming another type is not a key.
    expect(parseHostKey(pub.replace('ssh-ed25519', 'ecdsa-sha2-nistp256'))).toBeNull();
    expect(parseHostKey('ssh-ed25519 bm90IGEga2V5')).toBeNull();
    expect(parseKeyscan(`# comment\nhost ${pub}\nhost ${pub}\n`)).toHaveLength(1);
  });

  it('refuses a host, user or port that could become an option', () => {
    const { pub } = keypair('opt');
    const hostKey = parseHostKey(pub);
    if (hostKey === null) throw new Error('no key');
    const base = { host: 'router.lan', port: 22, user: 'admin', hostKey, command: 'uptime' };
    expect(() => sshScript({ ...base, host: '-oProxyCommand=touch /tmp/x' })).toThrow(RangeError);
    expect(() => sshScript({ ...base, user: '-oProxyCommand=x' })).toThrow(RangeError);
    expect(() => sshScript({ ...base, port: 0 })).toThrow(RangeError);
    expect(() => keyscanCommand('a b', 22)).toThrow(RangeError);
    const line = sshScript(base);
    expect(line).toContain('StrictHostKeyChecking=yes');
    expect(line).toContain(`HostKeyAlias=${PIN_ALIAS}`);
    expect(line).toContain('GlobalKnownHostsFile=/dev/null');
    expect(line).toContain('IdentitiesOnly=yes');
  });

  it('offers the delivered key from a throwaway agent, never from disk, with the carrier gone', () => {
    const { secret, pub: clientPub } = keypair('client');
    const { pub: hostPub } = keypair('target');
    const hostKey = parseHostKey(hostPub);
    if (hostKey === null) throw new Error('no key');
    const bin = path.join(dir, 'bin');
    const scratch = path.join(dir, 'tmp');
    execFileSync('mkdir', ['-p', bin, scratch]);
    // The stand-in ssh: what it was given, what the agent holds, whether the carrier survived, the known-hosts file.
    writeFileSync(
      path.join(bin, 'ssh'),
      [
        '#!/bin/sh',
        'echo "ARGS:$*"',
        'echo "AGENT:$(ssh-add -L)"',
        `echo "CARRIER:\${${SSH_KEY_CARRIER}:-unset}"`,
        'for a in "$@"; do case "$a" in UserKnownHostsFile=*) echo "KNOWN:$(cat "${a#UserKnownHostsFile=}")";; esac; done',
        'ls "$TMPDIR" | while read -r f; do cat "$TMPDIR/$f"; done | grep -q "OPENSSH PRIVATE KEY" && echo ONDISK',
        'exit 0',
      ].join('\n'),
    );
    chmodSync(path.join(bin, 'ssh'), 0o755);
    const script = sshScript({
      host: 'nas.lan',
      port: 2222,
      user: 'admin',
      hostKey,
      command: "zpool status; echo 'x'",
    });
    expect(script).not.toContain(secret.trim().split('\n')[1] ?? 'missing');
    const run = spawnSync('/bin/sh', ['-c', script], {
      encoding: 'utf8',
      env: { PATH: `${bin}:${process.env['PATH'] ?? ''}`, TMPDIR: scratch, [SSH_KEY_CARRIER]: secret },
    });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toContain(`AGENT:${clientPub.split(' ').slice(0, 2).join(' ')}`);
    expect(run.stdout).toContain('CARRIER:unset');
    expect(run.stdout).toContain(`KNOWN:${PIN_ALIAS} ${hostKey.type} ${hostKey.blob}`);
    expect(run.stdout).not.toContain('ONDISK');
    // The device's command arrives as one argument, its quoting intact.
    expect(run.stdout).toContain("-- nas.lan zpool status; echo 'x'");
    expect(run.stdout).not.toContain(secret.trim().split('\n')[1] ?? 'missing');
    // Nothing left behind in the command's temporary folder.
    expect(readdirSync(scratch).filter((file) => !file.startsWith('ssh-'))).toEqual([]);
  });

  it('refuses a credential that is not a private key, and reads ssh’s own failures', () => {
    const { pub } = keypair('refused');
    const hostKey = parseHostKey(pub);
    if (hostKey === null) throw new Error('no key');
    const run = spawnSync('/bin/sh', ['-c', sshScript({ host: 'h', port: 22, user: 'u', hostKey, command: 'x' })], {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '', [SSH_KEY_CARRIER]: 'not a key at all, but long enough' },
    });
    expect(run.status).toBe(CREDENTIAL_REFUSED_EXIT);
    expect(readSshOutcome({ exitCode: run.status, termination: 'exit', stderr: run.stderr }).kind).toBe(
      'credential_refused',
    );
    const changed =
      '@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@\nThe fingerprint for the ED25519 key sent by the ' +
      'remote host is\nSHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.\nHost key verification failed.';
    expect(readSshOutcome({ exitCode: 255, termination: 'exit', stderr: changed })).toEqual({
      kind: 'host_key_mismatch',
      presented: 'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    });
    expect(readSshOutcome({ exitCode: 255, termination: 'exit', stderr: 'Permission denied (publickey).' }).kind).toBe(
      'auth_failed',
    );
    // A device's own exit status is passed on, 255 included when ssh said nothing about itself.
    expect(readSshOutcome({ exitCode: 3, termination: 'exit', stderr: '' })).toEqual({ kind: 'exit', exitCode: 3 });
    expect(readSshOutcome({ exitCode: null, termination: 'cancelled', stderr: '' }).kind).toBe('stopped');
  });
});
