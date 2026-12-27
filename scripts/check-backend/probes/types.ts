/**
 * The conformance kit's probe type and shared helpers. Probes live one file per feature (./<feature>.ts, plus
 * ./core.ts for core endpoints) and are composed in ./index.ts, so `pnpm feature:remove <id>` deletes a feature's
 * probes with the rest of its API.
 */
import type { EndpointId } from '../../../src/api/contract/index.ts';

export interface Probe {
  /** Query for the GET probe (replaces the default `{ limit: 20 }`). */
  readonly query?: () => Readonly<Record<string, string | number | boolean>>;
  /** Not probed generically, and why (the report shows it). */
  readonly skip?: string;
  /**
   * `--writes` only: a body that must succeed against a test account (a create or an update that changes nothing
   * lasting). `cleanup` gets the answer and undoes it.
   */
  readonly write?: ProbeWrite & {
    /** More bodies sent the same way, each checked on its own (another kind of the same resource: a spreadsheet). */
    readonly also?: readonly (ProbeWrite & { readonly name: string })[];
  };
}

/** One write a probe sends, and how to undo it. */
export interface ProbeWrite {
  readonly body: () => unknown;
  readonly cleanup?: { readonly endpoint: EndpointId; readonly path: (result: unknown) => Record<string, string> };
}

export type Probes = Partial<Record<EndpointId, Probe>>;

export const DAY_MS = 86_400_000;

/** The `id` of a created resource, for its cleanup call. */
export const idOf = (result: unknown): string => String((result as { readonly id?: unknown }).id);

export const DEFAULT_QUERY = { limit: 20 } as const;
