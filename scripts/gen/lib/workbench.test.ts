/**
 * config/workbench.ts as text: entries read with their owner, one placement changed in place, a feature's entries
 * removed with their JSDoc, a removed host's modules sent to their owners' pages — and the real file reads.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { WORKBENCH } from '../../../config/workbench.ts';
import { REPO_ROOT } from '../../lib/paths.ts';
import {
  sentHome,
  withoutFeatureModules,
  withPlacement,
  withWorkbenchRegion,
  WORKBENCH_FILE,
  workbenchEntries,
} from './workbench.ts';

const TEXT = `export const WORKBENCH = {
  /** Notes. @feature alpha */
  notes: 'lab' as WorkbenchPlacement,
  /**
   * Drafts, on two lines.
   * @feature alpha
   */
  drafts: 'admin' as WorkbenchPlacement,
  /** A gauge. @feature lab */
  meter: 'lab' as WorkbenchPlacement,
  // @gen:workbench-modules (new modules go above this line)
} as const;
`;

describe('config/workbench.ts as text', () => {
  it('reads each entry with its owner and placement', () => {
    expect(workbenchEntries(TEXT).map(({ id, placement, feature }) => [id, placement, feature])).toEqual([
      ['notes', 'lab', 'alpha'],
      ['drafts', 'admin', 'alpha'],
      ['meter', 'lab', 'lab'],
    ]);
  });

  it('changes one placement line and nothing else', () => {
    const next = withPlacement(TEXT, 'drafts', 'tab');
    expect(next.split('\n').filter((line, index) => line !== TEXT.split('\n')[index])).toEqual([
      "  drafts: 'tab' as WorkbenchPlacement,",
    ]);
    expect(() => withPlacement(TEXT, 'nope', 'tab')).toThrow(/no workbench module 'nope'/);
  });

  it('removes a feature’s entries with their JSDoc', () => {
    const { text, ids } = withoutFeatureModules(TEXT, 'alpha');
    expect(ids).toEqual(['notes', 'drafts']);
    expect(text).toBe(`export const WORKBENCH = {
  /** A gauge. @feature lab */
  meter: 'lab' as WorkbenchPlacement,
  // @gen:workbench-modules (new modules go above this line)
} as const;
`);
  });

  it('sends a removed host’s modules home', () => {
    const lab = sentHome(withoutFeatureModules(TEXT, 'lab').text, 'lab');
    expect(lab.ids).toEqual(['notes']);
    expect(workbenchEntries(lab.text).map((entry) => entry.placement)).toEqual(['owner', 'admin']);
    expect(sentHome(TEXT, 'admin').ids).toEqual(['drafts']);
  });

  it('renders the docs region: one row per module, its JSDoc without the tag', () => {
    const markdown = ['# Patterns', '<!-- GENERATED:workbench-modules -->', 'stale', '<!-- /GENERATED -->', ''].join(
      '\n',
    );
    const next = withWorkbenchRegion(markdown, TEXT);
    expect(next).toContain("| `notes` | alpha | `'lab'` | Notes. |");
    expect(next).toContain("| `drafts` | alpha | `'admin'` | Drafts, on two lines. |");
    expect(next).not.toContain('stale');
    expect(withWorkbenchRegion(next, TEXT)).toBe(next);
    expect(withWorkbenchRegion('# No region\n', TEXT)).toBe('# No region\n');
  });

  it('reads the real file: every entry, and each names its owner', () => {
    const entries = workbenchEntries(readFileSync(path.join(REPO_ROOT, WORKBENCH_FILE), 'utf8'));
    // Every module the config has (none at all once their owners are removed: feature:remove lab and agents).
    expect(entries.map((entry) => entry.id)).toEqual(Object.keys(WORKBENCH));
    for (const entry of entries) expect(entry.feature, entry.id).not.toBeNull();
  });
});
