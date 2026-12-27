/**
 * The part-renderer registry: one card per agent part kind, keyed by `AGENT_PART_TYPES` (src/api/contract). A new
 * kind is a contract type plus one entry here (the type makes a missing entry a compile error); a team swaps one card
 * for its own through AgentPartsProvider's `renderers`, without editing this file.
 */
import type { AgentPartRenderers } from '../../types.ts';
import { CheckpointCard } from '../CheckpointCard/CheckpointCard.tsx';
import { CommandCard } from '../CommandCard/CommandCard.tsx';
import { FileEditCard } from '../FileEditCard/FileEditCard.tsx';
import { PermissionPrompt } from '../PermissionPrompt/PermissionPrompt.tsx';
import { QuestionCard } from '../QuestionCard/QuestionCard.tsx';
import { AgentPlanCard } from '../AgentPlanCard/AgentPlanCard.tsx';
import { TestRunCard } from '../TestRunCard/TestRunCard.tsx';

export const AGENT_PART_RENDERERS: AgentPartRenderers = {
  plan: AgentPlanCard,
  file_edit: FileEditCard,
  command: CommandCard,
  permission_request: PermissionPrompt,
  test_run: TestRunCard,
  checkpoint: CheckpointCard,
  question: QuestionCard,
};
