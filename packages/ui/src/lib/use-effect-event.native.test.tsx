/** Where the host's React has `useEffectEvent` (React ≥ 19.2 stable), the kit uses React's own. */
import * as React from 'react';
import { describe, expect, it } from 'vitest';
import { useEffectEvent } from './use-effect-event.ts';

describe('useEffectEvent on a host React that has it', () => {
  it("is React's own hook", () => {
    expect(typeof React.useEffectEvent).toBe('function');
    expect(useEffectEvent).toBe(React.useEffectEvent);
  });
});
