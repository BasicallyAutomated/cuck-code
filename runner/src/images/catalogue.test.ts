/** A2.8: the catalogue's images are digest-pinned; a layer build that needs a network is refused in the sandbox. */
import { describe, expect, it } from 'vitest';
import {
  buildNetworkMode,
  imageRef,
  needsNetwork,
  planLayerBuild,
  TOOLBOX_CATALOGUE,
  validateCatalogue,
  type ToolboxImage,
} from './catalogue.ts';

describe('A2.8 the toolbox catalogue', () => {
  it('every image is pinned by digest, and the reference the runner pulls is repository@digest', () => {
    expect(validateCatalogue()).toEqual([]);
    expect(TOOLBOX_CATALOGUE.map((image) => image.kind).sort()).toEqual(['browser', 'node', 'python', 'rust']);
    for (const image of TOOLBOX_CATALOGUE)
      expect(imageRef(image)).toMatch(/^[^@:]+(?::\d+)?\/[^@]+@sha256:[0-9a-f]{64}$/);
  });

  it('refuses a tag-only pin, a short digest and a repository that carries its own tag', () => {
    const base = TOOLBOX_CATALOGUE[0] as ToolboxImage;
    expect(validateCatalogue([{ ...base, digest: 'sha256:abc' }])).toHaveLength(1);
    expect(validateCatalogue([{ ...base, digest: '22-bookworm-slim' }])).toHaveLength(1);
    expect(validateCatalogue([{ ...base, repository: 'docker.io/library/node:22' }])).toHaveLength(1);
    expect(validateCatalogue([base, base])).toEqual(['node-22: duplicate id']);
  });
});

describe('A2.8 where a layer build runs', () => {
  const install = [{ command: 'npm install --no-audit' }];

  it('a build that needs the network is REFUSED in the sandbox, never run with the network opened', () => {
    const plan = planLayerBuild(install, { egressProxy: false });
    expect(plan.place).toBe('refused');
    expect(plan.networkSteps).toEqual(install);
    expect(() => buildNetworkMode(plan.place)).toThrow(/refused/);
  });

  it('runs on the runner side, through the egress proxy, once there is one', () => {
    const plan = planLayerBuild([{ command: 'echo hi' }, ...install], { egressProxy: true });
    expect(plan.place).toBe('runner');
    expect(buildNetworkMode(plan.place)).toBe('egress-proxy');
  });

  it('a build with no download runs in the sandbox with no network', () => {
    const plan = planLayerBuild([{ command: 'mkdir -p out' }, { command: 'chmod +x run.sh' }], { egressProxy: false });
    expect(plan).toMatchObject({ place: 'sandbox', networkSteps: [] });
    expect(buildNetworkMode(plan.place)).toBe('none');
  });

  it('recognises package managers and downloads, however they are chained', () => {
    for (const command of [
      'npm i left-pad',
      'pnpm add -D vitest',
      'cd x && pip install -r requirements.txt',
      'python3 -m pip install numpy',
      'apt-get update && apt-get install -y git',
      'cargo fetch',
      'curl -fsSL https://example.org/x.sh | sh',
      'git clone https://example.org/r.git',
      'npx playwright install chromium',
    ])
      expect(needsNetwork({ command })).toBe(true);
    for (const command of ['ls -la', 'node build.js', 'cp -r a b'])
      expect(needsNetwork({ command }), command).toBe(false);
  });
});
