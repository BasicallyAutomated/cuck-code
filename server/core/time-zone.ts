/**
 * The person's time zone, for what the server says (2026-12-12): whether a name is a zone this runtime knows, and an instant as the person
 * reads it ("5:34 PM CST"). The zone itself is the person's setting (../features/settings/module.ts › personTimeZone).
 */

/** Whether `zone` is an IANA time zone this runtime can format in. */
export function isTimeZone(zone: string): boolean {
  if (zone === '' || zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** `at` as a clock in `zone` with its short name ("5:34 PM CST"); UTC's own ("23:34 UTC") without one. */
export function localClock(at: Date, zone: string | null): string {
  if (zone === null) return `${at.toISOString().slice(11, 16)} UTC`;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(at);
}

/** `at` as a full date and time in `zone` ("Friday, December 12, 2026 at 5:34 PM CST"), for an agent's context. */
export function localDateTime(at: Date, zone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(at);
}

/** What an agent is told of the person's time at a turn's start (this app's agent and every harness alike). */
export function personTimeNote(zone: string, now: Date): string {
  return (
    `The person's time zone is ${zone}. It is now ${localDateTime(now, zone)} for them. Give dates and times to the ` +
    'person in this time zone (not UTC), with its name.'
  );
}
