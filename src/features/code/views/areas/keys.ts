/** The query key of a project's areas (src/api/contract/areas.ts), shared by the focus picker and the areas dialog. */
export const areasKey = (projectId: string) => ['code', 'project-areas', projectId] as const;
