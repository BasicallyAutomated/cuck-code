/**
 * The credentials broker: where a value meets a tool call, and nowhere else.
 *
 *  - RULES, at the moment of use: the credential is the person's, its tools include this one, the session's project is
 *    one it allows, an http request's host is one of its hosts. Every refusal is audited (./service.ts › recordUse).
 *  - FIRST USE in a session asks the PERSON (`ask`: the tool context's `askPerson`, a card whatever the mode), unless
 *    the credential is trusted. "Allow for this session" is remembered per ROOT session, so a crew member or a parent's
 *    worker uses it within the same rules and approvals as its parent, never wider.
 *  - DELIVERY: a command gets a one-time TICKET in its request (`CC_EXEC_SLOT`); this machine's process runner
 *    (`credentialProcesses`) redeems it as the child's ENVIRONMENT, just before the spawn, and scrubs its stdout and
 *    stderr as they stream (a value split across chunks included). An http request is filled in on the server
 *    (./http.ts). A value never travels in a command line, a tool input, the transcript or the journal.
 *  - SCRUB: every result of the session's tool host passes through `credentialRedaction` (all of the person's
 *    credentials, every encoding), so a value a command wrote into a file and a later read returns is caught too.
 *
 * A credential kept in the AutoHUB (`source = 'hub'`) is revealed over the link for the one call (./hub.ts) and held
 * nowhere after it, except as the scrubber's patterns in this process's memory.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { AgentSession } from '@cuckcode/agent-runtime';
import {
  CREDENTIAL_TICKET_VARIABLE,
  type CredentialAccess,
  type CredentialAsk,
  type CredentialExec,
  type CredentialName,
  type CredentialRefusal,
} from '@cuckcode/agent-runtime/tools';
import type { CredentialTool } from '../../../src/api/contract/index.ts';
import type { HostProcesses, ProcessExit, ProcessSpec } from '../../../packages/tool-host/src/host/types.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { SecretRegistry, StreamRedactor, type Secret } from '../../core/secrets/index.ts';
import type { SecretEnvSource } from '../project-secrets/env.ts';
import { adoptHubSharesByName, adoptRefusal, hubSharesNotLinked, type AdoptOutcome } from './adopt.ts';
import {
  deliveredValues,
  envNamesOf,
  execEnv,
  placeholdersOf,
  registerValues,
  specsOf,
  type FieldValues,
} from './fields.ts';
import { revealHub } from './hub.ts';
import { sendRequest } from './http.ts';
import { openStored, recordUse, rowsOf, storeRevision, toView, type CredentialRow, type StoreEnv } from './service.ts';

const TICKET_TTL_MS = 120_000;
/** The most a card shows; a command longer than this is refused rather than shown cut (the person approves all of it). */
export const MAX_CARD_CHARS = 6000;

/**
 * The proof's mutants (./verify-credentials.test.ts through ./testing/engine-child.ts), each a break the proof must
 * catch: the values put into the command TEXT, the session's scrub skipped, an http credential's host rule skipped.
 * Never set by the app.
 */
export type CredentialMutant = 'commandText' | 'scrubSkipped' | 'hostRuleSkipped';
let mutant: CredentialMutant | null = null;
export function setCredentialMutant(next: CredentialMutant | null): void {
  mutant = next;
}
export const credentialMutant = (): CredentialMutant | null => mutant;

interface Ticket {
  readonly projectId: string;
  readonly env: Readonly<Record<string, string>>;
  readonly registry: SecretRegistry;
  readonly expiresAt: number;
  taken: boolean;
}

interface BrokerState {
  /**
   * Root session → what the person allowed for it: a credential for a host (http, browser) or for one exact command
   * (exec), never a credential for every use.
   */
  readonly approvals: Map<string, Set<string>>;
  readonly tickets: Map<string, Ticket>;
  /** Hub values seen in this process, as scrub patterns only. */
  readonly hubSeen: SecretRegistry;
  /** Per person: every stored credential's patterns, at a store revision. */
  readonly scrubCache: Map<string, { readonly revision: number; readonly registry: SecretRegistry }>;
}

const states = new WeakMap<AppServices, BrokerState>();
function stateOf(services: AppServices): BrokerState {
  let state = states.get(services);
  if (state === undefined) {
    state = { approvals: new Map(), tickets: new Map(), hubSeen: new SecretRegistry(), scrubCache: new Map() };
    states.set(services, state);
  }
  return state;
}

const rootSessionOf = (session: AgentSession): string =>
  'sessionId' in session.ledger && typeof session.ledger.sessionId === 'string' ? session.ledger.sessionId : session.id;

const envOf = (services: AppServices): StoreEnv => ({ db: services.db, services });

const projectAllowed = (row: CredentialRow, projectId: string): boolean =>
  row.project_ids === null || row.project_ids.includes(projectId);

/** One credential opened for one call: its delivered values (a TOTP code, not its seed) and its scrub patterns. */
export interface OpenedCredential {
  readonly row: CredentialRow;
  readonly values: FieldValues;
}

type Refused = CredentialRefusal;
const refuse = (reason: Refused['reason'], message: string): Refused => ({ ok: false, reason, message });

export interface UseContext {
  readonly services: AppServices;
  readonly principal: Principal;
  readonly session: AgentSession;
  readonly tool: CredentialTool;
  readonly host: string | null;
  /** What the usage log and an http card say was done (an exec's is its scrubbed command). */
  readonly detail: string;
  /** exec: the command text the card shows, scrubbed, and where it runs. */
  readonly command?: { readonly text: string; readonly cwd: string | null };
  readonly ask: CredentialAsk;
  readonly signal: AbortSignal;
}

/**
 * Checks each named credential's rules, asks the person where its first use needs it, and opens it. Answers the
 * opened credentials by name with a registry of everything they hold, or the first refusal (nothing opened).
 */
export async function openForUse(
  use: UseContext,
  names: readonly string[],
  hostAllowed: (row: CredentialRow) => boolean = () => true,
  /** A further rule of the call itself: a sentence when the credential may not be used so, else null. */
  otherRule: (row: CredentialRow) => string | null = () => null,
): Promise<
  | { readonly ok: true; readonly opened: ReadonlyMap<string, OpenedCredential>; readonly registry: SecretRegistry }
  | Refused
> {
  const { services, principal, session } = use;
  const state = stateOf(services);
  let rows = new Map((await rowsOf(envOf(services), principal.userId)).map((row) => [row.name, row]));
  // A name the hub shares and the person has not linked yet is linked now, for this project and use (./adopt.ts).
  const unknown = [...new Set(names)].filter((name) => !rows.has(name));
  const adopted: ReadonlyMap<string, AdoptOutcome> =
    unknown.length === 0
      ? new Map()
      : await adoptHubSharesByName(services, envOf(services), principal.userId, unknown, {
          projectId: session.projectId,
          tool: use.tool,
          host: use.host,
        });
  if ([...adopted.values()].includes('linked'))
    rows = new Map((await rowsOf(envOf(services), principal.userId)).map((row) => [row.name, row]));
  const audit = (row: CredentialRow, outcome: 'used' | 'refused' | 'declined' | 'failed', detail: string) =>
    recordUse(envOf(services), {
      credentialId: row.id,
      userId: principal.userId,
      sessionId: rootSessionOf(session),
      projectId: session.projectId,
      tool: use.tool,
      host: use.host,
      outcome,
      detail,
    });
  const wanted: CredentialRow[] = [];
  for (const name of [...new Set(names)]) {
    const row = rows.get(name);
    if (row === undefined) return refuse('invalid', adoptRefusal(name, adopted.get(name)));
    if (!row.tools.includes(use.tool)) {
      await audit(row, 'refused', `not allowed for ${use.tool}`);
      return refuse(
        'refused',
        `${name} may not be used by ${use.tool === 'exec' ? 'commands' : `${use.tool} requests`}.`,
      );
    }
    if (!projectAllowed(row, session.projectId)) {
      await audit(row, 'refused', 'not allowed in this project');
      return refuse('refused', `${name} may not be used in this project.`);
    }
    if (mutant !== 'hostRuleSkipped' && !hostAllowed(row)) {
      await audit(row, 'refused', `${use.host ?? 'that host'} is not one of its hosts`);
      return refuse(
        'refused',
        `${name} may not be sent to ${use.host ?? 'that host'}: its hosts are ${row.hosts.join(', ') || 'none'}.`,
      );
    }
    const broken = otherRule(row);
    if (broken !== null) {
      await audit(row, 'refused', broken.slice(0, 200));
      return refuse('refused', broken);
    }
    wanted.push(row);
  }
  const root = rootSessionOf(session);
  const allowed = state.approvals.get(root) ?? new Set<string>();
  // What an approval covers: a credential, for exec this exact command in this folder, for the others this host.
  const scope =
    use.tool === 'exec'
      ? `exec|${createHash('sha256')
          .update(`${use.command?.cwd ?? ''}\0${use.command?.text ?? ''}`)
          .digest('hex')}`
      : `${use.tool}|${use.host ?? ''}`;
  const unasked = wanted.filter((row) => !row.trusted && !allowed.has(`${row.id}|${scope}`));
  if (unasked.length > 0) {
    if (use.ask === null) {
      await audit(unasked[0] as CredentialRow, 'refused', 'nobody to ask about its use');
      return refuse(
        'refused',
        `${unasked.map((row) => row.name).join(', ')}: its use needs the person's approval, and nobody can be asked here.`,
      );
    }
    const which = unasked.map((row) => `${row.name} (${row.type})`).join(', ');
    const target =
      use.tool === 'exec'
        ? `Run this command with the credential ${which}: it holds the real value.\n${use.command?.text ?? ''}${
            use.command?.cwd == null ? '' : `\n(in ${use.command.cwd})`
          }`
        : `Use the credential ${which} in ${use.tool} to ${use.host ?? ''}: ${use.detail}`;
    const decision = await use.ask(
      target.slice(0, MAX_CARD_CHARS),
      use.tool === 'exec'
        ? 'a command that is given a stored credential'
        : 'the use of a stored credential by an http request',
    );
    if (decision === 'deny') {
      for (const row of unasked) await audit(row, 'declined', 'the person declined');
      return refuse('refused', `The person declined the use of ${unasked.map((row) => row.name).join(', ')}.`);
    }
    if (decision === 'allow_session') {
      for (const row of unasked) allowed.add(`${row.id}|${scope}`);
      state.approvals.set(root, allowed);
    }
  }
  const opened = new Map<string, OpenedCredential>();
  const registry = new SecretRegistry();
  for (const row of wanted) {
    const stored =
      row.source === 'hub'
        ? await revealHub(
            services,
            row,
            { tool: use.tool, host: use.host, projectId: session.projectId, sessionId: root },
            use.signal,
            principal.userId,
          )
        : openStored(services, row);
    if (stored === null || typeof stored === 'string') {
      await audit(row, 'failed', typeof stored === 'string' ? stored : 'could not be opened');
      return refuse(
        'failed',
        typeof stored === 'string'
          ? `${row.name}: ${stored}`
          : `${row.name} could not be opened (the app secret changed?): replace its value.`,
      );
    }
    registerValues(registry, row.type, row.name, stored);
    if (row.source === 'hub') registerValues(state.hubSeen, row.type, row.name, stored);
    // A hub login's `totp` is already the current code (AutoHUB computes it): never a seed to turn into one here.
    opened.set(row.name, {
      row,
      values: row.source === 'hub' ? stored : await deliveredValues(row.type, stored, services.now().getTime()),
    });
  }
  for (const row of wanted) await audit(row, 'used', use.detail);
  return { ok: true, opened, registry };
}

/** The tools' access for `principal` (the server's credentials module; lent unchanged to Claude Code runs). */
export function credentialAccessFor(services: AppServices, principal: Principal): CredentialAccess {
  return {
    async list(session) {
      const rows = await rowsOf(envOf(services), principal.userId);
      const credentials: CredentialName[] = rows.map((row) => {
        const view = toView(row);
        return {
          name: row.name,
          type: row.type,
          description: row.description,
          placeholders: view.placeholders,
          env: view.env,
          tools: row.tools,
          hosts: row.hosts,
          usableHere: projectAllowed(row, session.projectId),
          asksFirstUse: !row.trusted,
          source: row.source,
        };
      });
      // What a linked AutoHUB shares and is not linked here yet (one report): its first use links it (./adopt.ts).
      // A hub that cannot be asked lists nothing more; a value is never asked for.
      const shared = await hubSharesNotLinked(services, envOf(services), principal.userId, rows);
      for (const offer of shared.offers) {
        // The fields it will show once linked (./service.ts › linkHub): the type's required ones; an env set's
        // variables are unknown until it is used.
        const present =
          offer.type === 'env_set'
            ? []
            : specsOf(offer.type, [])
                .filter((spec) => spec.required)
                .map((spec) => spec.key);
        credentials.push({
          name: offer.name,
          type: offer.type,
          description: offer.description,
          placeholders: placeholdersOf(offer.type, offer.name, present),
          env: envNamesOf(offer.type, offer.name, present),
          tools: ['exec', 'http', 'browser'],
          hosts: [],
          usableHere: true,
          asksFirstUse: true,
          source: 'hub',
          sharedNotLinked: true,
        });
      }
      return { ok: true, credentials };
    },
    async openForExec(session, names, command, ask, signal): Promise<CredentialExec | Refused> {
      const shown = (await scrubRegistryOf(services, principal.userId)).scrub(command.text);
      if (shown.length > MAX_CARD_CHARS - 400)
        return refuse(
          'invalid',
          'That command is too long for the person to read and approve: put it in a script file in the project, ' +
            'then run the script.',
        );
      const result = await openForUse(
        {
          services,
          principal,
          session,
          tool: 'exec',
          host: null,
          detail: `$ ${shown}`.slice(0, 480),
          command: { text: shown, cwd: command.cwd },
          ask,
          signal,
        },
        names,
      );
      if (!result.ok) return result;
      const env = execEnv(
        new Map([...result.opened].map(([name, item]) => [name, { type: item.row.type, values: item.values }])),
      );
      const ticket = `cct-${randomBytes(18).toString('base64url')}`;
      const state = stateOf(services);
      const entry: Ticket = {
        projectId: session.projectId,
        env,
        registry: result.registry,
        expiresAt: Date.now() + TICKET_TTL_MS,
        taken: false,
      };
      state.tickets.set(ticket, entry);
      return {
        ok: true,
        ticket,
        env: Object.keys(env),
        scrub: (text) => result.registry.scrub(text),
        finish() {
          state.tickets.delete(ticket);
          return entry.taken;
        },
      };
    },
    http: (session, request, ask, signal) => sendRequest({ services, principal, session, ask, signal }, request),
  };
}

/** Takes a ticket once, for a command in `projectId`. */
function redeem(services: AppServices, ticket: string, projectId: string): Ticket | null {
  const state = stateOf(services);
  const entry = state.tickets.get(ticket);
  if (entry === undefined || entry.taken || entry.projectId !== projectId || entry.expiresAt < Date.now()) return null;
  entry.taken = true;
  state.tickets.delete(ticket);
  return entry;
}

/**
 * This machine's process runner for a session's commands in `projectId`, with credentials: a command whose request
 * carries a ticket gets the ticket's values in its ENVIRONMENT (never its command line), and its output is scrubbed of
 * them as it streams. The ticket variable never reaches the child. Long-lived children never get credentials.
 *
 * A command without a ticket runs through `inner`; one with a redeemed ticket through `credentialed` (local mode: the
 * sandbox WITHOUT the network, whatever the session's mode gives its other commands, ../sessions/hosting.ts), so the
 * value it holds cannot be sent to a host the credential does not allow.
 */
export function credentialProcesses(
  services: AppServices,
  projectId: string,
  inner: HostProcesses,
  credentialed: HostProcesses = inner,
): HostProcesses {
  const strip = (spec: ProcessSpec): { readonly spec: ProcessSpec; readonly ticket: string | null } => {
    const { [CREDENTIAL_TICKET_VARIABLE]: ticket, ...env } = spec.env;
    return { spec: { ...spec, env }, ticket: ticket ?? null };
  };
  return {
    quote: (argument) => inner.quote(argument),
    async run(given: ProcessSpec): Promise<ProcessExit> {
      const { spec, ticket } = strip(given);
      const entry = ticket === null ? null : redeem(services, ticket, projectId);
      if (entry === null) return inner.run(spec);
      const decoders = { stdout: new TextDecoder(), stderr: new TextDecoder() };
      const redactors = {
        stdout: new StreamRedactor(entry.registry, (text) => {
          spec.onOutput('stdout', text);
        }),
        stderr: new StreamRedactor(entry.registry, (text) => {
          spec.onOutput('stderr', text);
        }),
      };
      try {
        const command =
          mutant === 'commandText'
            ? `${Object.entries(entry.env)
                .map(([name, value]) => `${name}=${credentialed.quote(value)}`)
                .join(' ')} ${spec.command}`
            : spec.command;
        return await credentialed.run({
          ...spec,
          command,
          env: { ...spec.env, ...entry.env },
          onOutput: (stream, chunk) => {
            redactors[stream].write(
              typeof chunk === 'string' ? chunk : decoders[stream].decode(chunk, { stream: true }),
            );
          },
        });
      } finally {
        for (const stream of ['stdout', 'stderr'] as const) {
          const rest = decoders[stream].decode();
          if (rest !== '') redactors[stream].write(rest);
          redactors[stream].flush();
        }
      }
    },
    longLived:
      inner.longLived === undefined
        ? undefined
        : {
            quote: (argument) => inner.quote(argument),
            run: (spec) => (inner.longLived ?? inner).run(strip(spec).spec),
          },
  };
}

/** Every stored credential of `userId` (and the hub values seen), as one registry; rebuilt when the store changes. */
async function scrubRegistryOf(services: AppServices, userId: string): Promise<SecretRegistry> {
  const state = stateOf(services);
  const revision = storeRevision(services);
  const cached = state.scrubCache.get(userId);
  if (cached?.revision === revision) {
    cached.registry.absorb(state.hubSeen);
    return cached.registry;
  }
  const registry = new SecretRegistry();
  for (const row of await rowsOf(envOf(services), userId)) {
    if (row.source !== 'app') continue;
    const values = openStored(services, row);
    if (values !== null) registerValues(registry, row.type, row.name, values);
  }
  registry.absorb(state.hubSeen);
  state.scrubCache.set(userId, { revision, registry });
  return registry;
}

/**
 * The session tool host's scrub (the `redactingToolHost` source, ../project-secrets/tool-host.ts): every result is
 * scrubbed of all of the person's credentials, so a value a command left in a file never comes back through a read.
 * It delivers nothing (`resolve` is empty): delivery is the ticket's.
 */
export function credentialRedaction(services: AppServices, principal: Principal): SecretEnvSource {
  return {
    names: () => Promise.resolve([]),
    resolve: () => Promise.resolve(new Map<string, Secret>()),
    redactor: () =>
      mutant === 'scrubSkipped' ? Promise.resolve(new SecretRegistry()) : scrubRegistryOf(services, principal.userId),
  };
}

/** Test seam: forget the session approvals (a new launch forgets them too: they live in memory). */
export function forgetApprovals(services: AppServices): void {
  stateOf(services).approvals.clear();
}

/** Test seam: a ticket for `env` in `projectId`, as `openForExec` mints one (the unit proof of the runner). */
export function testTicket(
  services: AppServices,
  projectId: string,
  env: Readonly<Record<string, string>>,
  registry: SecretRegistry,
): string {
  const ticket = `cct-${randomBytes(18).toString('base64url')}`;
  stateOf(services).tickets.set(ticket, {
    projectId,
    env,
    registry,
    expiresAt: Date.now() + TICKET_TTL_MS,
    taken: false,
  });
  return ticket;
}
