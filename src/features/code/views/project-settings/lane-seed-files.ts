/** The lent-files field's text and list, apart from the field (./LaneSeedFilesField.tsx), so that file exports components only. */

/** The list as the field shows it: one glob per line. */
export const seedFilesText = (globs: readonly string[]): string => globs.join('\n');

/** The field's text as a list: trimmed, non-empty lines, no repeats. */
export const seedFilesOf = (text: string): readonly string[] => [
  ...new Set(
    text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== ''),
  ),
];
