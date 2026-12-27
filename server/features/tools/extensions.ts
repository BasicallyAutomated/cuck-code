/**
 * What a person's code session gets from the project's extensions on every turn (A5.1, A5.2, A5.6), beside the
 * written tools (./session.ts):
 *
 *  - SKILLS: the project's, the organisation's and the person's (server/features/skills), listed by description in
 *    the starting context, loaded by `use_skill`, run by a prompt's `/name`;
 *  - HOOKS: the project's enabled hooks (server/features/hooks/port.ts), run in its sandbox, never here;
 *  - THE TOOL LIBRARY: the newest promoted version of each tool (./library-tools.ts), sandbox only. Its rows load in
 *    the starting context's step (`sections`), which every turn awaits before its first model call.
 */
import type { AgentSession, ContextSection } from '@cuckcode/agent-runtime';
import type { HookPort } from '@cuckcode/agent-runtime/hooks';
import type { SkillSource } from '@cuckcode/agent-runtime/skills';
import type { AnyAgentTool } from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { hookPortFor } from '../hooks/port.ts';
import { skillSourceFor } from '../skills/service.ts';
import { libraryToolsFor } from './library-tools.ts';
import { isCodeSandboxHost } from './session.ts';

type Sections = (session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]>;

export interface SessionExtensions {
  readonly hooks: HookPort;
  readonly skills: SkillSource;
  /** The library's tools for a session (after `sections` ran for it). */
  sessionTools(sessionId: string): readonly AnyAgentTool[];
  /** `base` with the library loaded first. */
  sections(base: Sections | undefined): Sections;
}

export function sessionExtensions(services: AppServices, principal: Principal): SessionExtensions {
  const library = libraryToolsFor(services, principal, isCodeSandboxHost);
  return {
    hooks: hookPortFor(services, principal),
    skills: skillSourceFor(services, principal),
    sessionTools: (sessionId) => library.sessionTools(sessionId),
    sections: (base) => async (session, signal) => {
      await library.prime(session);
      return (await base?.(session, signal)) ?? [];
    },
  };
}
