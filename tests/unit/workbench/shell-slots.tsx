/**
 * A sidebar slot for a page rendered without the AppShell: ShellSidebar content (the Lab's section navigation) lands
 * in a host element in the document, so a test can find it. Hosts are removed after each test.
 */
import { useState, type ReactNode } from 'react';
import { afterEach } from 'vitest';
import { ShellSlotsContext, type ShellSlots } from '../../../src/app/shell/shell-context.ts';

const hosts: HTMLElement[] = [];

afterEach(() => {
  for (const host of hosts.splice(0)) host.remove();
});

export function WithShellSlots({ children }: { readonly children: ReactNode }) {
  const [slots] = useState<ShellSlots>(() => {
    const host = document.createElement('div');
    document.body.append(host);
    hosts.push(host);
    return { sidebarHost: host, registerSidebar: () => () => undefined };
  });
  return <ShellSlotsContext value={slots}>{children}</ShellSlotsContext>;
}
