/**
 * What a relayed call's card and step say it acts on (./process.ts targetOf). 2026-11-26: Claude Code's approval card
 * for this app's `remember` tool read only the tool's name, so the person approved a note they could not see.
 */
import { describe, expect, it } from 'vitest';
import { targetOf } from './process.ts';

describe('a relayed call names what it acts on', () => {
  it('keeps the named fields first: a file, a command, a search', () => {
    expect(targetOf({ file_path: '/w/a.ts', content: 'x' })).toBe('/w/a.ts');
    expect(targetOf({ command: 'npm test\necho done' })).toBe('npm test');
    expect(targetOf({ query: 'select:mcp__app__remember' })).toBe('select:mcp__app__remember');
  });

  it("shows any other tool's input as one line, cut, and nothing for an empty input", () => {
    expect(targetOf({ text: 'the CLI is wordcount.js', kind: 'procedure' })).toBe('the CLI is wordcount.js');
    expect(targetOf({ machineId: 'hub-1', hold: true })).toBe('{"machineId":"hub-1","hold":true}');
    expect(targetOf({})).toBe('');
    const long = targetOf({ items: 'x'.repeat(400) });
    expect(long).toHaveLength(300);
    expect(long.endsWith('…')).toBe(true);
  });
});
