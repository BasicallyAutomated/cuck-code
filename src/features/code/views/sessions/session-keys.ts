/** The cache key of a project's session list (./SessionPicker.tsx reads it; a pin refreshes it). */
export const sessionsKey = (projectId: string): readonly unknown[] => ['code', 'sessions', projectId];
