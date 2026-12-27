/**
 * Pinning capability switches in a unit test. A test of a switch's ON behaviour pins it on, and an off-state test
 * pins it off, so the test holds whatever config/capabilities.ts ships (`pnpm check:capabilities` flips each switch
 * and runs its tests to prove it). In a `vi.mock` factory (hoisted, so the helper is imported inside it):
 *
 *   vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
 *     (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { files: { upload: true } }),
 *   );
 */
import type { Capabilities } from '../../config/capabilities.ts';

/** Some switches of some groups, typed like CAPABILITIES (a widened `boolean`, a string union). */
export type SwitchOverrides = {
  readonly [Group in keyof Capabilities]?: { readonly [Key in keyof Capabilities[Group]]?: Capabilities[Group][Key] };
};

/** The module `vi.mock` returns: the real CAPABILITIES (as `importOriginal` gives it) with `overrides` merged per group. */
export async function withSwitches(
  importOriginal: () => Promise<unknown>,
  overrides: SwitchOverrides,
): Promise<{ readonly CAPABILITIES: Capabilities }> {
  const { CAPABILITIES } = (await importOriginal()) as { readonly CAPABILITIES: Capabilities };
  const merged: Record<string, unknown> = { ...CAPABILITIES };
  for (const [group, switches] of Object.entries(overrides)) {
    merged[group] = { ...(CAPABILITIES[group as keyof Capabilities] as object), ...switches };
  }
  return { CAPABILITIES: merged as unknown as Capabilities };
}
