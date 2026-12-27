/**
 * The price table (the Sample site review 2026-11-25, plan item 15: GLM 5.3 ran 2.49M input tokens and HY4 Flash
 * ran the supervisor with no price, so the recorded spend was a fraction of the real one).
 *
 *  - GLM 5.3 and HY4 Flash price at Fireworks' published rates, cached input at its own rate;
 *  - a model Fireworks lists that the shipped catalogue does not name is priced from the published list (the live
 *    catalogue's entry), and one the list lacks stays null (the ledger names the gap, never a zero);
 *  - every shipped entry has a price or is named in UNPRICED_MODELS with why; the negative control is an unpriced
 *    entry nobody named, which the same check catches.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ANTHROPIC_PRICES,
  costOf,
  DEFAULT_CATALOGUE,
  publishedPrice,
  UNPRICED_MODELS,
  type CatalogueEntry,
} from '@cuckcode/model-routing';
import { entriesFor } from '../../../server/core/llm/live-catalogue.ts';

const entry = (id: string): CatalogueEntry => {
  const found = DEFAULT_CATALOGUE.find((model) => model.id === id);
  if (found === undefined) throw new Error(`${id} is not shipped`);
  return found;
};

/** The shipped entries with no price and no written reason. */
const unexplained = (entries: readonly CatalogueEntry[], reasons: Readonly<Record<string, string>>): string[] =>
  entries.filter((model) => model.price === null && reasons[model.id] === undefined).map((model) => model.id);

describe('the price table', () => {
  it('GLM 5.3 is priced at Fireworks’ rates: the review’s 51 coder calls cost about $3.65, not $0', () => {
    const glm = entry('fireworks/glm-5p3');
    expect(glm.price).toMatchObject({ inputPerMTok: 1.4, outputPerMTok: 4.4, cacheReadPerMTok: 0.26 });
    const cost = costOf(glm, { inputTokens: 2_487_079, outputTokens: 38_756 });
    expect(cost).not.toBeNull();
    expect(cost ?? 0).toBeCloseTo(2.487079 * 1.4 + 0.038756 * 4.4, 6);
    // a cached read is priced at the cached rate, not as plain input
    expect(costOf(glm, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 })).toBeCloseTo(0.26, 9);
  });

  it('GLM 5.3 Flash keeps its $0.15 / $0.50 and gains its cached rate', () => {
    expect(entry('fireworks/glm-5p3-flash').price).toMatchObject({
      inputPerMTok: 0.15,
      outputPerMTok: 0.5,
      cacheReadPerMTok: 0.03,
    });
  });

  it('HY4 Flash, listed by Fireworks but not shipped, is priced from the published list', () => {
    expect(publishedPrice('fireworks', 'accounts/fireworks/models/hy4-flash')).toMatchObject({
      inputPerMTok: 0.07,
      outputPerMTok: 0.281,
      cacheReadPerMTok: 0.003,
    });
    const { entries } = entriesFor({ vendor: 'fireworks', prefix: 'fireworks' }, [
      { vendorModel: 'accounts/fireworks/models/hy4-flash', kind: 'chat', capabilities: ['tools'] },
      { vendorModel: 'accounts/fireworks/models/not-on-the-list', kind: 'chat', capabilities: ['tools'] },
    ]);
    const hy4 = entries.find((model) => model.vendorModel.endsWith('/hy4-flash'));
    expect(hy4?.tier).toBe('fast'); // what made the supervisor pick it
    expect(hy4?.price?.inputPerMTok).toBe(0.07);
    // control: a listed model the price list does not have stays unpriced (null), never $0
    expect(entries.find((model) => model.vendorModel.endsWith('/not-on-the-list'))?.price).toBeNull();
    // another vendor's model of the same name is not given Fireworks' price
    expect(publishedPrice('openai-compatible', 'accounts/fireworks/models/hy4-flash')).toBeNull();
  });

  it('every shipped model has a price or a written reason it has none', () => {
    expect(unexplained(DEFAULT_CATALOGUE, UNPRICED_MODELS)).toEqual([]);
    // and the list names only shipped models that really are unpriced (a priced one there is a stale line)
    for (const id of Object.keys(UNPRICED_MODELS)) expect(entry(id).price, id).toBeNull();
  });

  it('control: an unpriced model nobody explained is caught', () => {
    const stray: CatalogueEntry = { ...entry('fireworks/glm-5p3'), id: 'fireworks/stray', price: null };
    expect(unexplained([...DEFAULT_CATALOGUE, stray], UNPRICED_MODELS)).toEqual(['fireworks/stray']);
  });
});

/**
 * Anthropic's published prices (https://platform.claude.com/docs/en/about-claude/pricing, read 2026-12-02 and again
 * 2026-12-09, unchanged). The
 * catalogue carried the previous generation's: Opus 5.5 3.75x, Sonnet 5.5 1.5x and Haiku 5.5 10x too high (spend
 * tripwire research §2: billed Sonnet 5.5 rows read $10.68 for $7.12 of real spend).
 */
describe('Anthropic 5.5 prices', () => {
  it.each([
    ['anthropic/claude-opus-5-5', 4, 20, 0.2, 5],
    ['anthropic/claude-sonnet-5-5', 2, 10, 0.1, 2.5],
    ['anthropic/claude-haiku-5-5', 0.1, 0.5, 0.01, 0.125],
    ['anthropic/claude-fable-5-1', 10, 50, 0.25, 12.5],
    ['anthropic/claude-fable-5-2', 8, 40, 0.2, 10],
  ])('%s is priced at $%s in / $%s out / $%s cache read / $%s cache write', (id, input, output, read, write) => {
    expect(entry(id).price).toMatchObject({
      inputPerMTok: input,
      outputPerMTok: output,
      cacheReadPerMTok: read,
      cacheWritePerMTok: write,
    });
  });

  it('a long reply (Opus 5.5, 5-minute writes) prices to $15.65, not the old table’s $106.18', () => {
    const usage = { inputTokens: 242, cacheReadTokens: 63_311_647, cacheWriteTokens: 183_795, outputTokens: 103_551 };
    expect(costOf(entry('anthropic/claude-opus-5-5'), usage)).toBeCloseTo(15.6533, 3);
  });
});

/**
 * Every Anthropic model the app prices, against the pricing page as read 2026-12-21 (written out here by hand, not
 * derived from the catalogue): input, output, cache hit, 5-minute cache write. A 5-minute write is 1.25x input on
 * every model; a cache hit 0.1x, except Opus and Sonnet 5.5 and 5.6 (0.05x) and Fable 5.1 and 5.2 (0.025x).
 */
describe('Anthropic published price list', () => {
  const PAGE_2026_12_21: readonly (readonly [string, number, number, number, number])[] = [
    ['claude-fable-5-2', 8, 40, 0.2, 10],
    ['claude-fable-5-1', 10, 50, 0.25, 12.5],
    ['claude-fable-5', 10, 50, 1, 12.5],
    ['claude-opus-5-6', 4, 20, 0.2, 5],
    ['claude-opus-5-5', 4, 20, 0.2, 5],
    ['claude-opus-5', 5, 25, 0.5, 6.25],
    ['claude-opus-4-8', 5, 25, 0.5, 6.25],
    ['claude-opus-4-7', 5, 25, 0.5, 6.25],
    ['claude-opus-4-6', 5, 25, 0.5, 6.25],
    ['claude-opus-4-5', 5, 25, 0.5, 6.25],
    ['claude-sonnet-5-6', 2, 10, 0.1, 2.5],
    ['claude-sonnet-5-5', 2, 10, 0.1, 2.5],
    ['claude-sonnet-5', 2, 10, 0.2, 2.5],
    ['claude-sonnet-4-6', 3, 15, 0.3, 3.75],
    ['claude-haiku-5-5', 0.1, 0.5, 0.01, 0.125],
    ['claude-haiku-4-5', 1, 5, 0.1, 1.25],
  ];

  it('holds exactly the page’s rows, no more', () => {
    expect(Object.keys(ANTHROPIC_PRICES).sort()).toEqual(PAGE_2026_12_21.map(([id]) => id).sort());
  });

  it.each(PAGE_2026_12_21)(
    '%s: $%s in / $%s out / $%s cache hit / $%s 5-minute write',
    (id, input, output, read, write) => {
      expect(ANTHROPIC_PRICES[id]).toMatchObject({
        currency: 'USD',
        inputPerMTok: input,
        outputPerMTok: output,
        cacheReadPerMTok: read,
        cacheWritePerMTok: write,
      });
      expect(write).toBeCloseTo(input * 1.25, 9);
    },
  );

  it('every shipped Anthropic entry carries its published price', () => {
    const shipped = DEFAULT_CATALOGUE.filter((model) => model.vendor === 'anthropic');
    expect(shipped.length).toBeGreaterThan(0);
    for (const model of shipped) expect(model.price, model.id).toEqual(ANTHROPIC_PRICES[model.vendorModel]);
  });

  it('a model Anthropic lists that the catalogue does not ship is priced from the page; an unknown one stays null', () => {
    expect(publishedPrice('anthropic', 'claude-opus-4-8')).toMatchObject({ inputPerMTok: 5, outputPerMTok: 25 });
    expect(publishedPrice('anthropic', 'claude-sonnet-9-9')).toBeNull();
    // the same id from another vendor is not Anthropic's price
    expect(publishedPrice('openai-compatible', 'claude-opus-4-8')).toBeNull();
  });

  it('a cached call prices each part at its own rate (Sonnet 5.5)', () => {
    const usage = { inputTokens: 2_000, outputTokens: 10_000, cacheReadTokens: 400_000, cacheWriteTokens: 50_000 };
    // 2,000 x $2 + 10,000 x $10 + 400,000 x $0.10 + 50,000 x $2.50, per million
    expect(costOf(entry('anthropic/claude-sonnet-5-5'), usage)).toBeCloseTo(0.269, 9);
  });
});

/**
 * The page's two modifiers the catalogue did not model (pricing-edge-cases), read 2026-12-15 from
 * https://platform.claude.com/docs/en/about-claude/pricing: "Claude Haiku 5.5 (for prompts over 100,000 tokens)"
 * $0.50 / $0.625 / $1 / $0.05 / $2.50 (input, 5m write, 1h write, cache hit, output); "A request's prompt length counts
 * all of its input tokens, including cache reads and cache writes"; and, for Claude 4.6 and later, `inference_geo: "us"`
 * "incurs a 1.1x multiplier on all token pricing categories ... On Claude Haiku 5.5, the multiplier also applies to the
 * higher prices for prompts over 100,000 tokens".
 */
describe('Haiku 5.5 over 100,000 prompt tokens, and US-only inference', () => {
  const haiku = () => entry('anthropic/claude-haiku-5-5');
  const perM = (tokens: number, usd: number) => (tokens * usd) / 1e6;

  it('a prompt of exactly 100,000 tokens is the base price; one token more is the long-prompt price, output included', () => {
    const at = { inputTokens: 40_000, cacheReadTokens: 50_000, cacheWriteTokens: 10_000, outputTokens: 2_000 };
    expect(costOf(haiku(), at)).toBeCloseTo(
      perM(40_000, 0.1) + perM(50_000, 0.01) + perM(10_000, 0.125) + perM(2_000, 0.5),
      12,
    );
    const over = { ...at, inputTokens: 40_001 };
    expect(costOf(haiku(), over)).toBeCloseTo(
      perM(40_001, 0.5) + perM(50_000, 0.05) + perM(10_000, 0.625) + perM(2_000, 2.5),
      12,
    );
    // A 1-hour write over the threshold: $1 per million (2x the long input price).
    expect(
      costOf(haiku(), {
        inputTokens: 200_000,
        outputTokens: 0,
        cacheWriteTokens: 1_000_000,
        cacheWrite1hTokens: 1_000_000,
      }),
    ).toBeCloseTo(perM(200_000, 0.5) + 1, 12);
  });

  it('a part of a request (a later line of the same message) prices by the whole request’s prompt', () => {
    expect(costOf(haiku(), { inputTokens: 0, outputTokens: 1_000_000, promptTokens: 150_000 })).toBeCloseTo(2.5, 12);
    expect(costOf(haiku(), { inputTokens: 0, outputTokens: 1_000_000, promptTokens: 90_000 })).toBeCloseTo(0.5, 12);
  });

  it('other models have no long-prompt price: Sonnet 5.5 at 900,000 tokens is its standard rate', () => {
    expect(costOf(entry('anthropic/claude-sonnet-5-5'), { inputTokens: 900_000, outputTokens: 0 })).toBeCloseTo(
      1.8,
      12,
    );
  });

  it('US-only inference is 1.1x every category, on top of the long-prompt price; global (or unstated) is standard', () => {
    const usage = { inputTokens: 200_000, outputTokens: 10_000, cacheReadTokens: 30_000, cacheWriteTokens: 5_000 };
    const global = costOf(haiku(), usage) ?? NaN;
    expect(costOf(haiku(), { ...usage, inferenceGeo: 'global' })).toBeCloseTo(global, 12);
    expect(costOf(haiku(), { ...usage, inferenceGeo: 'us' })).toBeCloseTo(global * 1.1, 12);
    const opus = entry('anthropic/claude-opus-5-5');
    expect(costOf(opus, { inputTokens: 1_000_000, outputTokens: 1_000_000, inferenceGeo: 'us' })).toBeCloseTo(26.4, 12);
  });

  it('for any usage: US-only is exactly 1.1x global, and the Haiku price never falls as the prompt grows', () => {
    const tokens = fc.integer({ min: 0, max: 2_000_000 });
    fc.assert(
      fc.property(tokens, tokens, tokens, tokens, (inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens) => {
        const usage = { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens };
        const global = costOf(haiku(), usage) ?? NaN;
        expect(costOf(haiku(), { ...usage, inferenceGeo: 'us' })).toBeCloseTo(global * 1.1, 9);
        expect(costOf(haiku(), { ...usage, inputTokens: inputTokens + 1 }) ?? NaN).toBeGreaterThan(global);
      }),
    );
  });
});
