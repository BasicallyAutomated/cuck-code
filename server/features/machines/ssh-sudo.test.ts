/**
 * sudo on the person's own SSH machine at Full (2026-12-10, through the buildbox session). Every SSH command path took the default deny list, which starts with sudo, su,
 * doas and pkexec, and deny beats allow, so no setting could lift it, against the gate's own design (the reviewer's
 * rootReason screens sudo on the person's own Full machine instead of refusing it). On a machine the person OWNS and
 * holds at Full the four leave the deny list; every destructive pattern stays; below Full, or on a machine that is not
 * theirs, sudo is refused as before. Both paths use this one decision (./service.ts › #openSsh: a session placed on
 * the machine and a run_on_machine lease).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CommandPolicy } from '../../../packages/tool-host/src/policy/commands.ts';
import { sshCommandPolicy } from './service.ts';

describe('sudo on an SSH machine', () => {
  const project = new CommandPolicy({ deny: [...new CommandPolicy().denyPatterns, 'curl:*'], allow: ['npm test'] });

  it('runs on the person’s own machine at Full; every destructive pattern and the project’s own rules stay', () => {
    const policy = sshCommandPolicy({ level: 'full', owned: true }, project);
    expect(policy.denied('sudo -n true')).toBe(false);
    expect(policy.denied('sudo systemctl restart nvidia-persistenced')).toBe(false);
    expect(policy.denied('su - root')).toBe(false);
    expect(policy.denied('rm -rf /')).toBe(true);
    expect(policy.denied('sudo rm -rf /')).toBe(true);
    expect(policy.denied('mkfs.ext4 /dev/sda1')).toBe(true);
    expect(policy.denied('curl https://example.invalid')).toBe(true);
    expect(policy.allowed('npm test')).toBe(true);
    // A lease without the project's rules (run_on_machine) gets the defaults without the four.
    expect(sshCommandPolicy({ level: 'full', owned: true }).denied('sudo -n true')).toBe(false);
    expect(sshCommandPolicy({ level: 'full', owned: true }).denied('rm -rf ~')).toBe(true);
  });

  it('is still refused at Direct, and on a Full machine that is not the person’s own (negative controls)', () => {
    expect(sshCommandPolicy({ level: 'direct', owned: true }, project).denied('sudo -n true')).toBe(true);
    expect(sshCommandPolicy({ level: 'direct', owned: true }).denied('sudo -n true')).toBe(true);
    expect(sshCommandPolicy({ level: 'full', owned: false }).denied('sudo -n true')).toBe(true);
    expect(sshCommandPolicy({ level: 'sandbox', owned: true }).denied('doas reboot')).toBe(true);
  });

  it('sees through the wrapper: a destructive command behind sudo, doas, pkexec or su -c is still refused', () => {
    const policy = sshCommandPolicy({ level: 'full', owned: true });
    expect(policy.denied('sudo -u root rm -rf /')).toBe(true);
    expect(policy.denied('sudo -E -- mkfs.ext4 /dev/sdb')).toBe(true);
    expect(policy.denied('su - root -c "rm -rf /"')).toBe(true);
    expect(policy.denied('doas sudo rm -rf ~')).toBe(true);
    expect(policy.denied('apt update && sudo rm -rf /*')).toBe(true);
    const destructive = ['rm -rf /', 'rm -rf /*', 'rm -fr ~', 'mkfs.ext4 /dev/sda'] as const;
    const wrappers = ['sudo', 'sudo -n', 'sudo -u root', 'doas', 'pkexec', 'sudo -E --'] as const;
    fc.assert(
      fc.property(
        fc.constantFrom(...destructive),
        fc.array(fc.constantFrom(...wrappers), { minLength: 1, maxLength: 3 }),
        (command, chain) => {
          expect(policy.denied(`${chain.join(' ')} ${command}`)).toBe(true);
        },
      ),
    );
  });
});
