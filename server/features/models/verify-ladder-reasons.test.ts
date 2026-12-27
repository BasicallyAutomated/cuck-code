/**
 * A refused ladder names the entry and the field (2026-12-02: four 400s the editor showed as "couldn't save"):
 * the request schema's message (`entries.<i>.<field>`) and the server's own check's (`Entry <n> (<field>): …`) are
 * what the editor reads (src/features/lab/models/ladder-edit.ts › ladderSaveProblem).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MODEL_LADDER_LIMITS } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';

const entry = { id: 'quick', modelId: 'anthropic/claude-haiku-5-5', effort: 'low', description: 'Look-ups.' };

describe('a refused ladder says which entry and field', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => {
    await t.close();
  });

  const refusal = async (entries: readonly unknown[]): Promise<string> => {
    const response = await t.request('PUT', '/v1/models/ladder', { body: { entries } });
    expect(response.statusCode).toBe(400);
    return response.json<{ error: { message: string } }>().error.message;
  };

  it('the schema names entries.<i>.<field> past a limit or for an empty example', async () => {
    const long = 'x'.repeat(MODEL_LADDER_LIMITS.descriptionLength + 1);
    expect(
      await refusal([
        { ...entry, examples: [] },
        { ...entry, id: 'b', description: long, examples: [] },
      ]),
    ).toMatch(/entries\.1\.description: too_big/);
    expect(await refusal([{ ...entry, examples: ['grep', ''] }])).toMatch(/entries\.0\.examples\.1: too_small/);
  });

  it("the server's own check names Entry <n> (<field>)", async () => {
    expect(await refusal([{ ...entry, examples: ['   '] }])).toMatch(/^Entry 1 \(examples\): /);
    expect(await refusal([{ ...entry, description: '   ', examples: [] }])).toMatch(/^Entry 1 \(description\): /);
  });
});
