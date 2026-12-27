/**
 * The benchmark's hard spend stop (A5.43; round two's budget: every real-model run passes one). A run is given a cap
 * in dollars (`--max-spend`). Before each trial the cap's remainder is checked: at or past the cap, no new trial
 * starts; a trial that starts gets the remainder (split over the lanes running at once) as its own dollar budget, so
 * the harness's meter stops it `over-budget` mid-turn once the remainder is spent.
 *
 * A cap needs prices. The Fireworks models carry no price in the catalogue (`price: null`, never $0), so a capped run
 * on one must be given the vendor's rates (`--price-in` / `--price-out`, dollars per million tokens): `pricedCatalogue`
 * adds them to that model only. A capped run whose model is still unpriced is refused, never run uncapped.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Catalogue, CatalogueEntry } from '@cuckcode/model-routing';

/** `catalogue` with `modelId` priced at the given rates (its own price, when it has one, is kept unless overridden). */
export function pricedCatalogue(
  catalogue: Catalogue,
  modelId: string,
  rates: { readonly inputPerMTok: number; readonly outputPerMTok: number } | null,
): Catalogue {
  const entry = catalogue.get(modelId);
  if (entry === undefined || rates === null) return catalogue;
  const priced: CatalogueEntry = {
    ...entry,
    price: {
      currency: 'USD',
      inputPerMTok: rates.inputPerMTok,
      outputPerMTok: rates.outputPerMTok,
      cacheReadPerMTok: null,
      cacheWritePerMTok: null,
      effectiveFrom: '2026-11-23',
    },
  };
  return new Map([...catalogue, [modelId, priced]]);
}

/** The cap and what the run has spent so far (an unpriced trial is an error: it would make the cap a guess). */
export class SpendCap {
  readonly cap: number;
  #spent = 0;
  #unpriced = 0;

  constructor(cap: number) {
    this.cap = cap;
  }

  /** Adds one finished trial's dollars (null: the trial reported none). */
  add(costUsd: number | null): void {
    if (costUsd === null) this.#unpriced += 1;
    else this.#spent += costUsd;
  }

  get spent(): number {
    return this.#spent;
  }

  get unpricedTrials(): number {
    return this.#unpriced;
  }

  /** At or past the cap, or an unpriced trial seen: no new trial starts. */
  get exhausted(): boolean {
    return this.#unpriced > 0 || this.#spent >= this.cap;
  }

  /** The dollars one trial may spend when `lanes` trials run at once. */
  budgetFor(lanes: number): number {
    return Math.max(0, this.cap - this.#spent) / Math.max(1, lanes);
  }
}

/** The owner's real-model wallet: a JSON file `{ "remainingUsd": n }`; absent means no wallet (no limit beyond the cap). */
export interface BenchWallet {
  readonly path: string;
  readonly remaining: number;
  /** Takes `usd` out now (a run that dies keeps it spent). */
  reserve(usd: number): void;
  /** Puts back what a run reserved and did not spend. */
  refund(usd: number): void;
}

export function openWallet(file: string): BenchWallet | null {
  if (!existsSync(file)) return null;
  const read = (): number => {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    const value =
      typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>)['remainingUsd'] : undefined;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
      throw new Error(`${file}: remainingUsd is not a number`);
    return value;
  };
  const write = (value: number): void => {
    writeFileSync(file, `${JSON.stringify({ remainingUsd: Math.max(0, Number(value.toFixed(4))) })}\n`);
  };
  return {
    path: file,
    get remaining() {
      return read();
    },
    reserve(usd) {
      write(read() - usd);
    },
    refund(usd) {
      if (usd > 0) write(read() + usd);
    },
  };
}
