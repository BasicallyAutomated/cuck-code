/**
 * The block registry hosted apps run with: the library's APP_BLOCKS, minus the block types the build switched off.
 * The `model` block (a 3D model) is `CAPABILITIES.threeD.appsBlock` (under `threeD.enabled`): off, the builder does
 * not offer it, a document's model blocks render nothing and no model is fetched (`useAppModelLoader` is undefined).
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { APP_BLOCKS, withoutAppBlocks, type AppBlockRegistry, type AppModelLoader } from '@cuckcode/ui';
import { useModelLoader } from '../models.ts';

/** Model blocks render and load in this build. */
export const APP_MODELS: boolean = CAPABILITIES.threeD.enabled && CAPABILITIES.threeD.appsBlock;

export const APP_REGISTRY: AppBlockRegistry = APP_MODELS ? APP_BLOCKS : withoutAppBlocks(APP_BLOCKS, ['model']);

/** The model blocks' loader (the model proxy); undefined while the build leaves model blocks out. */
export function useAppModelLoader(): AppModelLoader | undefined {
  const load = useModelLoader();
  return APP_MODELS ? load : undefined;
}
