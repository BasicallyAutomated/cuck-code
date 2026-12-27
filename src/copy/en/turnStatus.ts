/**
 * Copy of the live status line's long-wait wording (2026-12-07, the owner: a long silent turn leaves no way to see what
 * the agent is running or for how long). `{tool}`: the tool's name; `{target}`: a short summary of its argument;
 * `{elapsed}`: m:ss since it began, counted on this page.
 */
export const turnStatus = {
  toolRunning: 'Running {tool}: {target} · {elapsed}',
} as const;
