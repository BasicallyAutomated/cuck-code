/** `flags.remote` off: every flag is its default and no request is made (dev overrides still apply). */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FLAGS } from '../../../config/flags.ts';
import { useFlag } from '../../../src/app/flags/use-flag.ts';
import { createFakeApi, createTestServices, TestProviders } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { flags: { remote: false } }),
);

afterEach(cleanup);

function Probe() {
  return <output data-testid="flag">{String(useFlag('tours.chat'))}</output>;
}

describe('remote flags switched off', () => {
  it('the default, and no request', () => {
    const getFlags = vi.fn();
    render(
      <TestProviders services={createTestServices({ api: createFakeApi({ getFlags }) })}>
        <Probe />
      </TestProviders>,
    );
    expect(screen.getByTestId('flag')).toHaveTextContent(String(FLAGS['tours.chat'].default));
    expect(getFlags).not.toHaveBeenCalled();
  });
});
