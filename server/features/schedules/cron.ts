/**
 * Cron slots (A5.5), pure. A schedule is a five-field cron expression (`minute hour day-of-month month day-of-week`,
 * with `*`, a step after a range, ranges and lists) read in a UTC offset, and optionally held to BUSINESS HOURS (days of the
 * week and a from/to hour in the same offset): a slot outside them does not exist. Like ./../triggers/slots.ts, a
 * schedule fires for the LATEST slot that has passed and never for the ones it slept through.
 */
const MINUTE_MS = 60_000;
/** How far back the latest slot is looked for (a schedule rarer than this is refused when it is made). */
export const LOOKBACK_DAYS = 35;

export interface BusinessHours {
  /** 0 (Sunday) to 6. */
  readonly days: readonly number[];
  /** The first hour that counts (0 to 23) and the hour it ends (1 to 24, exclusive). */
  readonly fromHour: number;
  readonly toHour: number;
}

export interface CronSpec {
  readonly expression: string;
  /** Minutes east of UTC the expression and the business hours are read in. */
  readonly utcOffsetMinutes: number;
  readonly businessHours: BusinessHours | null;
}

interface Fields {
  readonly minute: ReadonlySet<number>;
  readonly hour: ReadonlySet<number>;
  readonly dom: ReadonlySet<number>;
  readonly month: ReadonlySet<number>;
  readonly dow: ReadonlySet<number>;
  readonly domAny: boolean;
  readonly dowAny: boolean;
}

function part(text: string, min: number, max: number): ReadonlySet<number> | null {
  const out = new Set<number>();
  for (const piece of text.split(',')) {
    const [range = '', stepText] = piece.split('/');
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1) return null;
    let from: number;
    let to: number;
    if (range === '*') {
      from = min;
      to = max;
    } else if (/^\d+$/.test(range)) {
      from = Number(range);
      to = stepText === undefined ? from : max;
    } else if (/^\d+-\d+$/.test(range)) {
      [from = 0, to = 0] = range.split('-').map(Number);
    } else return null;
    if (from < min || to > max || from > to) return null;
    for (let value = from; value <= to; value += step) out.add(value);
  }
  return out;
}

function fieldsOf(expression: string): Fields | null {
  const words = expression.trim().split(/\s+/);
  if (words.length !== 5) return null;
  const [m, h, dom, mon, dow] = words as [string, string, string, string, string];
  const parsed = [part(m, 0, 59), part(h, 0, 23), part(dom, 1, 31), part(mon, 1, 12), part(dow, 0, 7)];
  if (parsed.some((p) => p === null)) return null;
  const [minute, hour, domSet, month, dowRaw] = parsed as ReadonlySet<number>[] as [
    ReadonlySet<number>,
    ReadonlySet<number>,
    ReadonlySet<number>,
    ReadonlySet<number>,
    ReadonlySet<number>,
  ];
  const dowSet = new Set([...dowRaw].map((d) => d % 7));
  return { minute, hour, dom: domSet, month, dow: dowSet, domAny: dom === '*', dowAny: dow === '*' };
}

/** Null when the spec is fine, else why not. */
export function cronProblem(spec: CronSpec): string | null {
  if (fieldsOf(spec.expression) === null) return 'the cron expression is not five valid fields';
  if (!Number.isInteger(spec.utcOffsetMinutes) || Math.abs(spec.utcOffsetMinutes) > 14 * 60)
    return 'the UTC offset is within 14 hours';
  const hours = spec.businessHours;
  if (hours !== null) {
    if (hours.days.length === 0 || hours.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6))
      return 'business days are 0 (Sunday) to 6';
    if (!(hours.fromHour >= 0 && hours.toHour <= 24 && hours.fromHour < hours.toHour))
      return 'business hours run from an hour to a later hour, within the day';
  }
  return null;
}

function matches(fields: Fields, spec: CronSpec, utcMs: number): boolean {
  const local = new Date(utcMs + spec.utcOffsetMinutes * MINUTE_MS);
  const [minute, hour, day, month, weekday] = [
    local.getUTCMinutes(),
    local.getUTCHours(),
    local.getUTCDate(),
    local.getUTCMonth() + 1,
    local.getUTCDay(),
  ];
  if (!fields.minute.has(minute) || !fields.hour.has(hour) || !fields.month.has(month)) return false;
  const dayOk = fields.dom.has(day);
  const weekdayOk = fields.dow.has(weekday);
  // Standard cron: when both day fields are restricted, either may match.
  const dayMatches = !fields.domAny && !fields.dowAny ? dayOk || weekdayOk : dayOk && weekdayOk;
  if (!dayMatches) return false;
  const hours = spec.businessHours;
  return hours === null || (hours.days.includes(weekday) && hour >= hours.fromHour && hour < hours.toHour);
}

/** The latest slot at or before `now` (ms), or null when none in the last LOOKBACK_DAYS or the spec is invalid. */
export function latestCronSlot(spec: CronSpec, now: number): number | null {
  const fields = fieldsOf(spec.expression);
  if (fields === null || cronProblem(spec) !== null) return null;
  const start = Math.floor(now / MINUTE_MS) * MINUTE_MS;
  for (let step = 0; step <= LOOKBACK_DAYS * 24 * 60; step += 1) {
    const at = start - step * MINUTE_MS;
    if (matches(fields, spec, at)) return at;
  }
  return null;
}

/** The slot to fire now, or null: the latest passed slot, later than the last fired and not before creation. */
export function cronSlotToFire(
  spec: CronSpec,
  now: number,
  lastFired: number | null,
  createdAt: number,
): number | null {
  const slot = latestCronSlot(spec, now);
  if (slot === null || slot < createdAt) return null;
  if (lastFired !== null && slot <= lastFired) return null;
  return slot;
}

export const cronSlotKey = (scheduleId: string, slot: number): string => `${scheduleId}:slot:${String(slot)}`;
