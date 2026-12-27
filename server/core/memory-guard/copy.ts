/**
 * What the engine says when it holds an agent back or finds itself unprotected, in the three shipped languages. The
 * server's log and the CLI print it; the Code tab shows the reason from its structured kind with the same words.
 */
import type { HoldReason } from './admission.ts';
import type { GroupProblem } from './group.ts';

export type GuardLocale = 'en' | 'es' | 'pt';

const gb = (bytes: number): string => (bytes / 1024 ** 3).toFixed(1);
const pct = (value: number): string => value.toFixed(0);

type HoldTexts = { readonly [K in HoldReason['kind']]: (reason: Extract<HoldReason, { kind: K }>) => string };

interface Texts {
  readonly hold: HoldTexts;
  readonly group: Readonly<Record<GroupProblem, string>>;
  readonly queued: (position: number) => string;
}

export const GUARD_COPY: Readonly<Record<GuardLocale, Texts>> = {
  en: {
    hold: {
      agent_limit: (r) => `${String(r.running)} of ${String(r.limit)} agents are running`,
      machine_pressure: (r) => `the machine is short of memory (stalled ${pct(r.some10)}% of the last 10 s)`,
      engine_pressure: (r) => `the engine is short of memory (stalled ${pct(r.some10)}% of the last 10 s)`,
      engine_memory: (r) =>
        `the engine is using ${gb(r.usedBytes)} of its ${gb(r.capBytes)} GB; the next agent needs about ${gb(r.agentBytes)} GB`,
      machine_memory: (r) =>
        `${gb(r.availableBytes)} GB is free on the machine; the next agent needs about ${gb(r.agentBytes)} GB`,
    },
    group: {
      no_cgroup_v2:
        'The engine cannot see its memory group (no cgroup v2): nothing stops it growing until the machine runs out.',
      not_capped:
        'The engine is not in a capped memory group: if it runs out of memory, the machine kills it with every agent in it. Start it with its launcher or a memory limit.',
      swap_not_capped:
        'The engine’s memory group may grow into swap: set MemorySwapMax=0 (or memswap_limit equal to mem_limit).',
    },
    queued: (position) => `Waiting to start (${String(position)} in line)`,
  },
  es: {
    hold: {
      agent_limit: (r) => `hay ${String(r.running)} de ${String(r.limit)} agentes en marcha`,
      machine_pressure: (r) => `a la máquina le falta memoria (en espera el ${pct(r.some10)} % de los últimos 10 s)`,
      engine_pressure: (r) => `al motor le falta memoria (en espera el ${pct(r.some10)} % de los últimos 10 s)`,
      engine_memory: (r) =>
        `el motor usa ${gb(r.usedBytes)} de sus ${gb(r.capBytes)} GB; el siguiente agente necesita unos ${gb(r.agentBytes)} GB`,
      machine_memory: (r) =>
        `quedan ${gb(r.availableBytes)} GB libres en la máquina; el siguiente agente necesita unos ${gb(r.agentBytes)} GB`,
    },
    group: {
      no_cgroup_v2:
        'El motor no ve su grupo de memoria (sin cgroup v2): nada le impide crecer hasta que la máquina se quede sin memoria.',
      not_capped:
        'El motor no está en un grupo de memoria con límite: si se queda sin memoria, la máquina lo detiene junto con todos sus agentes. Inícielo con su lanzador o con un límite de memoria.',
      swap_not_capped:
        'El grupo de memoria del motor puede crecer en la swap: establezca MemorySwapMax=0 (o memswap_limit igual a mem_limit).',
    },
    queued: (position) => `Esperando para empezar (puesto ${String(position)} en la cola)`,
  },
  pt: {
    hold: {
      agent_limit: (r) => `${String(r.running)} de ${String(r.limit)} agentes estão em execução`,
      machine_pressure: (r) => `a máquina está com pouca memória (em espera ${pct(r.some10)}% dos últimos 10 s)`,
      engine_pressure: (r) => `o motor está com pouca memória (em espera ${pct(r.some10)}% dos últimos 10 s)`,
      engine_memory: (r) =>
        `o motor usa ${gb(r.usedBytes)} dos seus ${gb(r.capBytes)} GB; o próximo agente precisa de cerca de ${gb(r.agentBytes)} GB`,
      machine_memory: (r) =>
        `há ${gb(r.availableBytes)} GB livres na máquina; o próximo agente precisa de cerca de ${gb(r.agentBytes)} GB`,
    },
    group: {
      no_cgroup_v2:
        'O motor não vê o seu grupo de memória (sem cgroup v2): nada o impede de crescer até a máquina ficar sem memória.',
      not_capped:
        'O motor não está num grupo de memória com limite: se ficar sem memória, a máquina encerra-o com todos os seus agentes. Inicie-o com o seu lançador ou com um limite de memória.',
      swap_not_capped:
        'O grupo de memória do motor pode crescer para a swap: defina MemorySwapMax=0 (ou memswap_limit igual a mem_limit).',
    },
    queued: (position) => `À espera para começar (${String(position)}.º na fila)`,
  },
};

/** The reason in words. */
export function holdText(reason: HoldReason, locale: GuardLocale = 'en'): string {
  const hold = GUARD_COPY[locale].hold;
  switch (reason.kind) {
    case 'agent_limit':
      return hold.agent_limit(reason);
    case 'machine_pressure':
      return hold.machine_pressure(reason);
    case 'engine_pressure':
      return hold.engine_pressure(reason);
    case 'engine_memory':
      return hold.engine_memory(reason);
    case 'machine_memory':
      return hold.machine_memory(reason);
  }
}

export const groupText = (problem: GroupProblem, locale: GuardLocale = 'en'): string =>
  GUARD_COPY[locale].group[problem];
