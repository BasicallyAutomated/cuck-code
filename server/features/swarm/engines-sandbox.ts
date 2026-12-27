/**
 * The sandbox a paired peer's engine runs in on THIS machine when this machine keeps that peer at Sandbox (L.23;
 * 2026-11-17: sandbox optional and on by default, so a box at its default still lends its engine, confined).
 * It is this machine's local sandbox (bubblewrap, as the agent's own commands use: ../sessions/local-sandbox.ts),
 * through the streaming exec of ../sandboxes/local-stream.ts, set up for engines by ../engines/confined.ts.
 *
 * Hidden from the engine: the person's home, this app's database, vault and storage folders, every account's sign-in
 * folder, the other peers' engine state, and every project folder but the one it works in. Its own state (per peer,
 * engine and account) is kept beside the sign-ins, under `swarm-engine-state/<peer>`.
 *
 * None here (the lease at Sandbox is refused by name): Windows and macOS (no local sandbox), a Linux machine where
 * bubblewrap cannot make its namespace, and LOCAL_SANDBOX=off (the person runs commands directly).
 */
import { homedir } from 'node:os';
import path from 'node:path';
import type { AppServices } from '../../core/module.ts';
import { databaseTarget } from '../../core/config.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { localEngineConfinement } from '../engines/confined.ts';
import type { HostPort } from '../sandboxes/local-stream.ts';
import { sandboxChoice } from '../sessions/local-sandbox.ts';
import type { EngineSandbox } from './engines-host.ts';

/** More for the engine's sandbox (a test's stand-in engine script and stand-in provider); never set by the app. */
export interface EngineSandboxExtras {
  readonly readable?: readonly string[];
  readonly egress?: readonly HostPort[];
}

const PLATFORM: Readonly<Partial<Record<NodeJS.Platform, string>>> = { win32: 'Windows', darwin: 'macOS' };

/** Why there is no engine sandbox on this machine, said to the peer. */
export function noSandboxReason(reason: 'off' | 'unavailable', platform: NodeJS.Platform = process.platform): string {
  if (reason === 'off') return 'LOCAL_SANDBOX is off';
  if (platform !== 'linux') return `${PLATFORM[platform] ?? platform} has no local sandbox`;
  return 'bubblewrap cannot make its namespace on this machine';
}

/** This machine's engine sandbox, or why there is none. */
export async function engineSandboxFor(
  app: Pick<AppServices, 'config'>,
  roots: readonly string[],
  extras: EngineSandboxExtras = {},
): Promise<EngineSandbox> {
  const choice = await sandboxChoice(app.config.LOCAL_SANDBOX);
  if (choice.kind === 'direct') return { kind: 'none', reason: noSandboxReason(choice.reason) };
  const accountsRoot = enginesRoot(app);
  const stateBase = path.resolve(accountsRoot, '..', 'swarm-engine-state');
  const target = databaseTarget(app.config);
  const hidden = [
    homedir(),
    accountsRoot,
    stateBase,
    ...roots,
    path.resolve(app.config.STORAGE_LOCAL_DIR),
    ...(!target.url.includes(':memory:') ? [path.dirname(path.resolve(target.url))] : []),
    ...(app.config.LOCAL_VAULT_DIR === undefined ? [] : [path.resolve(app.config.LOCAL_VAULT_DIR)]),
  ];
  return {
    kind: 'ready',
    confine: (peerId, engine) => {
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(peerId)) throw new Error('a peer is named by its id');
      return localEngineConfinement({
        tool: choice.tool,
        engine,
        stateRoot: path.join(stateBase, peerId),
        hidden,
        ...(extras.readable === undefined ? {} : { readable: extras.readable }),
        ...(extras.egress === undefined ? {} : { egress: extras.egress }),
      });
    },
  };
}
