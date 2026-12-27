/**
 * The sign-in by account, shared by the doors that take one: the LAN page (../lan/gateway.ts › login, accounts phases 1
 * and 2c) and linking an existing account at the AutoHUB welcome (features/app-link/hub-welcome.ts, phase 4a). One
 * check of an email's password and one lockout rule, so both refuse the same way and a guess costs the same at either.
 */
import type { AdminAccount } from './admin-account.ts';
import { dummyHash, verifyPassword } from './password.ts';

/** Wrong passwords from one address before it must wait, and how long it waits. */
export const SIGN_IN_MAX_FAILURES = 5;
export const SIGN_IN_LOCKOUT_MS = 60_000;
/** The longest password compared (the LAN page's and onboarding's bound). */
const MAX_PASSWORD = 200;

/**
 * Whether `password` is the password of `signer` (the account an email named; null: it named nobody, or a person who
 * cannot sign in). It is checked whatever the email, against a stand-in hash when nobody is named, so a wrong email
 * answers in the time a wrong password does.
 */
export async function passwordSignsIn(signer: AdminAccount | null, password: string): Promise<boolean> {
  const sized = password.length > 0 && password.length <= MAX_PASSWORD;
  const matches = sized && (await verifyPassword(password, signer?.passwordHash ?? (await dummyHash())));
  return signer !== null && matches;
}

/** A door's lockout, per address: SIGN_IN_MAX_FAILURES wrong passwords, then SIGN_IN_LOCKOUT_MS. In memory. */
export interface SignInLockout {
  lockedOut(address: string): boolean;
  /** A wrong password from `address`. */
  failed(address: string): void;
  /** A right one: its count starts over. */
  succeeded(address: string): void;
}

export function signInLockout(now: () => number): SignInLockout {
  const failures = new Map<string, { count: number; until: number }>();
  return {
    lockedOut: (address) => (failures.get(address)?.until ?? 0) > now(),
    failed(address) {
      const count = (failures.get(address)?.count ?? 0) + 1;
      failures.set(
        address,
        count >= SIGN_IN_MAX_FAILURES ? { count: 0, until: now() + SIGN_IN_LOCKOUT_MS } : { count, until: 0 },
      );
    },
    succeeded(address) {
      failures.delete(address);
    },
  };
}
