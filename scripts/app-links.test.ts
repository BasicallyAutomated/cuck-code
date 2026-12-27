/** pnpm app-links: both files for the brand's identifier, placeholders for missing ids, malformed ids refused. */
import { describe, expect, it } from 'vitest';
import { appLinkFiles } from '../tools/vite-plugin-brand/app-links.ts';
import { appLinksReport, PLACEHOLDERS } from './app-links.ts';

const FINGERPRINT = Array.from({ length: 32 }, () => 'AB').join(':');

describe('app-links', () => {
  it('prints both files, with placeholders for what is not configured', () => {
    const report = appLinksReport('org.example.demo', { appleTeamIds: [], androidCertFingerprints: [] });
    expect(report).toContain(`${PLACEHOLDERS.appleTeamId}.org.example.demo`);
    expect(report).toContain(PLACEHOLDERS.androidFingerprint);
    expect(report).toContain('"/": "/l/*"');
  });

  it('a build emits only the configured files, and refuses malformed ids', () => {
    const ids = { identifier: 'org.example.demo', appleTeamIds: ['ABCDE12345'], androidCertFingerprints: [] };
    expect(appLinkFiles(ids).map((file) => file.fileName)).toEqual(['.well-known/apple-app-site-association']);
    expect(
      appLinkFiles({ ...ids, appleTeamIds: [], androidCertFingerprints: [FINGERPRINT] }).map((file) => file.fileName),
    ).toEqual(['.well-known/assetlinks.json']);
    expect(() => appLinkFiles({ ...ids, appleTeamIds: ['nope'] })).toThrow();
  });
});
