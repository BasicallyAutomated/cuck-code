/** The gallery's 3D model: the mock's generated lamp, as a ModelViewer source and as an app's model loader. */
import { useMemo } from 'react';
import { GLB_TYPE, sampleLampGlb } from '../../mocks/models.ts';
import type { AppModelLoader, ModelSource } from '@cuckcode/ui';

const lampBlob = (): Promise<Blob> => Promise.resolve(new Blob([sampleLampGlb()], { type: GLB_TYPE }));

/** Every model URL answers the generated lamp (what the glue's `fetchModel` would fetch). */
export const sampleModelLoader: AppModelLoader = lampBlob;

/** The lamp as a model source under `key`. */
export function useSampleModel(key: string): ModelSource {
  return useMemo(() => ({ key, load: lampBlob }), [key]);
}
