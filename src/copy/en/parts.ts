/**
 * English catalog modules that load with a service's lazy parts rather than with a tab (a tab's loads through its
 * manifest's `copy`). What the service shows before they load is in the start-up catalog (./core.ts, from its
 * `<id>.manifest.ts`). tests/unit/i18n/lazy-copy.test.ts puts these, the tabs' modules and ./core.ts together and
 * expects the complete catalog (./index.ts). Today: the shell's governance settings sections
 * (src/app/shell/settings-sections.ts) load ./governance.ts with the first of them (L.11), the accounts sections
 * (People, Organization, Sign-in methods; accounts phase 2f) load ./accounts.ts, and the welcome inside AutoHUB
 * (src/app/shell/onboarding/HubWelcomeGate.tsx; accounts phase 4a) loads ./hubWelcome.ts with its screen.
 */
export const governanceCopyPart = () => import('./governance.ts');

export const accountsCopyPart = () => import('./accounts.ts');

export const hubWelcomeCopyPart = () => import('./hubWelcome.ts');

export const SERVICE_COPY_PARTS: Readonly<Record<string, () => Promise<Readonly<Record<string, unknown>>>>> = {
  governance: governanceCopyPart,
  accounts: accountsCopyPart,
  hubWelcome: hubWelcomeCopyPart,
};
