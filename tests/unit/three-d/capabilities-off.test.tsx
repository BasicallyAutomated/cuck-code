/**
 * `threeD.enabled` off (which turns off every 3D use): the apps runtime hides the `model` block (not offered, renders
 * nothing) and has no model loader. The Files half lives with that feature: tests/unit/features/files/
 * model-preview-off.test.tsx.
 */
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { APP_MODELS, APP_REGISTRY, useAppModelLoader } from '../../../src/app/apps/registry.ts';
import type { ReactNode } from 'react';
import { ServicesContext } from '../../../src/app/services.ts';
import { createTestServices } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    threeD: { enabled: false, modelViewer: true, appsBlock: true },
  }),
);

describe('3D switched off', () => {
  it('Apps: the model block is hidden and there is no model loader', () => {
    expect(APP_MODELS).toBe(false);
    expect(APP_REGISTRY.model.hidden).toBe(true);
    const services = createTestServices();
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <ServicesContext value={services}>{children}</ServicesContext>
    );
    const { result } = renderHook(() => useAppModelLoader(), { wrapper });
    expect(result.current).toBeUndefined();
  });
});
