/**
 * `threeD.appsBlock` off (3D itself on): the apps runtime hides the `model` block (not offered, renders nothing)
 * and has no model loader, while every other block type stays. The Files preview is its own switch
 * (tests/unit/features/files/model-viewer-off.test.tsx).
 */
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { APP_MODELS, APP_REGISTRY, useAppModelLoader } from '../../../src/app/apps/registry.ts';
import { ServicesContext } from '../../../src/app/services.ts';
import { APP_BLOCKS } from '@cuckcode/ui';
import { createTestServices } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    threeD: { enabled: true, modelViewer: true, appsBlock: false },
  }),
);

describe('threeD.appsBlock off', () => {
  it('hides the model block and has no model loader', () => {
    expect(APP_MODELS).toBe(false);
    expect(APP_REGISTRY.model.hidden).toBe(true);
    const services = createTestServices();
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <ServicesContext value={services}>{children}</ServicesContext>
    );
    const { result } = renderHook(() => useAppModelLoader(), { wrapper });
    expect(result.current).toBeUndefined();
  });

  it('keeps every other block type as the library ships it', () => {
    for (const type of Object.keys(APP_BLOCKS) as (keyof typeof APP_BLOCKS)[]) {
      if (type === 'model') continue;
      expect(APP_REGISTRY[type], type).toBe(APP_BLOCKS[type]);
    }
  });
});
