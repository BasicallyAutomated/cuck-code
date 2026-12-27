/**
 * How the mock estimates and prices token use (src/api/worker/mock/usage.ts): every reply and conversation record
 * goes through it, so it is part of the boot path, apart from the agents data it used to live with.
 */
/** Tokens a reply or a message weighs in the mock (about four characters per token). */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

/** The mock's prices, per million tokens, in micros of USD. */
export const MOCK_PRICING = { currency: 'USD', inputPerMillion: 3_000_000, outputPerMillion: 15_000_000 } as const;
