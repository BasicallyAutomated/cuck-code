/**
 * A1.21: a session asked to "write the plan" and "save the export" asks `get_project_layout` where they go and puts
 * both under its project's folder in the right subfolders (a scripted model that follows the tool's answer, over a
 * REAL Node tool host behind the folder gate); the layout is in every agent's instructions; files are classified for
 * "move to project".
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CODE_PROFILE, createRuntime, type ModelRequest } from '@cuckcode/agent-runtime';
import { done, fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { kindOfFile, kindOfPath, layoutText, withLayoutInstructions } from '@cuckcode/agent-runtime/tools';
import { DATA, LAYOUT, gated, makeBase, type Base } from './fixture.ts';

let b: Base;
beforeEach(async () => {
  b = await makeBase();
});
afterEach(async () => {
  await b.cleanup();
});

/** The folders the layout tool answered, read back from the last tool result the model was given. */
function foldersFrom(request: ModelRequest): { plan: string; output: string } {
  const results = request.messages.flatMap((m) => m.content).filter((c) => c.type === 'tool_result');
  const text = results.at(-1)?.type === 'tool_result' ? (results.at(-1) as { content: string }).content : '';
  const json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as {
    readonly projectFolder: string;
    readonly folders: { readonly plan: string; readonly output: string };
  };
  return {
    plan: path.join(json.projectFolder, json.folders.plan),
    output: path.join(json.projectFolder, json.folders.output),
  };
}

describe('a session puts the plan and the export where the layout says', () => {
  it('both land under the project folder, in plans/ and outputs/, and nothing loose at the top', async () => {
    const g = await gated({ root: b.base, project: b.projectA, sessionId: 'placeholder' });
    const model = scriptedModel([
      [{ type: 'tool_use', id: 'l1', name: 'get_project_layout', input: {} }, done('tool_use')],
      (request) => {
        const where = foldersFrom(request);
        return [
          {
            type: 'tool_use',
            id: 'w1',
            name: 'write_file',
            input: { path: path.join(where.plan, 'migration.md'), content: '# The plan\n' },
          },
          {
            type: 'tool_use',
            id: 'w2',
            name: 'write_file',
            input: { path: path.join(where.output, 'export.csv'), content: 'a,b\n1,2\n' },
          },
          done('tool_use'),
        ];
      },
      [done('end_turn')],
    ]);
    const runtime = createRuntime(
      fakePorts({ model, toolHost: g.port }),
      { ...CODE_PROFILE, maxStepsPerTurn: 6 },
      { jsonSchemaOf: () => ({ type: 'object' }), extraToolSets: [g.toolSet] },
    );
    const session = await runtime.createSession({
      projectId: 'p-a',
      title: 'plan and export',
      mode: 'bypass',
      ceiling: { max: 'bypass', reason: 'keys' },
    });
    await runtime.runTurn(
      session.id,
      'Write the plan, then save the export.',
      {
        emit: () => undefined,
        askPerson: () => Promise.resolve('allow_once'),
      },
      new AbortController().signal,
    );
    expect(await readFile(path.join(b.projectA, DATA, 'plans', 'migration.md'), 'utf8')).toBe('# The plan\n');
    expect(await readFile(path.join(b.projectA, 'outputs', 'export.csv'), 'utf8')).toBe('a,b\n1,2\n');
    expect((await readdir(b.projectA)).sort()).toEqual([DATA, 'outputs'].sort());
    expect(await readdir(b.projectB)).toEqual([]);
    expect(g.writes).toEqual([]);
    await g.host.dispose();
  });
});

describe('the layout', () => {
  it("is in every agent's instructions (added to the user-level file, which may be absent)", async () => {
    const files = new Map<string, string>();
    const source = {
      read: (p: string) => Promise.resolve(files.get(p) ?? null),
      glob: () => Promise.resolve([]),
      write: (p: string, c: string) => {
        files.set(p, c);
        return Promise.resolve();
      },
      readUser: () => Promise.resolve(null),
    };
    const withLayout = withLayoutInstructions(source, LAYOUT, '/projects/a');
    expect((await withLayout.readUser())?.content).toBe(layoutText(LAYOUT, '/projects/a'));
    const withUser = withLayoutInstructions(
      { ...source, readUser: () => Promise.resolve({ label: 'mine', content: 'Be brief.' }) },
      LAYOUT,
      '/projects/a',
    );
    const user = await withUser.readUser();
    expect(user?.label).toBe('mine');
    expect(user?.content.startsWith('Be brief.\n\n## Where files go')).toBe(true);
    expect(user?.content).toContain(`\`${DATA}/plans/\``);
  });

  it('classifies loose files and project paths', () => {
    expect(kindOfFile('/home/x/export.csv')).toBe('output');
    expect(kindOfFile('/tmp/build-notes.md')).toBe('note');
    expect(kindOfFile('release-plan.md')).toBe('plan');
    expect(kindOfFile('shot.png')).toBe('artifact');
    expect(kindOfPath(LAYOUT, `${DATA}/scratch/s1/a.tmp`)).toBe('scratch');
    expect(kindOfPath(LAYOUT, `${DATA}/plans/p.md`)).toBe('plan');
    expect(kindOfPath(LAYOUT, 'outputs/r.csv')).toBe('output');
    expect(kindOfPath(LAYOUT, 'src/index.ts')).toBeNull();
  });
});
