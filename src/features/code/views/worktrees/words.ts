/** The Working trees panel's small helpers (non-components, so the view files export components only). */

/** The local-inputs text area's lines as paths: trimmed, no trailing slash, no blanks or repeats. */
export const parseInputLines = (text: string): readonly string[] => [
  ...new Set(
    text
      .split('\n')
      .map((line) => line.trim().replace(/\/+$/, ''))
      .filter((line) => line !== ''),
  ),
];
