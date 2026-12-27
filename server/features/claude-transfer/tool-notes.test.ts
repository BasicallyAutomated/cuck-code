/** Other tools' notes and rules (./tool-notes.ts) and where a note goes (./apply.ts › placeNote), as pure functions. */
import { MAX_MEMORY_CHARS } from '@cuckcode/memory';
import { describe, expect, it } from 'vitest';
import { placeNote } from './apply.ts';
import { rulePaths } from './mapping.ts';
import { serenaNote, toolRule } from './tool-notes.ts';

const AREAS = [
  { path: 'apps/kiosk', name: '@hub/kiosk', kind: 'app' as const, status: 'suggested' as const },
  { path: 'plugins/tabletop', name: 'tabletop', kind: 'plugin' as const, status: 'suggested' as const },
];

describe('serenaNote', () => {
  it('a short note is one memory note, its area from its folder', () => {
    const note = serenaNote('.serena/memories/kiosk/stall.md', '# Frame stall\n\nIt froze.', AREAS, '.data');
    expect(note).toEqual({
      path: '.serena/memories/kiosk/stall.md',
      text: 'Frame stall: It froze.',
      area: 'apps/kiosk',
      document: null,
    });
  });

  it('a long note is kept as a document and its note points at it; a .serena inside an area takes that area', () => {
    const long = `# Long\n\n${'word '.repeat(MAX_MEMORY_CHARS)}`;
    const note = serenaNote('plugins/tabletop/.serena/memories/x.md', long, AREAS, '.data');
    expect(note?.document).toBe('.data/knowledge/serena/plugins/tabletop/x.md');
    expect(note?.area).toBe('plugins/tabletop');
    expect(note?.text.length).toBeLessThanOrEqual(MAX_MEMORY_CHARS);
    expect(note?.text).toContain('(the whole note: plugins/tabletop/.serena/memories/x.md)');
    expect(serenaNote('docs/x.md', 'x', AREAS, '.data')).toBeNull();
  });
});

describe('toolRule', () => {
  it('a Cursor rule’s globs become paths:, re-based onto its folder; alwaysApply at the root is unconditional', () => {
    const scoped = toolRule(
      '.app',
      'plugins/g/.cursor/rules/style.mdc',
      '---\nglobs: src/**/*.ts, *.md\n---\nUse tabs.',
    );
    expect(scoped?.path).toBe('.app/rules/cursor/plugins__g.style.md');
    expect(rulePaths(scoped?.text ?? '').paths).toEqual(['plugins/g/src/**/*.ts', 'plugins/g/*.md']);
    const always = toolRule('.app', '.cursor/rules/base.mdc', '---\nalwaysApply: true\n---\nBe kind.');
    expect(rulePaths(always?.text ?? '').paths).toBeNull();
    expect(always?.text).toContain('Be kind.');
    expect(toolRule('.app', 'src/x.md', 'x')).toBeNull();
  });
});

describe('placeNote', () => {
  const context = {
    personId: 'p1',
    projectId: 'pr1',
    areas: AREAS,
    machines: [{ id: 'm-vega', name: 'vega' }],
  };
  it('a note naming a known machine goes to it; a host nobody paired waits in review; never an invented machine', () => {
    expect(placeNote({ anchor: 'project', text: 'vega runs the GPU jobs' }, null, context)).toEqual({
      anchor: { kind: 'machine', id: 'm-vega' },
      area: null,
      review: false,
    });
    expect(placeNote({ anchor: 'project', text: 'Reach it with ssh admin@10.0.0.5' }, null, context)).toEqual({
      anchor: { kind: 'project', id: 'pr1' },
      area: null,
      review: true,
    });
    expect(placeNote({ anchor: 'person', text: 'vega' }, null, context).anchor).toEqual({ kind: 'person', id: 'p1' });
  });

  it('a subfolder source gives its area; otherwise the text decides', () => {
    const sub = {
      slug: 's',
      kind: 'subfolder' as const,
      path: '/r/plugins/tabletop/web',
      area: 'plugins/tabletop/web',
      transcripts: 0,
      memoryFiles: 0,
      included: true,
    };
    expect(placeNote({ anchor: 'project', text: 'Dice are seeded.' }, sub, context).area).toBe('plugins/tabletop');
    expect(placeNote({ anchor: 'project', text: 'apps/kiosk/src/main.ts froze.' }, null, context).area).toBe(
      'apps/kiosk',
    );
    // One bare word is not enough evidence (review fix 2026-11-21): the whole project.
    expect(placeNote({ anchor: 'project', text: 'The kiosk froze.' }, null, context).area).toBeNull();
  });
});
