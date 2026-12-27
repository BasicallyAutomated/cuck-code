import { createContext, use } from 'react';

/** True while the page header carries "New run" (UI-SPEC § 9.5), so the Runs view does not draw a second one. */
export const RunsHeaderOwnsNewContext = createContext(false);

/** Whether the surrounding page puts "New run" in its header. */
export function useRunsHeaderOwnsNew(): boolean {
  return use(RunsHeaderOwnsNewContext);
}
