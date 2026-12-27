/**
 * This app's tools for one outside-engine run (./tools-bridge.ts): only the run's bearer token reaches them, they list
 * as MCP tools with their read-only hint, a call runs the bound tool, and in Plan mode a tool that changes things is
 * refused there whatever the engine decided; a tool that gates itself is pre-allowed and left to its own gate, and a
 * tool's pictures reach the run as MCP image content. Negative controls: a wrong token is 401, and a read still runs in
 * Plan.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { ToolsBridge, type BridgedTool } from './tools-bridge.ts';

const tool = (name: string, readOnly: boolean, calls: string[]): BridgedTool => ({
  name,
  description: `${name} tool`,
  inputSchema: { type: 'object' },
  readOnly,
  call(input) {
    calls.push(name);
    return Promise.resolve({ ok: true, value: { name, input } });
  },
});

let bridge: ToolsBridge | null = null;
afterEach(async () => {
  await bridge?.close();
  bridge = null;
});

const rpc = async (b: ToolsBridge, method: string, params: object, token = b.token) => {
  const response = await fetch(b.url, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return {
    status: response.status,
    body: response.status === 200 ? ((await response.json()) as Record<string, unknown>) : null,
  };
};

describe('the tools bridge of one run', () => {
  it('pre-allows a tool that gates itself, except in Auto, where only the reads are (Claude Code judges the rest)', async () => {
    const calls: string[] = [];
    bridge = await ToolsBridge.open(
      [tool('list_things', true, calls), { ...tool('run_thing', false, calls), gatesItself: true }],
      () => false,
    );
    expect(bridge.allowedNames).toEqual(['mcp__app__list_things', 'mcp__app__run_thing']);
    expect(bridge.readOnlyNames).toEqual(['mcp__app__list_things']);
  });

  it('answers only the run’s token, lists the tools and runs one', async () => {
    const calls: string[] = [];
    bridge = await ToolsBridge.open([tool('list_things', true, calls), tool('do_thing', false, calls)], () => false);
    expect((await rpc(bridge, 'tools/list', {}, 'not-the-token')).status).toBe(401);
    const listed = (await rpc(bridge, 'tools/list', {})).body?.['result'] as {
      tools: { name: string; annotations: { readOnlyHint: boolean } }[];
    };
    expect(listed.tools.map((t) => [t.name, t.annotations.readOnlyHint])).toEqual([
      ['list_things', true],
      ['do_thing', false],
    ]);
    expect(bridge.allowedNames).toEqual(['mcp__app__list_things']);
    const called = (await rpc(bridge, 'tools/call', { name: 'do_thing', arguments: { a: 1 } })).body?.['result'] as {
      content: { text: string }[];
      isError?: boolean;
    };
    expect(called.isError).toBeUndefined();
    expect(JSON.parse(called.content[0]?.text ?? '{}')).toEqual({ name: 'do_thing', input: { a: 1 } });
    expect(calls).toEqual(['do_thing']);
  });

  it('refuses a tool that changes things in Plan mode, and still runs a read', async () => {
    const calls: string[] = [];
    bridge = await ToolsBridge.open([tool('list_things', true, calls), tool('do_thing', false, calls)], () => true);
    const refused = (await rpc(bridge, 'tools/call', { name: 'do_thing', arguments: {} })).body?.['result'] as {
      content: { text: string }[];
      isError?: boolean;
    };
    expect(refused.isError).toBe(true);
    expect(refused.content[0]?.text).toContain('Plan mode');
    const read = (await rpc(bridge, 'tools/call', { name: 'list_things', arguments: {} })).body?.['result'] as {
      isError?: boolean;
    };
    expect(read.isError).toBeUndefined();
    expect(calls).toEqual(['list_things']);
  });

  it('pre-allows a tool that gates itself, leaves Plan to its gate, and answers its pictures as image content', async () => {
    const calls: string[] = [];
    const shot: BridgedTool = {
      ...tool('look', false, calls),
      gatesItself: true,
      call() {
        calls.push('look');
        return Promise.resolve({
          ok: true,
          value: { width: 2, height: 1 },
          images: [{ mediaType: 'image/png', data: 'iVBORw0KGgo=' }],
        });
      },
    };
    bridge = await ToolsBridge.open(
      [tool('list_things', true, calls), tool('do_thing', false, calls), shot],
      () => true,
    );
    expect(bridge.allowedNames).toEqual(['mcp__app__list_things', 'mcp__app__look']);
    const called = (await rpc(bridge, 'tools/call', { name: 'look', arguments: {} })).body?.['result'] as {
      content: { type: string; text?: string; data?: string; mimeType?: string }[];
      isError?: boolean;
    };
    expect(called.isError).toBeUndefined();
    expect(called.content).toEqual([
      { type: 'text', text: JSON.stringify({ width: 2, height: 1 }) },
      { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' },
    ]);
    expect(calls).toEqual(['look']);
  });

  it('refuses two tools of one name (the second would silently take the first one’s place)', async () => {
    const calls: string[] = [];
    await expect(
      ToolsBridge.open([tool('do_thing', true, calls), tool('do_thing', false, calls)], () => false),
    ).rejects.toThrow(/do_thing twice/);
  });

  it('is gone once closed', async () => {
    bridge = await ToolsBridge.open([], () => false);
    const url = bridge.url;
    await bridge.close();
    await expect(fetch(url, { method: 'POST' })).rejects.toThrow();
  });

  // 2026-11-29: what arrives for the session between steps, as Claude Code's hooks read it (context, never stdin).
  it('answers the run’s hooks with its delivery as context, its own tools by their names; nothing without one', async () => {
    const asked: (readonly string[])[] = [];
    bridge = await ToolsBridge.open([tool('send_message', true, [])], () => false, {
      delivery: (after) => {
        asked.push(after);
        return Promise.resolve(after.includes('Bash') ? '<room_post id="p1">hello</room_post>' : null);
      },
    });
    const hook = async (body: object, token = bridge?.token ?? '') => {
      const response = await fetch(bridge?.hookUrl ?? '', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: response.status === 200 ? ((await response.json()) as unknown) : null };
    };
    expect(bridge.hookUrl).toBe(`http://127.0.0.1:${String(bridge.port)}/hooks`);
    expect((await hook({ hook_event_name: 'PostToolUse', tool_name: 'Bash' }, 'not-the-token')).status).toBe(401);
    expect((await hook({ hook_event_name: 'PostToolUse', tool_name: 'Bash' })).body).toEqual({
      hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: '<room_post id="p1">hello</room_post>' },
    });
    expect((await hook({ hook_event_name: 'PostToolUse', tool_name: 'mcp__app__send_message' })).body).toEqual({});
    expect((await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'hi' })).body).toEqual({});
    expect((await hook({ hook_event_name: 'Stop' })).body).toEqual({});
    expect(asked).toEqual([['Bash'], ['send_message'], []]);
    await bridge.close();
    // Negative control: a bridge with no delivery names no hook (the run's settings then carry none).
    bridge = await ToolsBridge.open([tool('send_message', true, [])], () => false);
    expect(bridge.hookUrl).toBeNull();
  });

  // send-message-shown-not-delivered (2026-12-15, Otherapp): Claude Code fires PostToolUse inside its own subagents
  // too (their hook input carries `agent_id`). A subagent's hook took the chat's waiting message (shown in its panel)
  // and its context went to the subagent, never to the chat's own model. Now the delivery is told the hook is a
  // subagent's (it notes the edits and takes nothing), and the answer never carries context to a subagent.
  it('hands nothing of the session’s inbox to a subagent’s hook: it waits for the main thread’s next hook', async () => {
    const asked: { after: readonly string[]; edited: number; subagent: boolean }[] = [];
    const handOff = '<peer_message from="Security Cams">the hand-off</peer_message>';
    bridge = await ToolsBridge.open([tool('send_message', true, [])], () => false, {
      delivery: (after, edited, subagent) => {
        asked.push({ after, edited: edited.length, subagent: subagent === true });
        return Promise.resolve(handOff);
      },
    });
    const hook = async (body: object) => {
      const response = await fetch(bridge?.hookUrl ?? '', {
        method: 'POST',
        headers: { authorization: `Bearer ${bridge?.token ?? ''}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return (await response.json()) as unknown;
    };
    const write = { tool_name: 'Write', tool_input: { file_path: '/w/a.ts' }, cwd: '/w' };
    expect(
      await hook({ hook_event_name: 'PostToolUse', ...write, agent_id: 'a1b2', agent_type: 'general-purpose' }),
    ).toEqual({});
    // No agent_id (or an empty one) is the main thread's, as is an `--agent` session's agent_type alone.
    expect(await hook({ hook_event_name: 'PostToolUse', tool_name: 'Bash', agent_id: '', agent_type: 'x' })).toEqual({
      hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: handOff },
    });
    expect(asked).toEqual([
      { after: ['Write'], edited: 1, subagent: true },
      { after: ['Bash'], edited: 0, subagent: false },
    ]);
  });
});
