/**
 * Every lesson of the build that made this product, as a rule with its reason (A4g.13): the source of
 * docs/design/BUILD-PROGRAM.md's rules (a test fails when the doc drops a rule or its reason) and of what the template
 * enforces. `where` names the part of the template that holds the rule, or `process` when it binds the people and
 * agents running it.
 *
 * § 0, the working policy (2026-11-17), is NOT written here: it is @cuckcode/agent-runtime's
 * `WORKING_POLICY_RULES` (the one source every session's starting context, the CLI and this template read), mapped
 * to rules below with where the template holds each.
 */
import { WORKING_POLICY_RULES } from '@cuckcode/agent-runtime';

export const RULE_SECTIONS = [
  'policy',
  'busy',
  'ledger',
  'sweep',
  'lanes',
  'merge',
  'gate',
  'machines',
  'supervisor',
  'people',
] as const;
export type RuleSection = (typeof RULE_SECTIONS)[number];

export interface BuildRule {
  readonly id: string;
  readonly section: RuleSection;
  readonly rule: string;
  readonly reason: string;
  readonly where: string;
}

const r = (id: string, section: RuleSection, rule: string, reason: string, where: string): BuildRule => ({
  id,
  section,
  rule,
  reason,
  where,
});

/** A policy rule no step can check: the starter writes it into WORKING-POLICY.md, which every lane session reads. */
const STARTER_POLICY = 'starter.ts (WORKING-POLICY.md, which every lane session starts with)';

/** Where the template holds each working-policy rule (its words are the runtime's). */
const POLICY_WHERE: Readonly<Record<string, string>> = {
  'policy.change': 'bp/checks.ts (mergeCheck: fast checks a change touches), the session’s run_tests',
  'policy.merge': 'bp/checks.ts (mergeCheck follows testPolicy), bp/merge.ts',
  'policy.gate': 'script.ts (shards), bp/gate.ts (runShard)',
  'policy.waits': 'script.ts (the barrier waits on the lanes themselves), heartbeat.ts',
  'policy.results':
    'bp/lanes.ts (undelivered: a lane’s work or fix is done only once its commit is on the lane’s branch and nothing is left uncommitted), script.ts (read: a step with no result stops the run)',
  'policy.restart': 'heartbeat.ts (a resumed run starts from the repository’s state)',
  'policy.dispatcher': 'dispatch.ts',
  'policy.measure': 'script.ts (measure), bp/process.ts (measure, propose)',
  'policy.size': 'bp/checks.ts (mergeCheck: fast checks only), script.ts (shards: heavy proof once per batch)',
  'policy.memory': STARTER_POLICY,
  'policy.containers': STARTER_POLICY,
  'policy.desktop': `dispatch.ts (owner: fewer slots while the person is present), ${STARTER_POLICY}`,
  'policy.private-display': STARTER_POLICY,
  'policy.scripts': STARTER_POLICY,
  'policy.detached-env': STARTER_POLICY,
  'policy.spend': STARTER_POLICY,
  'policy.delivered': STARTER_POLICY,
  'policy.use-it': STARTER_POLICY,
};

/** § 0 as template rules: the policy's own words and reasons, never a second copy. */
const POLICY_RULES: readonly BuildRule[] = WORKING_POLICY_RULES.map((rule) => ({
  id: rule.id,
  section: 'policy',
  rule: rule.rule,
  reason: rule.reason,
  where: POLICY_WHERE[rule.id] ?? 'process',
}));

export const BUILD_RULES: readonly BuildRule[] = [
  ...POLICY_RULES,
  r(
    'busy.soft-barrier',
    'busy',
    'Soft round barriers: a round merges and the next round’s sweep starts once at most 2 of its lanes are still at work; those are carried in flight and merge in a later batch.',
    'A round waited an hour on one lane while every machine idled.',
    'script.ts (rounds), bp/main.ts (sweep: carried lanes)',
  ),
  r(
    'busy.early-base',
    'busy',
    'Cut the next wave’s base as soon as its dependencies are merged, not when this wave’s merges finish; this wave’s later merges flow in at each batch’s first step.',
    'W4 lanes started hours earlier this way.',
    'bp/process.ts (nextBase, flowIn)',
  ),
  r(
    'busy.pressure',
    'busy',
    'Admit jobs on memory pressure, not only free memory: a machine over its pressure line starts nothing new until it falls; treat more slots as an experiment you watch.',
    'Eight slots passed the free-memory gate and still drove 25 GB of swap; the owner felt the machine lag.',
    'dispatch.ts (pressure)',
  ),
  r(
    'ledger.scope',
    'ledger',
    'The ledger is the whole scope: one line per deliverable, each with an id, a wave and a named proof.',
    'Anything not on it is not owed, so nobody argues later about what was promised.',
    'bp/ledger.ts',
  ),
  r(
    'ledger.done',
    'ledger',
    'Done means merged, its proof green, docs, strings in every locale and its AI tool; the tick names the merge commit.',
    'A tick without a merge commit could not be traced back when a line was questioned.',
    'bp/gate.ts (close)',
  ),
  r(
    'ledger.count',
    'ledger',
    'Progress is counted from the ledger, never estimated; no time estimates.',
    'Estimates were wrong every time; counts from the ledger were not.',
    'process',
  ),
  r(
    'ledger.decisions',
    'ledger',
    'Owner decisions live in one file, in the owner’s words, and every wave plan reads it first.',
    'Decisions scattered across chats were re-asked and contradicted.',
    'process',
  ),
  r(
    'ledger.intake',
    'ledger',
    'New work found while building is a sub-line of the line it serves, an Intake item, or a bug reported next door; never fixed in passing.',
    'Fixes in passing collided with the lanes that owned those files.',
    'bp/gate.ts (intake)',
  ),
  r(
    'sweep.ready',
    'sweep',
    'Each round sweeps every not-started line whose dependencies are merged, leaving out lines already in flight.',
    'Waiting for a whole wave to finish before starting dependent lines left machines idle for hours.',
    'bp/ledger.ts (sweepLines)',
  ),
  r(
    'sweep.lanes',
    'sweep',
    'Lanes hold 1–6 lines with disjoint paths, a model tier each, and explicit dependencies between lanes.',
    'Lanes that shared files fought at merge; lanes too big never finished in one sitting.',
    'bp/ledger.ts (sweepLines)',
  ),
  r(
    'lanes.worktree',
    'lanes',
    'One git worktree per lane, branched from the wave’s integration branch; never the main tree.',
    'Sessions sharing one tree committed each other’s changes and tested a tree that kept changing.',
    'bp/lanes.ts (openLane)',
  ),
  r(
    'lanes.database',
    'lanes',
    'Each lane gets its own database, copied from a template in seconds, not built in minutes.',
    'One lane’s schema push dropped another lane’s tables; building each database took minutes.',
    'bp/lanes.ts (openLane)',
  ),
  r(
    'lanes.integrator-files',
    'lanes',
    'Lanes put strings in their own fragment and schema in a pending file; only the integrator edits generated files, merged catalogs, the schema and the version.',
    'Shared files were the source of nearly every merge conflict.',
    'bp/checks.ts (integrator-owned), bp/merge.ts (foldFragments)',
  ),
  r(
    'lanes.progress',
    'lanes',
    'A progress file plus work-in-progress commits, so a killed lane resumes from its tree.',
    'The orchestrator WILL die: memory kills, outages, usage limits.',
    'process',
  ),
  r(
    'lanes.t0',
    'lanes',
    'Test only what changed while working (T0); run the line’s named proof (T1) before finishing.',
    'Full suites inside lanes saturated every machine and proved nothing extra.',
    'process',
  ),
  r(
    'lanes.preflight',
    'lanes',
    'Pre-flight before finishing: merge the latest integration branch into the lane, run the integrator’s own merge check, fix the reds in the lane.',
    'Without it, every batch merge spent 5–6 fix rounds on size budgets, brand checks and removal rules the lane could have fixed.',
    'script.ts (preflight), bp/lanes.ts (checkLane)',
  ),
  r(
    'lanes.dispatcher',
    'lanes',
    'Long jobs go through the dispatcher to any machine, never pinned without a stated reason (Docker, local paths, git history).',
    'Lanes calling one machine directly left the others idle while jobs queued.',
    'dispatch.ts',
  ),
  r(
    'lanes.hermetic',
    'lanes',
    'Tests are hermetic: no browser on a desktop, no writes outside the run folder, no undeclared hosts.',
    'Test tabs opened on the owner’s desktop for hours.',
    'process',
  ),
  r(
    'lanes.designs',
    'lanes',
    'Every design the owner approved (an artifact, a mockup, a board) is a named input of every UI lane, linked in its brief with the screen it must match, and a UI change is reviewed against it by looking at its screenshots side by side with the design.',
    'The owner’s approved UI boards never reached two UI lanes, and both shipped looking nothing like them.',
    'process',
  ),
  r(
    'merge.serial',
    'merge',
    'One integrator per repo, one integration branch, merging in batches of up to about 5 with ONE merge check per batch.',
    'Merging one lane at a time took 30–60 minutes per lane, one after another.',
    'bp/merge.ts (mergeBatch)',
  ),
  r(
    'merge.trace',
    'merge',
    'A red is traced to its lane by its files; merge-caused reds are fixed on the integration branch, lane-caused ones that cannot be fixed fast are reverted and sent back.',
    'Guessing which lane broke a batch reverted the wrong work.',
    'bp/merge.ts (culprits)',
  ),
  r(
    'merge.generated',
    'merge',
    'When two branches fixed the same generated files or the same small findings independently, take one side and regenerate the generated outputs; never hand-merge generated files.',
    'Six conflicts in one merge were all the same lint, brand and docs findings fixed twice.',
    'process',
  ),
  r(
    'merge.targeted',
    'merge',
    'The merge check is targeted: the typecheck, the affected tests and only the gate shards whose declared inputs the change touches.',
    'Broad merge checks ran 11–15 of 26 gate shards at every merge: 26 machine-hours in 15 hours.',
    'bp/checks.ts (mergeCheck)',
  ),
  r(
    'merge.priority',
    'merge',
    'A merge check outranks a lane’s pre-flight check of the same tier.',
    'A merge’s check waited 35+ minutes, first in first out, behind about 100 pre-flight jobs queued earlier.',
    'dispatch.ts (priority)',
  ),
  r(
    'merge.batch-forms',
    'merge',
    'Let ready lanes join before a batch starts; repos merge in parallel.',
    'A batch that started as the first lane was ready made every later lane wait a whole check.',
    'script.ts (merge after the lanes)',
  ),
  r(
    'merge.releases',
    'merge',
    'Releases between rounds are declared dependencies, split per repo.',
    'One repo’s merge waited hours on another repo’s batches that shared its marker.',
    'bp/ledger.ts (deps), script.ts (rounds)',
  ),
  r(
    'merge.main',
    'merge',
    'The base branch moves only after a green wave gate, and only when the owner’s deploy plan wants it.',
    'Main is “what is deployed” while a deploy is held; moving it early broke that.',
    'bp/gate.ts (moveBase)',
  ),
  r(
    'gate.once',
    'gate',
    'The full gate runs once per wave, in parallel shards across every machine, none longer than about 10 minutes.',
    'Unsplit 30–75-minute shards made one gate run take 4 hours.',
    'script.ts (shards)',
  ),
  r(
    'gate.cache',
    'gate',
    'Shards are cached by input hash, and a red re-runs only what its fix changed.',
    'Re-running every shard after a one-line fix cost hours.',
    'bp/gate.ts (runShard)',
  ),
  r(
    'gate.fold',
    'gate',
    'Fold a gate that no longer unblocks anything into the next wave’s gate.',
    'A W2 gate ran for hours after its deploy was held and its merges were done.',
    'process',
  ),
  r(
    'gate.visual',
    'gate',
    'Visual baselines are regenerated by the lane that changes the design, by decision, never chased in the gate.',
    'Chasing baselines in the gate blocked every merge for one designer’s change.',
    'process',
  ),
  r(
    'machines.queue',
    'machines',
    'One dispatcher queue across all machines, with per-machine reserves for interactive checks and urgent tooling fixes first (quick checks only).',
    'Gate runs took every slot and stalled every lane’s quick checks for hours.',
    'dispatch.ts',
  ),
  r(
    'machines.soft-pins',
    'machines',
    'Soft pins: prefer a machine, spill to a fit one after a wait; a hard pin needs a stated reason.',
    'Unexplained pins kept jobs waiting while other machines sat idle.',
    'dispatch.ts (fitNow)',
  ),
  r(
    'machines.load',
    'machines',
    'Load-aware spill: a load-sensitive job may use a busy machine only while it is quiet.',
    'Browser tests timed out on a loaded machine and were re-run for nothing.',
    'dispatch.ts (fitNow)',
  ),
  r(
    'machines.fitness',
    'machines',
    'Capability fitness (git history, Docker, browsers) is checked before a job is placed.',
    'Jobs placed on machines without Docker or git history failed after waiting their turn.',
    'dispatch.ts (fitNow)',
  ),
  r(
    'machines.notes',
    'machines',
    'Every quirk an agent or person learns goes on the machine as a note, handed to the next agent placing work there.',
    'The same quirks were rediscovered by every new session.',
    'dispatch.ts (notes)',
  ),
  r(
    'machines.owner-first',
    'machines',
    'Owner-first on a person’s own machine: lower priority, half the machine while they are present, presence read from a real input-idle signal in their session.',
    'The Windows PC read “present” all night because quser shows the console’s idle time as “none”, so 3 of 4 slots sat idle.',
    'dispatch.ts (owner)',
  ),
  r(
    'machines.capped',
    'machines',
    'The engine’s own process is capped; anything long-lived an agent starts runs in its own capped group.',
    'A VM booted inside the lead’s window got the whole session killed for memory.',
    'process',
  ),
  r(
    'machines.orphans',
    'machines',
    'Every job has a heartbeat lease; when its owner dies, results are kept, servers stopped, slots freed.',
    'Dead sessions held slots and servers for hours.',
    'heartbeat.ts',
  ),
  r(
    'machines.tooling',
    'machines',
    'Tooling changes are tested on a replay of a recorded busy queue, clients are versioned, and a change rolls back in one command.',
    'Live patches to the dispatcher caused most of one day’s stalls.',
    'process',
  ),
  r(
    'machines.idle',
    'machines',
    'No machine sits idle while fit work waits.',
    'Rig starvation on 2026-11-15: jobs queued on one machine while two others had free slots.',
    'dispatch.ts (idleWhileFitWaits)',
  ),
  r(
    'supervisor.heartbeat',
    'supervisor',
    'Every ~20 minutes, watched or not: resume what an outage, API error, usage limit or session death stopped; flag quiet or stuck agents; release declared dependencies; start the next round; report what moved.',
    'An outage stopped everything overnight and nobody resumed it.',
    'heartbeat.ts',
  ),
  r(
    'supervisor.no-slow-fixes',
    'supervisor',
    'No rule changes “because it is slow”: only for something broken, tested on one job first.',
    'Rules changed for speed broke what the old rule protected.',
    'process',
  ),
  r(
    'supervisor.progress',
    'supervisor',
    'A live progress page counted from the ledger, with each lane’s step and what each blocked item waits on.',
    'People asked “how far along?” and got guesses.',
    'process',
  ),
  r(
    'people.ask',
    'people',
    'Ask the owner only at wave boundaries, batching questions with a labelled assumption each; never end on a question nobody can answer.',
    'Lanes stopped and waited on questions nobody was awake to answer.',
    'process',
  ),
  r(
    'people.cards',
    'people',
    'Anything handed back for a person to run is a card with Run and Copy, never text to retype.',
    'Retyped commands were mistyped.',
    'process',
  ),
  r(
    'people.deploys',
    'people',
    'Deploys need the owner’s go-ahead in that turn and run in their own capped unit with the log kept.',
    'A deploy inferred from a build request went live unasked.',
    'process',
  ),
];
