/**
 * THE SITE CONFIG: what the landing page advertises and which docs the docs site renders.
 * Recipe: docs/recipes/customise-and-deploy-the-site.md.
 *
 * Everything else comes from the app's own sources, so a change there changes the site:
 *  - brand/brand.config.ts: name, description, colours, type, spacing, logo, icon (rebrand = rebuild);
 *  - config/features.ts and config/capabilities.ts: a feature card shows only while its tab ships and its
 *    capability is on (`feature` / `when` below), so the site never advertises a removed tab;
 *  - site/copy/en.ts: the words, under the app's voice rules (docs/design-bible/02-voice-and-copy.md).
 *
 * Plain data plus small predicates; Node imports it at build time (erasable TypeScript only).
 */
import { readFileSync } from 'node:fs';
import { CAPABILITIES } from '../config/capabilities.ts';
import { BILLING_PLANS } from '../src/mocks/billing.mock.ts';
import type { SiteConfig } from './src/types.ts';

const rootPackage = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  readonly version: string;
};

/** The gallery's committed visual baselines double as screenshots (tests/e2e/gallery, Chromium). */
const SHOTS = 'tests/e2e/gallery/gallery.spec.ts-snapshots';

export const siteConfig: SiteConfig = {
  // The site's public origin (canonical URLs, sitemap, OpenGraph). Null: the brand's `app.homepage`.
  siteUrl: null,
  // Links from the docs to repo files that are not on the site; null renders them as plain text.
  repoUrl: null,
  version: rootPackage.version,

  features: [
    { copy: 'code', icon: 'square-terminal', feature: 'code' },
    { copy: 'approvals', icon: 'shield-check', feature: 'approvals' },
    { copy: 'fleet', icon: 'server', feature: 'fleet' },
    { copy: 'chat', icon: 'messages-square', feature: 'chat' },
    { copy: 'canvas', icon: 'square-pen', feature: 'chat', when: (c) => c.chat.canvas },
    { copy: 'documents', icon: 'file-text', feature: 'documents' },
    { copy: 'calendar', icon: 'calendar', feature: 'calendar' },
    { copy: 'files', icon: 'folder', feature: 'files', when: (c) => c.files.upload },
    { copy: 'images', icon: 'images', feature: 'images' },
    { copy: 'apps', icon: 'blocks', feature: 'apps' },
    { copy: 'agents', icon: 'bot', feature: 'agents' },
    { copy: 'projects', icon: 'list-checks', feature: 'projects' },
    { copy: 'dashboard', icon: 'layout-dashboard', feature: 'dashboard' },
    { copy: 'directory', icon: 'users', feature: 'directory' },
    { copy: 'export', icon: 'download', when: (c) => c.export.conversations || c.export.documents },
  ],

  screenshots: [
    {
      caption: 'chat',
      light: `${SHOTS}/light-chat-kit-chromium-linux.png`,
      dark: `${SHOTS}/dark-chat-kit-chromium-linux.png`,
      feature: 'chat',
    },
    {
      caption: 'dashboard',
      light: `${SHOTS}/light-dashboards-chromium-linux.png`,
      dark: `${SHOTS}/dark-dashboards-chromium-linux.png`,
      feature: 'dashboard',
    },
    {
      caption: 'editor',
      light: `${SHOTS}/light-editor-chromium-linux.png`,
      dark: `${SHOTS}/dark-editor-chromium-linux.png`,
      feature: 'documents',
    },
  ],

  // The plans the app's billing mock serves (the contract's Plan shape). Point this at your real catalog, or
  // `{ kind: 'off' }` for no pricing section.
  pricing: CAPABILITIES.billing.enabled ? { kind: 'plans', plans: BILLING_PLANS } : { kind: 'off' },

  // Release assets (docs/recipes/cut-a-release.md). `{version}` and `{name}` (the brand's product name, as the
  // installers spell it) are filled in. Null hides a button.
  downloads: {
    windows: 'https://example.com/releases/v{version}/{name}_{version}_x64-setup.exe',
    macos: 'https://example.com/releases/v{version}/{name}_{version}_universal.dmg',
    linuxDeb: 'https://example.com/releases/v{version}/{name}_{version}_amd64.deb',
    linuxRpm: 'https://example.com/releases/v{version}/{name}-{version}-1.x86_64.rpm',
    web: 'https://app.example.com/',
  },

  // The app's legal pages (or anywhere else). Null hides a link.
  legal: {
    terms: 'https://app.example.com/legal/terms',
    privacy: 'https://app.example.com/legal/privacy',
    cookies: null,
    licences: 'https://app.example.com/licenses.txt',
  },

  docs: {
    files: [
      { file: 'docs/quickstart.md', slug: 'quickstart', group: 'guides' },
      { file: 'docs/install.md', slug: 'install', group: 'guides' },
      { file: 'site/content/guides/getting-started.md', slug: 'getting-started', group: 'guides' },
      { file: 'site/content/guides/conversations.md', slug: 'conversations', group: 'guides' },
      { file: 'site/content/guides/export.md', slug: 'export', group: 'guides' },
      { file: 'site/content/guides/keyboard.md', slug: 'keyboard', group: 'guides' },
      { file: 'docs/recipes/verify-your-backend.md', slug: 'check-backend', group: 'tools' },
      { file: 'docs/release.md', slug: 'releases', group: 'tools' },
      { file: 'SECURITY.md', slug: 'security', group: 'tools' },
      { file: 'CONTRIBUTING.md', slug: 'contributing', group: 'tools' },
    ],
    openapi: 'docs/openapi.json',
    hiddenTags: [],
  },

  indexable: true,
};
