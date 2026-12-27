/** Versions (A5.12), pure: the three numbers and an optional pre-release, compared the way semver orders them. */
export function parseVersion(text: string): readonly [number, number, number, string] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(text);
  return m === null ? null : [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ?? ''];
}

export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (pa === null || pb === null) return 0;
  for (let i = 0; i < 3; i += 1) {
    const d = (pa[i] as number) - (pb[i] as number);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  if (pa[3] === pb[3]) return 0;
  if (pa[3] === '') return 1; // a release is later than its pre-release
  if (pb[3] === '') return -1;
  return pa[3] < pb[3] ? -1 : 1;
}

export const sameMajor = (a: string, b: string): boolean => parseVersion(a)?.[0] === parseVersion(b)?.[0];
