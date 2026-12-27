/**
 * What a turn cost (overnight 2026-11-19). A code session's reply carries no `usage` (the engine's messages leave it
 * out), so `-p --output-format json` said `"usage": null` and the status line never showed tokens or money, though
 * every call is in the AI ledger. This reads the ledger instead: the rows of this session's project written while the
 * turn ran, of this session only (another session in the same project at the same moment is not counted).
 */
import type { MessageUsage } from '../../../src/api/contract/index.ts';
import type { SdkClient } from '../../sdk/src/index.ts';

export interface UsageWindow {
  readonly projectId: string;
  /** The session the turn ran in: only its rows count. */
  readonly sessionId?: string;
  readonly startedAt: number;
  readonly endedAt: number;
}

/** The turn's tokens and cost from the ledger, or null when it cannot be read (or nothing was billed). */
export async function turnUsage(client: Pick<SdkClient, 'api'>, window: UsageWindow): Promise<MessageUsage | null> {
  try {
    const page = await client.api.listAiLedger({
      projectId: window.projectId,
      ...(window.sessionId === undefined ? {} : { sessionId: window.sessionId }),
      limit: 100,
    });
    // A second of slack each side: the engine stamps a row when the call ends, the CLI its turn when it sees it.
    const from = window.startedAt - 1_000;
    const to = window.endedAt + 1_000;
    const rows = page.rows.filter((row) => {
      const at = Date.parse(row.at);
      return at >= from && at <= to;
    });
    if (rows.length === 0) return null;
    let inputTokens = 0;
    let outputTokens = 0;
    let cost: number | null = 0;
    for (const row of rows) {
      inputTokens += row.inputTokens;
      outputTokens += row.outputTokens;
      if (row.outcome === 'ok') cost = row.costUsd === null || cost === null ? null : cost + row.costUsd;
    }
    return { inputTokens, outputTokens, costMicros: cost === null ? null : Math.round(cost * 1_000_000) };
  } catch {
    return null;
  }
}
