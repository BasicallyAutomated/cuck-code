/** SecretKeyField's grouping of a secret for reading and typing. */
export const DEFAULT_GROUP = 4;

/** `ABCDEFGH` → `ABCD EFGH` (groups of `size`; 0 leaves it whole). */
export function groupSecret(value: string, size: number = DEFAULT_GROUP): string {
  if (size <= 0) return value;
  return (value.match(new RegExp(`.{1,${String(size)}}`, 'g')) ?? []).join(' ');
}
