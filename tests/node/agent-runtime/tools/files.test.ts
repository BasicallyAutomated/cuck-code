/**
 * A2.11 parity: the five file tools against Claude Code's documented behaviour, over a real Node tool host.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { rig, type Rig } from './harness.ts';

const live: Rig[] = [];
afterEach(async () => {
  await Promise.all(live.splice(0).map((r) => r.cleanup()));
});
async function make(files: Record<string, string>): Promise<Rig> {
  const r = await rig({ files });
  live.push(r);
  return r;
}

describe('A2.11 files', () => {
  it('edit_file refuses an ambiguous match and changes nothing; replace_all changes every one', async () => {
    const r = await make({ 'a.txt': 'one two one\nthree one\n' });
    const s = await r.session();
    const refused = await r.run('edit_file', { path: 'a.txt', old_string: 'one', new_string: '1' }, s);
    expect(refused).toMatchObject({ ok: false });
    expect(refused.ok ? '' : refused.message).toContain('edit_ambiguous');
    const unchanged = await r.run('read_file', { path: 'a.txt' }, s);
    expect(unchanged.ok && (unchanged.value as { content: string }).content).toContain('1\tone two one\n2\tthree one');
    const all = await r.run('edit_file', { path: 'a.txt', old_string: 'one', new_string: '1', replace_all: true }, s);
    expect(all.ok).toBe(true);
    const after = await r.run('read_file', { path: 'a.txt' }, s);
    expect(after.ok && (after.value as { content: string }).content).toContain('1 two 1');
  });

  it('edit_file refuses a missing match, an identical replacement and a path outside the project', async () => {
    const r = await make({ 'a.txt': 'hello\n' });
    const s = await r.session();
    const missing = await r.run('edit_file', { path: 'a.txt', old_string: 'nope', new_string: 'x' }, s);
    expect(missing.ok ? '' : missing.message).toContain('edit_no_match');
    expect(await r.run('edit_file', { path: 'a.txt', old_string: 'hello', new_string: 'hello' }, s)).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(await r.run('read_file', { path: '../outside.txt' }, s)).toMatchObject({ ok: false });
  });

  it('write_file replaces a file this session read, unchanged, without overwrite; never one it did not see (test 5d)', async () => {
    const r = await make({ 'a.txt': 'old\n', 'b.txt': 'b\n' });
    const s = await r.session();
    const other = await r.session();
    expect(await r.run('read_file', { path: 'a.txt' }, s)).toMatchObject({ ok: true });
    expect(await r.run('write_file', { path: 'a.txt', content: 'new\n' }, s)).toMatchObject({
      ok: true,
      value: { created: false },
    });
    // Its own write is the version it saw: it may write again.
    expect(await r.run('write_file', { path: 'a.txt', content: 'newer\n' }, s)).toMatchObject({ ok: true });
    // Someone else changes it: the version this session saw is gone, so the flag is needed again.
    expect(await r.run('write_file', { path: 'a.txt', content: 'theirs\n', overwrite: true }, other)).toMatchObject({
      ok: true,
    });
    const stale = await r.run('write_file', { path: 'a.txt', content: 'mine\n' }, s);
    expect(stale).toMatchObject({ ok: false, reason: 'refused' });
    expect(stale.ok ? '' : stale.message).toContain('has not read this version');
    // A file it never read is refused, as before (control).
    expect(await r.run('write_file', { path: 'b.txt', content: 'x\n' }, s)).toMatchObject({
      ok: false,
      reason: 'refused',
    });
  });

  it('a missed edit says where the closest text is, with line numbers (test 5d: edits written from memory)', async () => {
    const r = await make({ 'a.js': 'const a = 1;\nfunction step(state) {\n  state.t += 1;\n  return state;\n}\n' });
    const s = await r.session();
    const missed = await r.run(
      'edit_file',
      { path: 'a.js', old_string: 'function step(state) {\n  state.time += 1;\n  return state;', new_string: 'x' },
      s,
    );
    expect(missed.ok ? '' : missed.message).toContain('edit_no_match');
    expect(missed.ok ? '' : missed.message).toMatch(/closest text in a\.js is at lines \d+-\d+:\n/);
    expect(missed.ok ? '' : missed.message).toContain('2\tfunction step(state) {');
  });

  it('write_file creates, and refuses to overwrite unless told to', async () => {
    const r = await make({ 'a.txt': 'old\n' });
    const s = await r.session();
    expect(await r.run('write_file', { path: 'sub/new.txt', content: 'x\n' }, s)).toMatchObject({
      ok: true,
      value: { created: true },
    });
    expect(await r.run('write_file', { path: 'a.txt', content: 'new\n' }, s)).toMatchObject({
      ok: false,
      reason: 'refused',
    });
    expect(await r.run('write_file', { path: 'a.txt', content: 'new\n', overwrite: true }, s)).toMatchObject({
      ok: true,
      value: { created: false },
    });
  });

  it('read_file pages a large file: pages are consecutive and together are the whole file', async () => {
    const lines = Array.from({ length: 6000 }, (_, i) => `line ${String(i + 1)} ${'x'.repeat(250)}`);
    const r = await make({ 'big.txt': `${lines.join('\n')}\n` });
    const s = await r.session();
    const seen: string[] = [];
    let offset: number | null = 1;
    let pages = 0;
    while (offset !== null && pages < 20) {
      const page = await r.run('read_file', { path: 'big.txt', offset }, s);
      if (!page.ok) throw new Error(page.message);
      const v = page.value as { content: string; startLine: number; endLine: number; nextOffset: number | null };
      expect(v.startLine).toBe(offset);
      seen.push(...v.content.split('\n').map((l) => l.slice(l.indexOf('\t') + 1)));
      offset = v.nextOffset;
      pages += 1;
    }
    expect(pages).toBeGreaterThan(1);
    expect(seen.slice(0, 6000)).toEqual(lines);
  });

  it('glob and grep honour .gitignore and skip hidden files', async () => {
    const r = await make({
      '.gitignore': 'ignored/\n*.log\n',
      'src/a.ts': 'export const needle = 1;\n',
      'ignored/b.ts': 'export const needle = 2;\n',
      'x.log': 'needle\n',
      '.hidden/c.ts': 'needle\n',
    });
    const s = await r.session();
    const glob = await r.run('glob', { pattern: '**/*.ts' }, s);
    expect(glob.ok && (glob.value as { paths: string[] }).paths).toEqual(['src/a.ts']);
    const grep = await r.run('grep', { pattern: 'needle', output_mode: 'files' }, s);
    expect(grep.ok && (grep.value as { files: string[] }).files).toEqual(['src/a.ts']);
    const matches = await r.run('grep', { pattern: 'NEEDLE', ignore_case: true, glob: '**/*.ts' }, s);
    expect(matches.ok && (matches.value as { matches: { path: string; line: number }[] }).matches).toMatchObject([
      { path: 'src/a.ts', line: 1 },
    ]);
  });
});
