/**
 * A1.14: the Code tab's composer label follows the person's naming style (the en catalog has both). Here, beside the
 * Code tab's other tests, so `pnpm feature:remove code` takes it along with the copy it reads.
 */
import { expect, it } from 'vitest';
import { en } from '../../../../src/copy/en/index.ts';

it('the composer label follows the style (en catalog has both)', () => {
  const { cuck, standard } = en.code.agent.composer;
  expect(typeof cuck).toBe('string');
  expect(cuck).not.toBe(standard);
});
