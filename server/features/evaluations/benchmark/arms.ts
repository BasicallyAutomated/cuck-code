/**
 * The benchmark's arms (A5.43; docs/architecture/quality-program.md § The switches): each arm is a set of round two's
 * quality switches, passed to a run so no project setting is touched.
 *
 *  - In-hub (the `app` harness, ./own.ts): the arm becomes the runtime's quality bundle (`armHooks`). The baseline
 *    arm gets NO bundle at all, which is the code exactly as before round two (verify-quality-seams.test.ts).
 *  - A server-run harness (Claude Code, through the CLAUDE lane's hooks): the arm travels as `CUCK_QUALITY_ARM` (JSON)
 *    in the server's environment (`armEnv`), which wins over every project's own values.
 *
 * Names (`parseArmList`): `baseline`, `defaults`, `allOn`, `tierA` (tier A on, the rest off), `tierA-<switch>` (tier A
 * minus one of its own: that item's off arm), `+<switch>` (baseline plus one: add-one screening) and
 * `-<switch>` (all on minus one: leave-one-out), comma separated. An unknown name or switch is refused, never ignored:
 * a run on the wrong arm would give a wrong number, not a failed run.
 */
import {
  addOne,
  isQualitySwitchKey,
  leaveOneOut,
  QUALITY_ARM_ENV,
  QUALITY_ARMS,
  QUALITY_ITEMS,
  QUALITY_SWITCH_KEYS,
  qualityHooks,
  resolveQualitySwitches,
  type QualityArm,
  type QualityHooks,
  type QualityHooksInput,
  type QualitySwitchKey,
  type StartContextSlot,
} from '@cuckcode/agent-runtime/quality';

export type BenchArm = QualityArm;

/** Tier A on, every other switch off: what the program turns on at merge, with nothing of tier B or C. */
export const TIER_A_ARM: BenchArm = {
  name: 'tierA',
  switches: Object.fromEntries(QUALITY_ITEMS.map((item) => [item.key, item.tier === 'A'])),
  knowledgeMode: null,
};

/**
 * Tier A with one of its switches off (`tierA-<switch>`): the off arm of one tier-A item, measured against `tierA`
 * (§3.6's "each tier-A item's off-arm"). A switch outside tier A is refused: tier A has it off already.
 */
export function tierAWithout(key: QualitySwitchKey): BenchArm {
  if (TIER_A_ARM.switches[key] !== true) throw new Error(`${key} is not a tier-A switch (tierA has it off already)`);
  return { name: `tierA-${key}`, switches: { ...TIER_A_ARM.switches, [key]: false }, knowledgeMode: null };
}

/** One arm by its name. */
export function armByName(name: string): BenchArm {
  const text = name.trim();
  if (text === TIER_A_ARM.name) return TIER_A_ARM;
  if (text.startsWith(`${TIER_A_ARM.name}-`)) {
    const key = text.slice(TIER_A_ARM.name.length + 1);
    if (isQualitySwitchKey(key)) return tierAWithout(key);
  }
  if (text in QUALITY_ARMS) return QUALITY_ARMS[text as keyof typeof QUALITY_ARMS];
  const sign = text.slice(0, 1);
  const key = text.slice(1);
  if ((sign === '+' || sign === '-') && isQualitySwitchKey(key)) return sign === '+' ? addOne(key) : leaveOneOut(key);
  throw new Error(
    `no arm is named ${JSON.stringify(text)} (baseline, defaults, allOn, tierA, tierA-<switch>, +<switch>, -<switch>)`,
  );
}

/** `baseline,+syntaxGate,-masking` → the arms, in order, each once. `screen:add-one` and `screen:leave-one-out` expand. */
export function parseArmList(text: string): readonly BenchArm[] {
  const names = text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
  const out: BenchArm[] = [];
  for (const name of names) {
    const expanded =
      name === 'screen:add-one'
        ? QUALITY_SWITCH_KEYS.map(addOne)
        : name === 'screen:leave-one-out'
          ? QUALITY_SWITCH_KEYS.map(leaveOneOut)
          : [armByName(name)];
    for (const arm of expanded) if (!out.some((seen) => seen.name === arm.name)) out.push(arm);
  }
  if (out.length === 0) throw new Error('no arm named');
  return out;
}

/** Whether an arm switches nothing on: the runtime then gets no bundle (the code as before round two). */
export const isBaseline = (arm: BenchArm): boolean =>
  Object.values(resolveQualitySwitches({ arm }).switches).every((on) => !on);

/**
 * The runtime's quality bundle for an arm (the switches pinned to the arm's, every other switch at its default), or
 * undefined for the baseline. `ports` are a host's own (a lane's server state); without them, the runtime's bodies.
 */
export function armHooks(
  arm: BenchArm | null,
  ports: Omit<QualityHooksInput, 'switches'> = {},
): QualityHooks | undefined {
  if (arm === null || isBaseline(arm)) return undefined;
  const switches = resolveQualitySwitches({ arm }).switches;
  return qualityHooks({ ...ports, switches: () => Promise.resolve(switches) });
}

/** The server environment that pins a run to `arm` (`CUCK_QUALITY_ARM`, JSON). */
export const armEnv = (arm: BenchArm): Readonly<Record<string, string>> => ({
  [QUALITY_ARM_ENV]: JSON.stringify({ name: arm.name, switches: arm.switches, knowledgeMode: arm.knowledgeMode }),
});

/**
 * Switches whose REAL body is the runtime's own (a lane replaced the runtime's stub, so a host with no port of its own
 * still runs it). Empty while every runtime body is a stub; the lane that lands one adds its key here, with a proof
 * that a `+<switch>` arm changes what a turn does.
 */
export const RUNTIME_BODIES: ReadonlySet<QualitySwitchKey> = new Set<QualitySwitchKey>([]);

/** The switches each port of a host carries (the ports with no `switch` field of their own). */
const PORT_SWITCHES: Readonly<
  Record<'syntaxGate' | 'testProtect' | 'reviewer' | 'fileState' | 'context', readonly QualitySwitchKey[]>
> = {
  syntaxGate: ['syntaxGate'],
  testProtect: ['testProtect', 'assertionFlags'],
  reviewer: ['diffReviewer'],
  fileState: ['fileStateLedger'],
  context: ['masking', 'recitation'],
};

/**
 * What a bench host gives the runtime: the lanes' ports and their start slots. The composed rules text is not a
 * carrier: an item whose only real part is its line in the rules would be measured without its enforcement, and a
 * screening run would retire an item that was never built.
 */
export interface BenchQualityPorts extends Omit<QualityHooksInput, 'switches'> {
  readonly startSlots?: readonly StartContextSlot[];
}

/** The switches with a real body in a host that gives `ports` (plus the runtime's own, `RUNTIME_BODIES`). */
export function carriedSwitches(ports: BenchQualityPorts): ReadonlySet<QualitySwitchKey> {
  const out = new Set<QualitySwitchKey>(RUNTIME_BODIES);
  for (const [port, keys] of Object.entries(PORT_SWITCHES) as [
    keyof typeof PORT_SWITCHES,
    readonly QualitySwitchKey[],
  ][])
    if (ports[port] !== undefined) for (const key of keys) out.add(key);
  if (ports.doneGate !== undefined) out.add(ports.doneGate.switch);
  for (const gate of ports.stopGates ?? []) out.add(gate.switch);
  for (const slot of ports.startSlots ?? []) if (slot.switch !== null) out.add(slot.switch);
  return out;
}

/** The switches `arm` turns on that no body in the host carries (empty: the arm measures real code). */
export function inertSwitches(arm: BenchArm, carried: ReadonlySet<QualitySwitchKey>): readonly QualitySwitchKey[] {
  const switches = resolveQualitySwitches({ arm }).switches;
  return QUALITY_SWITCH_KEYS.filter((key) => switches[key] && !carried.has(key));
}
