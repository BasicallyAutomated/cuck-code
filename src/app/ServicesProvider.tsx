import type { ReactNode } from 'react';
import { ServicesContext, type AppServices } from './services.ts';

export function ServicesProvider({
  services,
  children,
}: {
  readonly services: AppServices;
  readonly children: ReactNode;
}) {
  return <ServicesContext value={services}>{children}</ServicesContext>;
}
