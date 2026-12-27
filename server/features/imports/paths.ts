/**
 * Relative paths a source names (a zip entry, a browser folder's file, a walked file): one rule for all of them.
 * A path is accepted only as forward-slash segments that stay inside the folder: no absolute path, no drive letter,
 * no backslash, no NUL or other control character, no `.` or `..` segment. The answer is the normalised path, or
 * null when it is refused (the caller says why, in its own words).
 */
const hasControl = (value: string): boolean => {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
};

export function safeRelative(value: string): string | null {
  if (value === '' || value.length > 4096 || hasControl(value) || value.includes('\\')) return null;
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) return null;
  const segments = value.split('/').filter((segment) => segment !== '');
  if (segments.length === 0) return null;
  if (segments.some((segment) => segment === '.' || segment === '..' || segment.length > 255)) return null;
  return segments.join('/');
}
