/** Media types as both backends read them (the mock keeps uploaded audio and masks; HttpBackend checks answers). */

/** The media type of bytes whose kind is not known (a generic binary read). */
export const OCTET_STREAM_MIME = 'application/octet-stream' as const;

/** A Content-Type header's essence (`type/subtype`, lowercase, parameters dropped); '' when absent. */
export function mimeEssence(header: string | null): string {
  return (header?.split(';', 1)[0] ?? '').trim().toLowerCase();
}
