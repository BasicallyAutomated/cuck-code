/** `cuck serve`'s own flags (L.16). Unknown flags and conflicting ones are usage errors (exit 2). */
import { CliError, EXIT } from '../../exit.ts';
import { sayServe } from './copy.ts';
import type { LanFlags } from './lan.ts';

export interface ServeArgs {
  readonly help: boolean;
  readonly passwordStdin: boolean;
  readonly webRoot: string | undefined;
  readonly flags: Omit<LanFlags, 'password'>;
}

const usage = (message: string): CliError => new CliError(EXIT.usage, message);

export function parseServeArgs(argv: readonly string[]): ServeArgs {
  let help = false;
  let lan: boolean | undefined;
  let iface: string | undefined;
  let passwordStdin = false;
  let noPassword = false;
  let resetPassword = false;
  let webRoot: string | undefined;
  const value = (flag: string, index: number): string => {
    const next = argv[index + 1];
    if (next === undefined || next === '' || next.startsWith('--')) {
      throw usage(sayServe('errors.needsValue', { flag }));
    }
    return next;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--help' || arg === '-h') help = true;
    else if (arg === '--lan') lan = true;
    else if (arg === '--no-lan') lan = false;
    else if (arg === '--password-stdin') passwordStdin = true;
    else if (arg === '--no-password') noPassword = true;
    else if (arg === '--reset-password') resetPassword = true;
    else if (arg === '--interface' || arg === '--web-root') {
      const given = value(arg, i);
      i += 1;
      if (arg === '--interface') iface = given;
      else webRoot = given;
    } else if (arg.startsWith('--interface=')) iface = arg.slice('--interface='.length);
    else if (arg.startsWith('--web-root=')) webRoot = arg.slice('--web-root='.length);
    else throw usage(sayServe('errors.unknownFlag', { flag: arg }));
  }
  if (passwordStdin && noPassword) {
    throw usage(sayServe('errors.both', { one: '--password-stdin', other: '--no-password' }));
  }
  if (lan === false && (passwordStdin || noPassword)) {
    throw usage(
      sayServe('errors.both', { one: '--no-lan', other: passwordStdin ? '--password-stdin' : '--no-password' }),
    );
  }
  if (lan === false && resetPassword)
    throw usage(sayServe('errors.both', { one: '--no-lan', other: '--reset-password' }));
  // A reset says what to reset to: the start-up password, or explicitly none.
  if (resetPassword && !passwordStdin && !noPassword) throw usage(sayServe('errors.resetNeedsChoice'));
  return { help, passwordStdin, webRoot, flags: { lan, interface: iface, noPassword, resetPassword } };
}
