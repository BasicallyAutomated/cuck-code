/**
 * Outside engines (A4e.4 Claude Code, A4e.9 OpenCode; design § Claude Code and this app talking to each other, 2):
 * another agent program runs a session in its own process, and this module relays it. Its one table change is the
 * ledger's `reported_by` and `billed` (./migrations); its routes are the accounts module's (a project's Claude
 * account, the rollover stub), since they are account settings.
 *
 *   ./claude-code.ts  the `claude -p` stream-JSON adapter     ./permission-bridge.ts  its permission-prompt hook
 *   ./opencode.ts     the `opencode serve` adapter            ./relay.ts              transcript, cards, ledger
 *   ./sign-in.ts      one run's isolated sign-in              ./accounts.ts           which account, strictly
 *   ./run.ts          one run end to end                      ./rollover.ts           the not-available stub
 *   ./tools-bridge.ts this app's own tools for one run         ./claude-install.ts     the `claude` here, probed
 *   ./codex.ts        the `codex app-server` adapter           ./codex-events.ts       its messages as events
 *   ./codex-rpc.ts    the app-server's JSON-RPC wire           ./codex-install.ts      the `codex` here, probed
 *
 * Its second table (`engine_claude_sessions`) keeps each session's own Claude Code session id per account, so a reply
 * resumes it (../sessions/on-claude-code.ts: a project's sessions on its Claude account).
 */
import { defineModule } from '../../core/module.ts';
import { logClaudeCodeInstall } from './claude-install.ts';
import { keepAllClaudeTranscripts } from './claude-retention.ts';
import { enginesRoot } from './accounts.ts';
import { logCodexInstall } from './codex-install.ts';

export const enginesModule = defineModule({
  id: 'engines',
  migrations: new URL('./migrations/', import.meta.url),
  http(app, services) {
    app.addHook('onReady', () => {
      // Claude Code deletes conversations it thinks are old when it starts: every account folder keeps them
      // (./claude-retention.ts; 2026-12-15, Sample-app).
      void keepAllClaudeTranscripts(enginesRoot(services), (configDir, error) => {
        services.log.warn(
          { err: error, configDir },
          'engines: a Claude account folder was not set to keep its conversations',
        );
      }).catch((error: unknown) => {
        services.log.warn(
          { err: error },
          'engines: the Claude account folders were not set to keep their conversations',
        );
      });
      void logClaudeCodeInstall(services).catch((error: unknown) => {
        services.log.warn({ err: error }, 'engines: Claude Code could not be probed');
      });
      void logCodexInstall(services).catch((error: unknown) => {
        services.log.warn({ err: error }, 'engines: Codex could not be probed');
      });
      return Promise.resolve();
    });
  },
});
