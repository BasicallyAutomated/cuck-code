/**
 * The device key's private half at rest (L.19): sealed (AES-256-GCM, server/core/secrets/seal.ts) under the app
 * secret's `app-link` key (L.2: the app secret lives in the vault — the OS keychain, or the 0600 file on a headless
 * box — and every key derives from it), with the install id as the AAD so a sealed key copied onto another link
 * fails to open. It never leaves this process: requests are signed here and only signatures travel.
 */
import type { AppServices } from '../../core/module.ts';
import { credentialKey, open, seal, secretFor } from '../../core/secrets/index.ts';

const aad = (installId: string) => `app-link/${installId}/device-key`;
const keyOf = (services: AppServices) => credentialKey(secretFor(services.config, 'app-link'));

export const sealDeviceKey = (services: AppServices, installId: string, privateKey: string): string =>
  seal(keyOf(services), aad(installId), privateKey);

export const openDeviceKey = (services: AppServices, installId: string, sealed: string): string =>
  open(keyOf(services), aad(installId), sealed);
