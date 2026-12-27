/**
 * The alert outbox: every alert is written to the local journal first, then sent to every configured channel, and
 * retried with backoff until each channel has taken it (or the attempts run out). An alert raised while the network
 * is down still arrives when it comes back. The runner and the watchdog each keep their own outbox.
 */
import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import type { AlertChannelConfig } from './config.ts';
import { sendMail } from './smtp.ts';

export interface Alert {
  readonly severity: 'info' | 'warning' | 'critical';
  readonly title: string;
  readonly body: string;
  readonly source: string;
  readonly targetId: string | null;
  readonly jobId: string | null;
}

export type Sender = (channel: AlertChannelConfig, alert: Alert & { readonly at: string }) => Promise<void>;

const MAX_ATTEMPTS = 30;

export const defaultSender: Sender = async (channel, alert) => {
  if (channel.kind === 'http') {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      title: alert.title.replace(/[^\x20-\x7e]/g, '?'),
    };
    if (channel.authHeader)
      headers[channel.authHeader.name] = readFileSync(channel.authHeader.valueFile, 'utf8').trim();
    const response = await fetch(channel.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(alert),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`push answered ${String(response.status)}`);
    return;
  }
  await sendMail(
    {
      host: channel.host,
      port: channel.port,
      security: channel.security,
      from: channel.from,
      to: channel.to,
      allowSelfSigned: channel.allowSelfSigned,
      ...(channel.user !== undefined && channel.passwordFile !== undefined
        ? { user: channel.user, password: readFileSync(channel.passwordFile, 'utf8').trim() }
        : {}),
    },
    `[${alert.severity}] ${alert.title}`,
    `${alert.body}\n\n${alert.source} at ${alert.at}${alert.jobId === null ? '' : `\njob ${alert.jobId}`}${alert.targetId === null ? '' : `\ntarget ${alert.targetId}`}\n`,
  );
};

export class AlertOutbox {
  private readonly db: DatabaseSync;
  private readonly channels: readonly AlertChannelConfig[];
  private readonly sender: Sender;
  private readonly log: (line: string) => void;
  private timer: NodeJS.Timeout | null = null;
  private pumping: Promise<void> | null = null;
  /** An alert was raised while a pass ran: run another before settling. */
  private again = false;

  constructor(
    db: DatabaseSync,
    channels: readonly AlertChannelConfig[],
    log: (line: string) => void,
    sender: Sender = defaultSender,
  ) {
    this.db = db;
    this.channels = channels;
    this.sender = sender;
    this.log = log;
    db.exec(`CREATE TABLE IF NOT EXISTS alert_outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel INTEGER NOT NULL,
      at TEXT NOT NULL,
      alert TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      next_at INTEGER NOT NULL,
      sent_at TEXT,
      last_error TEXT
    )`);
  }

  /** Queues the alert on every channel and starts sending at once. */
  raise(alert: Alert, now: Date = new Date()): void {
    const insert = this.db.prepare('INSERT INTO alert_outbox (channel, at, alert, next_at) VALUES (?, ?, ?, ?)');
    this.channels.forEach((_, index) => {
      insert.run(index, now.toISOString(), JSON.stringify(alert), now.getTime());
    });
    this.log(`alert [${alert.severity}] ${alert.title}`);
    void this.pump();
  }

  start(intervalMs = 5000): void {
    this.timer = setInterval(() => void this.pump(), intervalMs);
    this.timer.unref();
    void this.pump();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Read through a method: `raise()` sets it while a pass is awaited, which narrowing cannot see. */
  private raisedMeanwhile(): boolean {
    return this.again;
  }

  /** Resolves when no pass is running (before the database closes). */
  settled(): Promise<void> {
    return this.pumping ?? Promise.resolve();
  }

  pending(): number {
    const row = this.db
      .prepare('SELECT count(*) AS n FROM alert_outbox WHERE sent_at IS NULL AND attempts < ?')
      .get(MAX_ATTEMPTS);
    return Number(row?.['n'] ?? 0);
  }

  /**
   * Sends what is due; a call while a pass is running waits for that pass AND one more, because the running pass
   * chose its rows before the alert that asked was written (it would otherwise wait for the next timer tick).
   */
  pump(): Promise<void> {
    if (this.pumping !== null) {
      this.again = true;
      return this.pumping;
    }
    const run = async (): Promise<void> => {
      do {
        this.again = false;
        await this.pass();
      } while (this.raisedMeanwhile());
    };
    this.pumping = run().finally(() => {
      this.pumping = null;
    });
    return this.pumping;
  }

  private async pass(): Promise<void> {
    const due = this.db
      .prepare(
        'SELECT id, channel, at, alert, attempts FROM alert_outbox WHERE sent_at IS NULL AND attempts < ? AND next_at <= ? ORDER BY id',
      )
      .all(MAX_ATTEMPTS, Date.now());
    for (const row of due) {
      const channel = this.channels[Number(row['channel'])];
      const id = Number(row['id']);
      const attempts = Number(row['attempts']) + 1;
      if (channel === undefined) {
        this.db
          .prepare('UPDATE alert_outbox SET attempts = ?, last_error = ? WHERE id = ?')
          .run(MAX_ATTEMPTS, 'channel removed', id);
        continue;
      }
      try {
        const alert = JSON.parse(String(row['alert'])) as Alert;
        await this.sender(channel, { ...alert, at: String(row['at']) });
        this.db
          .prepare('UPDATE alert_outbox SET attempts = ?, sent_at = ? WHERE id = ?')
          .run(attempts, new Date().toISOString(), id);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const backoff = Math.min(10 * 60_000, 2000 * 2 ** Math.min(attempts, 12));
        this.db
          .prepare('UPDATE alert_outbox SET attempts = ?, next_at = ?, last_error = ? WHERE id = ?')
          .run(attempts, Date.now() + backoff, message.slice(0, 500), id);
        this.log(`alert channel ${channel.kind} failed (attempt ${String(attempts)}): ${message}`);
      }
    }
  }
}
