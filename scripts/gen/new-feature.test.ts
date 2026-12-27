import { describe, expect, it } from 'vitest';
import { unknownIconMessage } from './new-feature.ts';

describe('new:feature --icon', () => {
  it('an unknown icon lists the tab icons and points at the add-an-icon recipe', () => {
    const message = unknownIconMessage('checklist');
    expect(message).toContain("unknown icon 'checklist'");
    expect(message).toContain('routeTasks');
    expect(message).toContain('routeInbox');
    expect(message).not.toMatch(/\bsend\b/);
    expect(message).toContain('docs/recipes/add-an-icon.md');
  });
});
