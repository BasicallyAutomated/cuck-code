/**
 * Semver ordering for the service status's minimum client version (`x.y.z` with an optional pre-release, no build
 * metadata): `1.2.0-beta.1 < 1.2.0 < 1.10.0`. Pre-release identifiers compare as semver says: numeric ones by
 * value, others by ASCII order, numeric before alphanumeric, a shorter list first when it is a prefix.
 */

interface ParsedVersion {
  readonly core: readonly [number, number, number];
  readonly pre: readonly string[];
}

const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const NUMERIC = /^\d+$/;

export function parseVersion(text: string): ParsedVersion | null {
  const match = VERSION.exec(text.trim());
  if (match === null) return null;
  const [, major = '', minor = '', patch = '', pre] = match;
  return { core: [Number(major), Number(minor), Number(patch)], pre: pre === undefined ? [] : pre.split('.') };
}

function compareIdentifier(a: string, b: string): number {
  const aNumeric = NUMERIC.test(a);
  const bNumeric = NUMERIC.test(b);
  if (aNumeric && bNumeric) return Math.sign(Number(a) - Number(b));
  if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Negative when `a` is older than `b`, 0 when equal, positive when newer; null when either does not parse. */
export function compareVersions(a: string, b: string): number | null {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (left === null || right === null) return null;
  for (const [index, part] of left.core.entries()) {
    const diff = part - (right.core[index] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  // A release outranks its own pre-releases.
  if (left.pre.length === 0 || right.pre.length === 0) return Math.sign(right.pre.length - left.pre.length);
  for (const [index, identifier] of left.pre.entries()) {
    const other = right.pre[index];
    if (other === undefined) break;
    const diff = compareIdentifier(identifier, other);
    if (diff !== 0) return diff;
  }
  return Math.sign(left.pre.length - right.pre.length);
}

/** True only when both parse and `version` is older than `minimum` (an unreadable minimum never locks anyone out). */
export function isBelowMinimum(version: string, minimum: string | null): boolean {
  if (minimum === null) return false;
  const order = compareVersions(version, minimum);
  return order !== null && order < 0;
}
