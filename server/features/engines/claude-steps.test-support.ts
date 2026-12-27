/**
 * A stream-JSON reply shaped like the long reply the spend tripwire research measured (structure only):
 * 120 model messages over 340 `assistant` lines, each line repeating its message's usage, adding up to 242 fresh input,
 * 63,311,647 cache reads, 183,795 one-hour cache writes and 103,551 output tokens, then one result stating $16.2047.
 */
export const OPUS = 'claude-opus-5-5';
export const LONG_REPLY_USD = 16.2047;
const MESSAGES = 120;
const TOTALS = { input: 242, read: 63_311_647, write: 183_795, output: 103_551 } as const;

/** `total` split over `parts` whole numbers that add up to it exactly. */
const share = (total: number, part: number): number => Math.floor(total / MESSAGES) + (part < total % MESSAGES ? 1 : 0);

/** The reply's lines; each message's first index (`starts`), to space the reply out over a clock. */
export function longReply(options: { readonly usage?: boolean } = {}): {
  readonly lines: string[];
  readonly starts: number[];
} {
  const lines: string[] = [JSON.stringify({ type: 'system', subtype: 'init', session_id: 'g1', model: OPUS })];
  const starts: number[] = [];
  for (let part = 0; part < MESSAGES; part += 1) {
    const write = share(TOTALS.write, part);
    const usage = {
      input_tokens: share(TOTALS.input, part),
      output_tokens: share(TOTALS.output, part),
      cache_read_input_tokens: share(TOTALS.read, part),
      cache_creation_input_tokens: write,
      cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: write },
    };
    starts.push(lines.length);
    // 340 lines over 120 messages: the first 100 have three lines, the rest two.
    const count = part < 100 ? 3 : 2;
    for (let block = 0; block < count; block += 1)
      lines.push(
        JSON.stringify({
          type: 'assistant',
          message: {
            id: `msg_${String(part)}`,
            model: OPUS,
            content: [{ type: 'text', text: `step ${String(part)}.${String(block)}` }],
            ...(options.usage === false ? {} : { usage }),
          },
        }),
      );
  }
  lines.push(
    JSON.stringify({
      type: 'result',
      subtype: 'success',
      num_turns: MESSAGES,
      duration_ms: 7_620_000,
      usage: { input_tokens: TOTALS.input, output_tokens: TOTALS.output },
      model_usage_since_last_result: { [OPUS]: { costUSD: LONG_REPLY_USD } },
    }),
  );
  return { lines, starts };
}
