/**
 * Running out of usage, as Claude Code says it (./claude-stream.ts): a rejected `rate_limit_event` and a failed result
 * with the limit message both make the run's end carry `limit` (with the reset when said); a passing vendor error (an
 * overloaded API) does not.
 */
import { describe, expect, it } from 'vitest';
import { ClaudeStreamParser, usageLimitOf } from './claude-stream.ts';
import { MCP_TOOL_TIMEOUT_MS, mcpConfigWith } from './claude-code.ts';

const parse = (lines: readonly object[]) => {
  const parser = new ClaudeStreamParser((text) => text);
  return lines.flatMap((line) => parser.parse(JSON.stringify(line)));
};

describe('Claude Code running out of usage', () => {
  it('reads the limit from the result text, with its reset', () => {
    const [ended] = parse([{ type: 'result', is_error: true, result: 'Claude AI usage limit reached|1763650800' }]);
    expect(ended).toMatchObject({ type: 'ended', reason: 'failed', limit: { resetsAt: '2025-11-20T15:00:00.000Z' } });
  });

  it('reads it from a rejected rate_limit_event before a failed result', () => {
    const events = parse([
      { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1763650800 } },
      { type: 'result', is_error: true, result: 'Request failed' },
    ]);
    expect(events).toEqual([
      { type: 'ended', reason: 'failed', error: 'Request failed', limit: { resetsAt: '2025-11-20T15:00:00.000Z' } },
    ]);
  });

  it('does not take a passing error, or an allowed event, as running out', () => {
    expect(parse([{ type: 'result', is_error: true, result: 'API Error: 529 overloaded' }])[0]).not.toHaveProperty(
      'limit',
    );
    expect(
      parse([
        { type: 'rate_limit_event', rate_limit_info: { status: 'rejected' } },
        { type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } },
        { type: 'result', is_error: true, result: 'boom' },
      ])[0],
    ).not.toHaveProperty('limit');
    expect(usageLimitOf("You've hit your limit · resets 3pm", new Date('2026-12-11T04:20:00Z'))).toEqual({
      resetsAt: '2026-12-11T15:00:00.000Z',
    });
  });
});

describe('a failed call carries what went wrong', () => {
  it('keeps the tool_result error text, unwrapped and scrubbed; a passing call carries none', () => {
    const parser = new ClaudeStreamParser((text) => text.replace('sk-secret', '[redacted]'));
    const events = [
      {
        type: 'assistant',
        message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }] },
      },
      {
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 't1',
              is_error: true,
              content:
                '<tool_use_error>Error calling tool (Bash): The operation timed out. key sk-secret</tool_use_error>',
            },
          ],
        },
      },
      {
        type: 'assistant',
        message: { content: [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'ls' } }] },
      },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: 'a.txt' }] } },
    ].flatMap((line) => parser.parse(JSON.stringify(line)));
    const results = events.filter((event) => event.type === 'tool' && event.ok !== null);
    expect(results[0]).toMatchObject({
      ok: false,
      detail: 'Error calling tool (Bash): The operation timed out. key [redacted]',
    });
    expect(results[1]).toMatchObject({ ok: true });
    expect(results[1]).not.toHaveProperty('detail');
  });
});

describe('a card or a lent tool may stay silent as long as it needs (2026-11-28: a card answered after 6 minutes)', () => {
  it("every server in the run config carries a timeout past Claude Code's 5-minute silence limit", () => {
    const bridge = {
      mcpConfig: () =>
        JSON.stringify({ mcpServers: { gate: { type: 'http', url: 'http://127.0.0.1:1/mcp', headers: {} } } }),
    };
    const config = JSON.parse(
      mcpConfigWith(bridge, { name: 'app', url: 'http://127.0.0.1:2/mcp', token: 't', allowedNames: [] } as never),
    ) as { mcpServers: Record<string, { timeout?: number }> };
    expect(config.mcpServers['gate']?.timeout).toBe(MCP_TOOL_TIMEOUT_MS);
    expect(config.mcpServers['app']?.timeout).toBe(MCP_TOOL_TIMEOUT_MS);
    expect(MCP_TOOL_TIMEOUT_MS).toBeGreaterThan(300_000);
    // Without the app's tools, the gate alone still gets it (control: the config before this had no timeout at all).
    const gateOnly = JSON.parse(mcpConfigWith(bridge, undefined)) as {
      mcpServers: Record<string, { timeout?: number }>;
    };
    expect(gateOnly.mcpServers['gate']?.timeout).toBe(MCP_TOOL_TIMEOUT_MS);
  });
});
