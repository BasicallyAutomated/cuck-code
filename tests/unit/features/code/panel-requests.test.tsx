/**
 * The chat's agent opens and closes the page's panels (2026-12-11): src/features/code/state/panel-requests.ts reads its
 * `show_panel` calls. A call answered without an error applies once, as it arrives; one already in the history when
 * the chat loads is not replayed; a failed one, a malformed one or another tool's never.
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import type { Message, MessagePart } from '../../../../src/api/contract/index.ts';
import type { AgentController, AgentState } from '../../../../src/features/code/state/agent.ts';
import {
  panelRequestsOf,
  usePanelRequests,
  type PanelRequest,
} from '../../../../src/features/code/state/panel-requests.ts';

afterEach(cleanup);

const message = (id: string, parts: readonly MessagePart[]): Message => ({
  id,
  conversationId: 's1',
  role: 'assistant',
  content: '',
  status: 'complete',
  position: 1,
  createdAt: '2026-12-11T00:00:00Z',
  parts,
});

const showPanel = (id: string, input: unknown, name = 'show_panel', isError = false): MessagePart[] => [
  { type: 'tool_call', id, name, input: JSON.stringify(input) },
  { type: 'tool_result', toolCallId: id, output: '{}', isError },
];

describe('panelRequestsOf', () => {
  it('reads answered show_panel calls in order, on this app’s agent and on Claude Code', () => {
    const messages = [
      message('m1', showPanel('c1', { panel: 'tests' })),
      message('m2', [...showPanel('c2', { panel: 'crew', open: false }, 'mcp__app__show_panel')]),
    ];
    expect(panelRequestsOf(messages)).toEqual([
      { id: 'c1', panel: 'tests', open: true },
      { id: 'c2', panel: 'crew', open: false },
    ]);
  });

  it('skips a failed call, an unanswered one, another tool, an unknown panel and bad input', () => {
    const messages = [
      message('m1', [
        ...showPanel('failed', { panel: 'tests' }, 'show_panel', true),
        { type: 'tool_call', id: 'running', name: 'show_panel', input: '{"panel":"tests"}' },
        ...showPanel('other', { panel: 'tests' }, 'set_timer'),
        ...showPanel('unknown', { panel: 'editor' }),
        { type: 'tool_call', id: 'bad', name: 'show_panel', input: '{not json' },
        { type: 'tool_result', toolCallId: 'bad', output: '{}', isError: false },
      ]),
    ];
    expect(panelRequestsOf(messages)).toEqual([]);
  });

  it('property: every request it gives is an answered show_panel call of the messages, with a known panel', () => {
    const part = fc.oneof(
      fc.record({
        type: fc.constant('tool_call' as const),
        id: fc.constantFrom('a', 'b', 'c', 'd'),
        name: fc.constantFrom('show_panel', 'mcp__app__show_panel', 'set_timer', 'show_panels'),
        input: fc.oneof(
          fc.string(),
          fc
            .record({ panel: fc.constantFrom('tests', 'crew', 'editor', 3), open: fc.anything() })
            .map((value) => JSON.stringify(value)),
        ),
      }),
      fc.record({
        type: fc.constant('tool_result' as const),
        toolCallId: fc.constantFrom('a', 'b', 'c', 'd'),
        output: fc.constant(''),
        isError: fc.boolean(),
      }),
    );
    fc.assert(
      fc.property(fc.array(fc.array(part, { maxLength: 6 }), { maxLength: 4 }), (lists) => {
        const messages = lists.map((parts, index) => message(`m${String(index)}`, parts));
        const all = messages.flatMap((each) => each.parts ?? []);
        for (const request of panelRequestsOf(messages)) {
          expect(['tests', 'crew']).toContain(request.panel);
          expect(
            all.some(
              (each) =>
                each.type === 'tool_call' &&
                each.id === request.id &&
                (each.name === 'show_panel' || each.name.endsWith('__show_panel')),
            ),
          ).toBe(true);
          expect(
            all.some((each) => each.type === 'tool_result' && each.toolCallId === request.id && !each.isError),
          ).toBe(true);
        }
      }),
    );
  });
});

function fakeAgent(initial: Pick<AgentState, 'status' | 'session' | 'messages'>) {
  let state = initial as AgentState;
  const listeners = new Set<() => void>();
  const agent = {
    state: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as AgentController;
  const set = (patch: Partial<AgentState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  return { agent, set };
}

const session = (id: string) => ({ id }) as AgentState['session'];

describe('usePanelRequests', () => {
  it('applies a call that arrives once, never one already in the loaded history, and starts over in another chat', () => {
    const old = message('m1', showPanel('old', { panel: 'tests' }));
    const { agent, set } = fakeAgent({ status: 'loading', session: null, messages: [] });
    const applied: PanelRequest[] = [];
    renderHook(() => {
      usePanelRequests(agent, (request) => applied.push(request));
    });
    // Loaded with a call in its history: not replayed.
    act(() => {
      set({ status: 'ready', session: session('s1'), messages: [old] });
    });
    expect(applied).toEqual([]);
    // A reply that calls it: applied once, even as the reply goes on.
    const reply = message('m2', showPanel('new', { panel: 'crew' }));
    act(() => {
      set({ messages: [old, reply] });
    });
    act(() => {
      set({ messages: [old, { ...reply, content: 'more words' }] });
    });
    expect(applied).toEqual([{ id: 'new', panel: 'crew', open: true }]);
    // Older history loaded above: not replayed either.
    act(() => {
      set({ messages: [message('m0', showPanel('older', { panel: 'files' })), old, reply] });
    });
    expect(applied).toHaveLength(1);
    // Another chat's history: not replayed.
    act(() => {
      set({ session: session('s2'), messages: [message('x1', showPanel('elsewhere', { panel: 'plan' }))] });
    });
    expect(applied).toHaveLength(1);
  });
});
