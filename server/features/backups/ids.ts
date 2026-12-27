/** A bundle's id: its creation time, `YYYYMMDDTHHMMSSmmmZ` (sorts by time, safe as a file name). */
export function bundleId(at: Date): string {
  return at.toISOString().replace(/[-:.]/g, '');
}

export function bundleTime(id: string): Date | null {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z$/.exec(id);
  if (match === null) return null;
  const [, y = '', mo = '', d = '', h = '', mi = '', s = '', ms = ''] = match;
  const time = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}.${ms}Z`);
  return Number.isNaN(time) ? null : new Date(time);
}
