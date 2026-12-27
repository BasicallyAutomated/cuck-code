/** The parts the phone's step cards draw (PhoneStepCards.tsx); the timeline draws the rest. */
import type { AgentPart, HandBackPart, PlanStepPart, ReviewHunkPart } from '../../../../api/contract/index.ts';

export const isPhoneStepCard = (part: AgentPart): part is ReviewHunkPart | HandBackPart | PlanStepPart =>
  part.type === 'review_hunk' || part.type === 'hand_back' || part.type === 'plan_step';
