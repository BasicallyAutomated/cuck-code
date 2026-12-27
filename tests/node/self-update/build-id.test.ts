/**
 * The serve image carries its build id (docker/serve/Dockerfile): the self-update build passes
 * `--build-arg CUCK_BUILD_ID=cc-<12 hex>` and the runtime stage must turn it into the running app's environment,
 * where the app names the version it runs on a self-update card and `/__lan/build` reports it to the deploy
 * runner's version check. It must come after every layer that installs or copies anything, so a new id alone does not
 * rebuild them.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from './harness.ts';

const DOCKERFILE = readFileSync(path.join(ROOT, 'docker/serve/Dockerfile'), 'utf8');

function runtimeStage(dockerfile: string): string {
  const stage = dockerfile.split(/^FROM /m).find((part) => / AS runtime\b/.test(part.split('\n')[0] ?? ''));
  if (stage === undefined) throw new Error('no runtime stage');
  return stage.replace(/\\\n/g, ' ');
}

/** Where the build id reaches the environment, and the last layer that installs or copies, as line indices. */
function positions(dockerfile: string): { arg: number; env: number; lastLayer: number } {
  const lines = runtimeStage(dockerfile).split('\n');
  const find = (re: RegExp): number => lines.findIndex((l) => re.test(l));
  const lastLayer = lines.reduce((last, l, i) => (/^(COPY|RUN|ADD) /.test(l) ? i : last), -1);
  return { arg: find(/^ARG CUCK_BUILD_ID=?$/), env: find(/^ENV CUCK_BUILD_ID=\$\{CUCK_BUILD_ID\}$/), lastLayer };
}

describe('the serve image knows which build it is', () => {
  it('declares the build id in the runtime stage and sets it in the environment, after every heavy layer', () => {
    const { arg, env, lastLayer } = positions(DOCKERFILE);
    expect(arg).toBeGreaterThan(-1);
    expect(env).toBeGreaterThan(arg);
    expect(arg).toBeGreaterThan(lastLayer);
  });

  it('the check sees an image without it, and one that sets it too early (the negative controls)', () => {
    const without = DOCKERFILE.replace(/^ARG CUCK_BUILD_ID=\n/m, '').replace(/^ENV CUCK_BUILD_ID=.*\n/m, '');
    expect(positions(without).env).toBe(-1);
    const early = DOCKERFILE.replace(/^ARG CUCK_BUILD_ID=\nENV CUCK_BUILD_ID=\$\{CUCK_BUILD_ID\}\n/m, '').replace(
      /^WORKDIR \/app\n/m,
      'WORKDIR /app\nARG CUCK_BUILD_ID=\nENV CUCK_BUILD_ID=${CUCK_BUILD_ID}\n',
    );
    const p = positions(early);
    expect(p.arg).toBeGreaterThan(-1);
    expect(p.arg).toBeLessThan(p.lastLayer);
  });
});
