/**
 * The site's copy follows the app's voice rules (docs/design-bible/02-voice-and-copy.md), the mechanical ones:
 * typographic apostrophe, the ellipsis character, no exclamation marks, the app's name only as {appName}, and
 * sentence case in titles and labels.
 */
import { describe, expect, it } from 'vitest';
import { brand } from '../../brand/brand.config.ts';
import { siteCopy } from '../copy/en.ts';

function strings(value: unknown, key = ''): [string, string][] {
  if (typeof value === 'string') return [[key, value]];
  if (Array.isArray(value)) return value.flatMap((item, index) => strings(item, `${key}[${String(index)}]`));
  if (typeof value === 'object' && value !== null)
    return Object.entries(value).flatMap(([name, item]) => strings(item, key === '' ? name : `${key}.${name}`));
  return [];
}

const ALL = strings(siteCopy);
/** Words that keep their capitals mid-sentence. */
const PROPER = new Set(['I', 'Windows', 'Linux', 'Markdown', 'JSON', 'HTML', 'PDF', 'API', 'CLI', 'macOS']);

describe('site copy', () => {
  it.each(ALL)('%s follows the punctuation rules', (_key, text) => {
    expect(text).not.toMatch(/'/);
    expect(text).not.toContain('...');
    expect(text).not.toContain('!');
    expect(text).not.toContain(brand.app.name);
  });

  const titles = ALL.filter(([key]) =>
    /(title|label|question|caption|\.nav\.\w+|platforms\.\w+|links\.\w+)$/i.test(key),
  );
  it.each(titles)('%s is in sentence case without a full stop', (_key, text) => {
    const words = text
      .replace(/\{\w+\}/g, '')
      .split(/\s+/)
      .slice(1);
    for (const word of words) {
      const bare = word.replace(/[^\p{L}]/gu, '');
      if (bare === '' || PROPER.has(bare)) continue;
      expect(bare[0], `"${word}" in "${text}"`).toBe(bare[0]?.toLowerCase());
    }
    expect(text.endsWith('.') && !text.endsWith('…')).toBe(false);
  });
});
