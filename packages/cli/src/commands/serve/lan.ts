/** The web page's lines (L.16): what `cuck serve` and `cuck serve status` say of the LAN page, and how flags change it. */
import type { LanPatch, LanStatus } from '../../../../../server/core/lan/controller.ts';
import { sayServe } from './copy.ts';
import type { Control } from './control.ts';

/** The lines that say where the page is and what is wrong with it; the no-password warning is never left out. */
export function lanLines(lan: LanStatus): string[] {
  if (!lan.enabled) return [sayServe('lan.off')];
  const lines: string[] = [];
  if (lan.running && lan.url !== null) {
    lines.push(sayServe('lan.on', { url: lan.url, previewUrl: lan.previewUrl ?? '-' }));
    if (lan.interface !== null) lines.push(sayServe('lan.interface', { interface: lan.interface }));
    if (lan.fingerprint !== null) lines.push(sayServe('lan.fingerprint', { fingerprint: lan.fingerprint }));
  } else {
    lines.push(
      sayServe('lan.waiting', { problem: lan.problem === null ? '-' : sayServe(`lan.problems.${lan.problem}`) }),
    );
  }
  if (lan.passwordSource !== null) lines.push(sayServe(`lan.passwordFrom.${lan.passwordSource}`));
  if (lan.warnings.includes('no-password')) lines.push(sayServe('lan.noPassword'));
  if (lan.running && lan.warnings.includes('plain-http')) lines.push(sayServe('lan.plainHttp'));
  return lines;
}

export interface LanFlags {
  readonly lan: boolean | undefined;
  readonly interface: string | undefined;
  /** The start-up password read from stdin: it seeds the page's password, never replaces one set in the app. */
  readonly password: string | undefined;
  /** Start with no password: a page that has none opens without one; a stored one is kept. */
  readonly noPassword: boolean;
  /** `--reset-password`: the start-up choice replaces the stored password (the forgotten-password way back). */
  readonly resetPassword: boolean;
}

export const hasLanFlags = (flags: LanFlags): boolean =>
  flags.lan !== undefined ||
  flags.interface !== undefined ||
  flags.password !== undefined ||
  flags.noPassword ||
  flags.resetPassword;

/**
 * Applies the flags to the page. Turning it on with no password anywhere is allowed (the owner's rule: a warning,
 * never a block): the headless page opens without one, and the answer says so. The password flags are START-UP
 * settings (`startup`): they seed the page's password, and one set in the app wins (server/core/lan/controller.ts).
 */
export async function applyLanFlags(control: Control, flags: LanFlags): Promise<LanStatus> {
  const current = (await control.lan()).body;
  let chosen: string | undefined;
  if (flags.interface !== undefined) {
    // A name, or the address of one of the machine's cards.
    chosen = current.interfaces.find((i) => i.name === flags.interface || i.address === flags.interface)?.name;
    chosen ??= flags.interface;
  }
  const turningOn = flags.lan === true;
  const startup =
    flags.password !== undefined || flags.noPassword || flags.resetPassword
      ? {
          ...(flags.password === undefined ? {} : { password: flags.password }),
          ...(flags.noPassword ? { none: true } : {}),
          ...(flags.resetPassword ? { reset: true } : {}),
        }
      : undefined;
  const patch: LanPatch = {
    ...(flags.lan === undefined ? {} : { enabled: flags.lan }),
    ...(chosen === undefined ? {} : { interface: chosen }),
    ...(startup === undefined ? {} : { startup }),
    ...(startup === undefined && turningOn && !current.passwordSet ? { skipPassword: true } : {}),
  };
  return (await control.setLan(patch)).body;
}
