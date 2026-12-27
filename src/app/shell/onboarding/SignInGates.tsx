/**
 * The sign-in gates around the app (capability `code.localMode`), in the order they win: the welcome inside AutoHUB
 * (./HubWelcomeGate.tsx) stands instead of everything while it is due, and the server's sign-in state
 * (src/app/server-access/ServerAccessGate.tsx: "Signed out of <server>", "Your AutoHUB sign-in ended") is inside it.
 * A hub viewer's every other request is refused, so the sign-in state must never speak over the welcome.
 */
import type { ReactNode } from 'react';
import { ServerAccessGate } from '../../server-access/ServerAccessGate.tsx';
import { HubWelcomeGate } from './HubWelcomeGate.tsx';

export function SignInGates({ children }: { readonly children: ReactNode }) {
  return (
    <HubWelcomeGate>
      <ServerAccessGate>{children}</ServerAccessGate>
    </HubWelcomeGate>
  );
}
