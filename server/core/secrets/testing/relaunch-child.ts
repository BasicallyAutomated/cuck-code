/**
 * One launch of the local engine's key setup, for the relaunch proof (../verify-app-secret-relaunch.test.ts): the
 * configuration exactly as server/main.ts makes it (`withLocalAppSecret(loadConfig())`, the environment the desktop
 * app gives the engine), then the four things a person keeps across launches, made with the same functions the
 * features call:
 *
 *  - a share link: a published build's capability (previews/capability.ts, keyed by the `previews` app key);
 *  - a webhook signature: a trigger's signing secret sealed at rest (triggers/routes.ts) and a request signed with it,
 *    verified as triggers/inbound.ts does (open the sealed secret, then `verifyIncoming`);
 *  - an upload reference: a signed download link (uploads/repo.ts `signedUrl` / `verifySignature`);
 *  - a project secret: sealed under the store's key (project-secrets/key.ts) and opened again.
 *
 *   node relaunch-child.ts make <artifacts.json>    launch 1: makes them and writes them down
 *   node relaunch-child.ts check <artifacts.json>   launch 2: prints one JSON line {share, webhook, upload, projectSecret}
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { loadConfig } from '../../config.ts';
import { open, seal } from '../index.ts';
import { withLocalAppSecret } from '../app-secret.ts';
import { secretFor } from '../app-keys.ts';
import { capabilityKey, signCap, verifyCap } from '../../../features/previews/capability.ts';
import { newSigningSecret, openSecret, sealSecret } from '../../webhooks/signing.ts';
import { signOutgoing, verifyIncoming } from '../../../features/triggers/signing.ts';
import { signedUrl, verifySignature } from '../../../features/uploads/repo.ts';
import { aadOf, secretsKey } from '../../../features/project-secrets/key.ts';

interface Artifacts {
  readonly share: { readonly token: string };
  readonly webhook: { readonly sealed: string; readonly headers: Record<string, string>; readonly body: string };
  readonly upload: { readonly url: string };
  readonly projectSecret: { readonly sealed: string; readonly aad: string; readonly value: string };
  readonly at: number;
}

const [phase, file] = process.argv.slice(2);
if ((phase !== 'make' && phase !== 'check') || file === undefined) {
  throw new Error('usage: relaunch-child.ts make|check <artifacts.json>');
}
const config = await withLocalAppSecret(loadConfig());
const shareKey = capabilityKey(secretFor(config, 'previews'), 'page');

if (phase === 'make') {
  const at = Date.now();
  const seconds = Math.floor(at / 1000);
  const whsec = newSigningSecret().secret;
  const body = JSON.stringify({ event: 'push', ref: 'main' });
  const aad = aadOf('project', '00000000-0000-4000-8000-000000000001', 'DEPLOY_TOKEN');
  const value = 'project-secret-value-from-launch-1';
  const artifacts: Artifacts = {
    share: {
      token: signCap(shareKey, {
        p: '00000000-0000-4000-8000-0000000000bb',
        v: 1,
        u: `anon:${'a'.repeat(20)}`,
        exp: seconds + 86_400,
      }),
    },
    webhook: {
      sealed: sealSecret(secretFor(config, 'webhooks'), whsec),
      headers: signOutgoing(whsec, 'msg_1', body, at),
      body,
    },
    upload: { url: signedUrl(config, '00000000-0000-4000-8000-0000000000aa', new Date(at)) },
    projectSecret: { sealed: seal(secretsKey({ config }), aad, value), aad, value },
    at,
  };
  writeFileSync(file, JSON.stringify(artifacts));
  process.stdout.write(`${JSON.stringify({ made: true, store: config.appSecretStore })}\n`);
} else {
  const artifacts = JSON.parse(readFileSync(file, 'utf8')) as Artifacts;
  const now = artifacts.at + 1000;
  const share = verifyCap(shareKey, artifacts.share.token, Math.floor(now / 1000)).ok;
  const whsec = openSecret(secretFor(config, 'webhooks'), artifacts.webhook.sealed);
  const h = artifacts.webhook.headers;
  const webhook =
    whsec !== null &&
    verifyIncoming(
      whsec,
      { id: h['webhook-id'], timestamp: h['webhook-timestamp'], signature: h['webhook-signature'] },
      artifacts.webhook.body,
      now,
    ) === null;
  const link = new URL(artifacts.upload.url);
  const id = link.pathname.split('/').at(-1) ?? '';
  const upload = verifySignature(
    config,
    id,
    link.searchParams.get('expires') ?? '',
    link.searchParams.get('sig') ?? '',
    new Date(now),
  );
  let projectSecret: boolean;
  try {
    projectSecret =
      open(secretsKey({ config }), artifacts.projectSecret.aad, artifacts.projectSecret.sealed) ===
      artifacts.projectSecret.value;
  } catch {
    projectSecret = false;
  }
  process.stdout.write(`${JSON.stringify({ share, webhook, upload, projectSecret, store: config.appSecretStore })}\n`);
}
