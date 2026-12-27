/**
 * The bundle while the export collects it: its files as text (bundle path → text), what the bounds cut, the secret
 * scan, and the plans the texts name. Every collector packs text through `packText` or `packField`, so nothing enters
 * the bundle unscanned.
 */
import path from 'node:path';
import {
  findPlanReferences,
  type ClaudeTransferBounds,
  type ClaudeTransferCut,
  type ClaudeTransferTruncation,
} from '../../../../src/api/contract/index.ts';
import { byteLength, cutUtf8, readHead, REDACT_MARGIN } from './read.ts';
import { ItemChooser } from './choose.ts';
import { BundleRedactor } from './redact.ts';
import type { PlanCall } from './plan-replay.ts';

export interface PlanMention {
  /** As it was named (`~/.claude/plans/x.md`). */
  readonly original: string;
  readonly referencedFrom: Set<string>;
}

export class BundleDraft {
  readonly files = new Map<string, string>();
  readonly truncated: ClaudeTransferTruncation[] = [];
  readonly redactor = new BundleRedactor();
  /** Plan file name → the chats' calls on it, oldest first (to rebuild it when the file is gone). */
  readonly planCalls = new Map<string, PlanCall[]>();
  /** Plan file name → how it was first named and where. */
  readonly plans = new Map<string, PlanMention>();

  readonly bounds: ClaudeTransferBounds;
  /** The Claude folder as given (`--claude-home`), so its own spelling of a plan path is found too. */
  readonly claudeHome: string;
  /** What goes and what is left out (D11): every collector asks it before packing an item. */
  readonly chooser: ItemChooser;

  constructor(bounds: ClaudeTransferBounds, claudeHome: string, chooser: ItemChooser = new ItemChooser()) {
    this.bounds = bounds;
    this.claudeHome = claudeHome;
    this.chooser = chooser;
  }

  cut(bundlePath: string, reason: ClaudeTransferCut, kept: number, total: number): void {
    this.truncated.push({ path: bundlePath, reason, kept, total });
  }

  /**
   * One session's calls on plans, sessions fed oldest first. A plan the session names with no Write or ExitPlanMode of
   * its own, but edited here, starts from the session's newest ExitPlanMode text (a plan only read here never does).
   */
  recordPlanCalls(
    calls: ReadonlyMap<string, readonly PlanCall[]>,
    named: ReadonlySet<string>,
    lastExit: string | null,
  ): void {
    for (const ref of named) {
      const name = path.posix.basename(ref);
      const own = calls.get(name) ?? [];
      const hasBase = own.some((call) => call.kind !== 'edit');
      const edited = own.some((call) => call.kind === 'edit');
      const start: PlanCall[] = !hasBase && edited && lastExit !== null ? [{ kind: 'exit', text: lastExit }] : [];
      const known = this.planCalls.get(name) ?? [];
      this.planCalls.set(name, [...known, ...start, ...own]);
    }
  }

  /** Records the plan paths a text names, as named from `from` (a bundle path, or `LEDGER.md`). */
  mentions(text: string, from: string): void {
    if (!text.includes('/plans/')) return;
    for (const original of findPlanReferences(text, this.claudeHome)) {
      const name = path.posix.basename(original);
      const known = this.plans.get(name);
      if (known === undefined) this.plans.set(name, { original, referencedFrom: new Set([from]) });
      else known.referencedFrom.add(from);
    }
  }

  /**
   * A file's text into the bundle: redacted whole first (so a secret across the bound is still caught), then cut to
   * `maxBytes` (`total` is the source's size, for the record of the cut). Returns the text as bundled.
   */
  packText(bundlePath: string, raw: string, maxBytes: number, total: number = byteLength(raw)): string {
    const redacted = this.redactor.quiet(raw);
    const cut = cutUtf8(redacted.text, maxBytes);
    const keptLines = cut.text.split('\n').length;
    for (const hit of redacted.found)
      if (hit.line <= keptLines)
        this.redactor.record({ path: bundlePath, line: hit.line, field: null, rule: hit.rule, name: hit.name });
    if (cut.cut) this.cut(bundlePath, 'file_too_large', byteLength(cut.text), total);
    this.files.set(bundlePath, cut.text);
    return cut.text;
  }

  /** A file from disk into the bundle under the bound (read at most the bound plus a margin). */
  async packFile(bundlePath: string, absolute: string, maxBytes: number): Promise<string> {
    const head = await readHead(absolute, maxBytes + REDACT_MARGIN);
    return this.packText(bundlePath, head.text, maxBytes, head.size);
  }

  /** One string field of a JSON file: redacted, then cut. */
  packField(bundlePath: string, field: string, raw: string, maxBytes: number): { text: string; cut: boolean } {
    const redacted = this.redactor.field(bundlePath, field, raw);
    return cutUtf8(redacted, maxBytes);
  }

  json(bundlePath: string, value: unknown): void {
    this.files.set(bundlePath, `${JSON.stringify(value, null, 2)}\n`);
  }
}
