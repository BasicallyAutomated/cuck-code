import { describe, expect, it } from 'vitest';
import { detectCapabilities } from './capabilities.ts';

describe('engine capabilities', () => {
  it('reads atlas’s rootful Docker', () => {
    const caps = detectCapabilities(
      {
        ServerVersion: '29.9.3',
        SecurityOptions: ['name=seccomp,profile=builtin', 'name=cgroupns'],
        Runtimes: { 'io.containerd.runc.v2': {}, nvidia: {}, runc: {} },
        DefaultRuntime: 'runc',
        CPUCfsQuota: true,
        MemTotal: 128 * 2 ** 30,
        NCPU: 64,
      },
      { Components: [{ Name: 'Engine', Version: '29.9.3' }] },
    );
    expect(caps).toMatchObject({
      engine: 'docker',
      mode: 'rootful',
      runtime: 'runc',
      gvisor: false,
      cpuCap: true,
      cores: 64,
    });
    expect(caps.notes.join(' ')).toMatch(/Rootful engine/);
  });

  it('reads rootless Podman without a cpu controller, and says there is no CPU cap', () => {
    const caps = detectCapabilities(
      {
        ServerVersion: '5.8.2',
        SecurityOptions: ['name=seccomp,profile=default', 'name=rootless', 'name=selinux'],
        CpuCfsQuota: false,
      },
      { Components: [{ Name: 'Podman Engine', Version: '5.8.2' }] },
    );
    expect(caps).toMatchObject({ engine: 'podman', mode: 'rootless', cpuCap: false });
    expect(caps.notes.join(' ')).toMatch(/No CPU cap/);
  });

  it('uses gVisor where the engine lists runsc', () => {
    expect(detectCapabilities({ Runtimes: { runc: {}, runsc: {} }, CPUCfsQuota: true }, {})).toMatchObject({
      runtime: 'runsc',
      gvisor: true,
    });
  });
});
