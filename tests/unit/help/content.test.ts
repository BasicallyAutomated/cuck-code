/**
 * The help center's content: the formats (src/lib/help-content.ts) and the files the app ships (help/*.md,
 * CHANGELOG.md). A broken article fails here, not silently in the app (which skips it).
 */
import { brand } from '#brand';
import { describe, expect, it } from 'vitest';
import changelogText from '../../../CHANGELOG.md?raw';
import { FEATURE_REGISTRY } from '../../../src/app/features/registry.ts';
import { HELP_CATEGORIES } from '../../../src/app/help/categories.ts';
import { localArticles } from '../../../src/app/help/local-articles.ts';
import { localReleases } from '../../../src/app/help/local-changelog.ts';
import {
  articleIdOf,
  compareVersions,
  parseChangelog,
  parseFrontMatter,
  parseHelpArticle,
  searchArticles,
} from '../../../src/lib/help-content.ts';

const FILES = import.meta.glob<string>('/help/*.md', { query: '?raw', import: 'default', eager: true });

const ARTICLE = `---
title: Change the theme
summary: Pick a theme.
category: personalize
keywords: theme, dark mode
features: settings, chat
related: text-size, change-the-theme
updated: 2026-10-16
order: 2
---
Open **Settings**.`;

describe('help article format', () => {
  it('reads the front matter and the body', () => {
    expect(parseHelpArticle('change-the-theme', ARTICLE)).toEqual({
      id: 'change-the-theme',
      title: 'Change the theme',
      summary: 'Pick a theme.',
      category: 'personalize',
      keywords: ['theme', 'dark mode'],
      features: ['settings', 'chat'],
      // An article never relates to itself.
      related: ['text-size'],
      updated: '2026-10-16',
      order: 2,
      body: 'Open **Settings**.',
    });
  });

  it('refuses a file without the required fields, front matter, or a valid id', () => {
    expect(parseHelpArticle('x', 'no front matter')).toBeNull();
    expect(parseHelpArticle('x', '---\ntitle: T\n---\nbody')).toBeNull();
    expect(parseHelpArticle('Bad Id', ARTICLE)).toBeNull();
  });

  it('takes defaults for the optional fields, and strips quotes', () => {
    const article = parseHelpArticle('a', '---\ntitle: "Quoted"\nsummary: S\ncategory: basics\nupdated: soon\n---\n');
    expect(article).toMatchObject({ title: 'Quoted', keywords: [], features: [], updated: null, order: 100 });
    expect(parseFrontMatter('# a comment\nkey: value')).toEqual(new Map([['key', 'value']]));
    expect(articleIdOf('/help/send-feedback.md')).toBe('send-feedback');
  });

  it('searches by word starts, every word, titles and keywords first', () => {
    const parsed = (id: string, text: string) => {
      const article = parseHelpArticle(id, text);
      if (article === null) throw new Error(`invalid sample ${id}`);
      return article;
    };
    const articles = [
      parsed('a', ARTICLE),
      parsed(
        'b',
        ARTICLE.replace('Change the theme', 'Dark corners').replace('keywords: theme, dark mode', 'keywords: x'),
      ),
    ];
    expect(searchArticles(articles, 'theme').map((article) => article.id)).toEqual(['a', 'b']);
    expect(searchArticles(articles, 'dark').map((article) => article.id)).toEqual(['b', 'a']);
    expect(searchArticles(articles, 'theme zebra')).toEqual([]);
    expect(searchArticles(articles, '  ')).toEqual([]);
  });
});

describe('the shipped help articles (help/*.md)', () => {
  const articles = localArticles();

  it('are all valid, with unique ids', () => {
    const ids = Object.keys(FILES).map(articleIdOf);
    expect(articles.map((article) => article.id).toSorted()).toEqual(ids.toSorted());
    expect(articles.length).toBeGreaterThanOrEqual(5);
  });

  it('name known topics, existing features and existing related articles', () => {
    const ids = new Set(articles.map((article) => article.id));
    const categories = new Set(HELP_CATEGORIES.map((category) => category.id));
    for (const article of articles) {
      expect(categories.has(article.category), `${article.id}: category ${article.category}`).toBe(true);
      for (const feature of article.features) expect(Object.keys(FEATURE_REGISTRY), article.id).toContain(feature);
      for (const related of article.related) expect(ids.has(related), `${article.id} → ${related}`).toBe(true);
      expect(article.updated, article.id).not.toBeNull();
    }
  });

  it('fill in the app name and never type it', () => {
    for (const article of articles) {
      expect(`${article.title} ${article.summary} ${article.body}`).not.toContain('{appName}');
    }
    for (const text of Object.values(FILES)) expect(text).not.toContain(brand.app.name);
  });

  it('only name feature articles the manifests point at', () => {
    const ids = new Set(articles.map((article) => article.id));
    for (const manifest of Object.values(FEATURE_REGISTRY)) {
      for (const id of manifest.help ?? []) expect(ids.has(id), `${manifest.id} → ${id}`).toBe(true);
    }
  });
});

describe('release notes (CHANGELOG.md)', () => {
  it('parse releases, sections, items and a picture', () => {
    const text = [
      '# Changelog',
      '<!-- release:next (new releases go below this line) -->',
      '## 1.2.0 — 2026-10-16',
      '![Themes in settings](whats-new/1.2.0.png)',
      '### New features',
      '- Pick a **theme**, see `Settings`.',
      '- A help center that',
      '  wraps lines.',
      '### Fixes and improvements',
      '',
      '## 1.1.0 — 2026-09-01',
      '### Fixes and improvements',
      '- Faster start.',
    ].join('\n');
    expect(parseChangelog(text)).toEqual([
      {
        version: '1.2.0',
        date: '2026-10-16',
        image: { alt: 'Themes in settings', src: 'whats-new/1.2.0.png' },
        sections: [
          { title: 'New features', items: ['Pick a theme, see Settings.', 'A help center that wraps lines.'] },
        ],
      },
      {
        version: '1.1.0',
        date: '2026-09-01',
        image: null,
        sections: [{ title: 'Fixes and improvements', items: ['Faster start.'] }],
      },
    ]);
  });

  it('reads the shipped CHANGELOG.md (what `pnpm release:version` writes)', () => {
    const releases = localReleases();
    expect(releases.length).toBeGreaterThan(0);
    expect(releases).toEqual(parseChangelog(changelogText));
    for (const release of releases) expect(release.sections.length, release.version).toBeGreaterThan(0);
  });

  it('orders versions as semver', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBeLessThan(0);
    expect(compareVersions('2.0.0', '2.0.0')).toBe(0);
  });
});
