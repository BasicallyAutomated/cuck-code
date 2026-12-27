/**
 * `show_panel` (2026-12-11): a project's chat opens and closes any of its panels; a chat with no project only the crew, and the
 * refusal says why and what the person can do.
 */
import { describe, expect, it } from 'vitest';
import type { AgentSession } from '../../types.ts';
import type { AgentToolContext, AnyAgentTool, ToolSetContext } from '../types.ts';
import { CHAT_PANELS, createPanelToolSet, PROJECTLESS_PANELS, SHOW_PANEL } from './index.ts';

function showPanel(projectless: boolean): AnyAgentTool {
  const set = createPanelToolSet({ projectless: () => Promise.resolve(projectless) });
  const tool = set.create({} as ToolSetContext).find((each) => each.name === SHOW_PANEL);
  if (tool === undefined) throw new Error('no show_panel');
  return tool;
}

const call = async (tool: AnyAgentTool, input: unknown) => {
  const parsed = await tool.input['~standard'].validate(input);
  if ('issues' in parsed && parsed.issues !== undefined) return { invalid: true as const };
  const context = { session: { id: 's1', projectId: 'p1' } as AgentSession, signal: new AbortController().signal };
  return tool.execute(context as unknown as AgentToolContext, (parsed as { value: unknown }).value);
};

describe('show_panel', () => {
  it('in a project chat opens every panel, and closes one with open: false', async () => {
    const tool = showPanel(false);
    expect(tool.readOnly).toBe(true);
    for (const panel of CHAT_PANELS)
      expect(await call(tool, { panel })).toEqual({ ok: true, value: { panel, open: true } });
    expect(await call(tool, { panel: 'tests', open: false })).toEqual({
      ok: true,
      value: { panel: 'tests', open: false },
    });
  });

  it('in a chat with no project opens only the crew; the rest are refused, saying to move it into a project', async () => {
    const tool = showPanel(true);
    expect(await call(tool, { panel: 'crew' })).toEqual({ ok: true, value: { panel: 'crew', open: true } });
    for (const panel of CHAT_PANELS.filter((each) => !PROJECTLESS_PANELS.includes(each))) {
      const refused = await call(tool, { panel });
      expect(refused).toMatchObject({ ok: false, reason: 'refused' });
      expect(JSON.stringify(refused)).toContain('Move into a project');
    }
  });

  it('refuses a panel it does not know', async () => {
    expect(await call(showPanel(false), { panel: 'editor' })).toEqual({ invalid: true });
  });
});
