import { describe, expect, it } from 'vitest';
import { fileFeature, lineFeatures, lineRanges, stripFeature } from './doc-features.ts';

const DOC = [
  '# Patterns',
  '',
  '| Page | Example |',
  '| ---- | ------- |',
  '| Dashboard | `DashboardPage` |',
  '| Calendar | `CalendarPage` <!-- feature: calendar --> |',
  '',
  '<!-- feature: calendar -->',
  '### Calendar',
  '',
  '- Phones open on the Day view.',
  '<!-- /feature -->',
  '',
  'Write `<!-- feature: lab -->` after a line to tag it.',
  '```md',
  '<!-- feature: lab -->',
  '```',
  'The end.',
].join('\n');

describe('feature-tagged doc passages', () => {
  it('owns tagged lines and blocks (markers included), never examples in code', () => {
    const owners = lineFeatures(DOC);
    expect(owners.flatMap((owner, index) => (owner === null ? [] : [`${String(index + 1)}:${owner}`]))).toEqual([
      '6:calendar',
      '8:calendar',
      '9:calendar',
      '10:calendar',
      '11:calendar',
      '12:calendar',
    ]);
  });

  it('strips one feature and reports the lines', () => {
    const { text, removed } = stripFeature(DOC, 'calendar');
    expect(removed).toEqual([6, 8, 9, 10, 11, 12]);
    expect(text).not.toContain('Calendar');
    expect(text).toContain('`DashboardPage`');
    expect(stripFeature(DOC, 'lab')).toEqual({ text: DOC, removed: [] });
    expect(lineRanges(removed)).toBe('6, 8-12');
  });

  it('a feature-file marker on the first line makes the whole file the feature’s', () => {
    const recipe = '<!-- feature-file: lab -->\n\n# Add a Lab view\n';
    expect(fileFeature(recipe)).toBe('lab');
    expect(lineFeatures(recipe).every((owner) => owner === 'lab')).toBe(true);
    expect(stripFeature(recipe, 'lab').text).toBeNull();
    expect(stripFeature(recipe, 'calendar').text).toBe(recipe);
  });

  it('refuses broken blocks, naming the line', () => {
    expect(() => lineFeatures('<!-- feature: a -->\ntext', 'x.md')).toThrow(/x\.md:1: feature block never closed/);
    expect(() => lineFeatures('text\n<!-- /feature -->', 'x.md')).toThrow(/x\.md:2: .*without an open block/);
    expect(() => lineFeatures('<!-- feature: a -->\n<!-- feature: b -->\n<!-- /feature -->')).toThrow(
      /feature block inside/,
    );
  });
});
