/**
 * A Stop in this app stops the reply, never the person's background agents (2026-12-13, Chat One): after a turn, a background agent Claude Code marked stoppedByUser
 * during it is resumable again; one marked before the turn, a foreground one, and another conversation's are left.
 * Negative control: before, nothing cleared the mark and SendMessage refused the agent.
 */
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { releaseStoppedAgents } from './claude-agents.ts';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const meta = (extra: Record<string, unknown>) =>
  JSON.stringify({ agentType: 'general-purpose', requestShape: 'background', stoppedByUser: true, ...extra });

describe('releaseStoppedAgents', () => {
  it('makes the turn’s stopped background agents resumable, and leaves the rest', async () => {
    const config = await mkdtemp(join(tmpdir(), 'claude-agents-'));
    dirs.push(config);
    const folder = join(config, 'projects', '-data-projects-App');
    const agents = join(folder, 'conv-1', 'subagents');
    await mkdir(agents, { recursive: true });
    await writeFile(join(folder, 'conv-1.jsonl'), '{"cwd":"/data/projects/App"}\n');
    await writeFile(join(agents, 'agent-a.meta.json'), meta({}));
    await writeFile(join(agents, 'agent-fg.meta.json'), meta({ requestShape: 'foreground' }));
    await writeFile(join(agents, 'agent-old.meta.json'), meta({}));
    const turnStart = Date.now() - 1_000;
    await utimes(join(agents, 'agent-old.meta.json'), new Date(turnStart - 60_000), new Date(turnStart - 60_000));
    expect(await releaseStoppedAgents(config, 'conv-1', turnStart)).toBe(1);
    const read = async (name: string) =>
      JSON.parse(await readFile(join(agents, name), 'utf8')) as Record<string, unknown>;
    expect((await read('agent-a.meta.json'))['stoppedByUser']).toBe(false);
    expect((await read('agent-a.meta.json'))['agentType']).toBe('general-purpose');
    expect((await read('agent-fg.meta.json'))['stoppedByUser']).toBe(true);
    expect((await read('agent-old.meta.json'))['stoppedByUser']).toBe(true);
    expect(await releaseStoppedAgents(config, 'conv-unknown', turnStart)).toBe(0);
  });
});
