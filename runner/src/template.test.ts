import { describe, expect, it } from 'vitest';
import { buildCreateBody, type TemplateInput } from './template.ts';

const INPUT: TemplateInput = {
  name: 'cc-sbx-host-1-x',
  imageRef: `alpine@sha256:${'1'.repeat(64)}`,
  profile: { image: 'base', memoryBytes: 256 * 1024 * 1024, cpus: 1.5, pids: 128, tmpBytes: 64 * 1024 * 1024 },
  profileName: 'small',
  projectDir: '/srv/projects/org/o/p',
  uid: 1000,
  gid: 1000,
  labels: { 'cc.runner': 'atlas-1' },
  cpuCap: true,
  runtime: null,
  network: 'none',
};

describe('the fixed template', () => {
  it('drops every privilege and caps every resource', () => {
    const body = buildCreateBody(INPUT);
    expect(body.HostConfig).toMatchObject({
      CapDrop: ['ALL'],
      CapAdd: [],
      SecurityOpt: ['no-new-privileges'],
      Privileged: false,
      ReadonlyRootfs: true,
      PidsLimit: 128,
      Memory: 256 * 1024 * 1024,
      MemorySwap: 256 * 1024 * 1024,
      NanoCpus: 1_500_000_000,
      NetworkMode: 'none',
    });
    expect(body.User).toBe('1000:1000');
    expect(body.NetworkDisabled).toBe(true);
  });

  it('binds exactly the one folder through Mounts, never Binds (-v), with no relabel option', () => {
    const body = buildCreateBody(INPUT);
    expect('Binds' in body.HostConfig).toBe(false);
    expect(body.HostConfig.Mounts).toEqual([
      expect.objectContaining({ Type: 'bind', Source: '/srv/projects/org/o/p', Target: '/work' }),
    ]);
    expect(JSON.stringify(body)).not.toMatch(/:z|:Z|docker\.sock|podman\.sock|"Devices"|PidMode|"host"/);
  });

  it('sets no CPU quota when the engine cannot enforce one, and gVisor when it can', () => {
    expect('NanoCpus' in buildCreateBody({ ...INPUT, cpuCap: false }).HostConfig).toBe(false);
    expect(buildCreateBody({ ...INPUT, runtime: 'runsc' }).HostConfig.Runtime).toBe('runsc');
    expect('Runtime' in buildCreateBody(INPUT).HostConfig).toBe(false);
  });
});
