import { describe, expect, it } from 'vitest';
import { CONFORMANCE_CASES } from '@cuckcode/memory/testing';
import { InMemoryStore } from '@cuckcode/memory';

describe('the in-memory store passes the storage conformance suite', () => {
  for (const c of CONFORMANCE_CASES) {
    it(c.name, async () => {
      await expect(c.run(new InMemoryStore())).resolves.toBeUndefined();
    });
  }
});
