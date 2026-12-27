/** `@cuckcode/agent-runtime/profiles`: the two surface profiles. */
import type { ProfileName } from '../types.ts';
import { CHAT_PROFILE } from './chat.ts';
import { CODE_PROFILE } from './code.ts';
import type { SurfaceProfile } from './types.ts';

export type { SurfaceProfile } from './types.ts';
export { CHAT_PROFILE } from './chat.ts';
export { CODE_PROFILE } from './code.ts';

export const PROFILES = { code: CODE_PROFILE, chat: CHAT_PROFILE } as const satisfies Readonly<
  Record<ProfileName, SurfaceProfile>
>;

export { familyFor, GENERIC_FAMILY, MODEL_FAMILIES, wordingFor } from './families.ts';
export type { EditFormat, ModelFamilyProfile } from './families.ts';
export { borrowedSandboxToolSet } from './borrow.ts';
export type { BorrowedSandbox, SandboxExec, SandboxLender } from './borrow.ts';
export {
  LEAN_INSTRUCTION_WINDOW_TOKENS,
  LEAN_MAX_BILLIONS,
  LEAN_MEMORY_CHARS,
  LEAN_WINDOW_UNDER,
  leanMemoryBlock,
  leanStartFor,
  namedBillions,
} from './lean.ts';
