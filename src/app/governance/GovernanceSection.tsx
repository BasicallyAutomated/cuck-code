/**
 * Settings › Governance (A4b.4, A4b.6, A4b.8, A4b.11, A4b.12): four panels in tabs (safety scans, cost per feature, the
 * tier report, the AI policy with the app's blocks). The two reports share one month picker. Was the admin console's
 * section until L.11 (owner: keep governance for one person); compute quotas went with the quotas module. Exports
 * `Component` for the settings dialog (src/app/shell/settings-sections.ts), which loads its catalog first.
 */
import { useMemo, useState } from 'react';
import { useCopy } from '../../copy/index.ts';
import { Select, Stack, Tabs, Text } from '@cuckcode/ui';
import { AiPolicyPanel } from './AiPolicyPanel.tsx';
import { CostsPanel } from './CostsPanel.tsx';
import { SafetyPanel } from './SafetyPanel.tsx';
import { TiersPanel } from './TiersPanel.tsx';
import { WebSearchPanel } from './WebSearchPanel.tsx';
import { monthName, recentPeriods } from './use-governance.ts';

type Panel = 'safety' | 'costs' | 'tiers' | 'ai' | 'web';

export function GovernanceSection({ now = new Date() }: { readonly now?: Date }) {
  const t = useCopy();
  const [panel, setPanel] = useState<Panel>('safety');
  const periods = useMemo(() => recentPeriods(now), [now]);
  const [period, setPeriod] = useState(periods[0] ?? '');
  const picker = (
    <Select<string>
      label={t('governance.period')}
      value={period}
      options={periods.map((value) => ({ value, label: t('governance.periodOption', { month: monthName(value) }) }))}
      onChange={setPeriod}
    />
  );
  return (
    <Stack gap="6">
      <Text>{t('governance.intro')}</Text>
      <Tabs<Panel>
        label={t('governance.tabs.label')}
        value={panel}
        onChange={setPanel}
        tabs={[
          { value: 'safety', label: t('governance.tabs.safety'), panel: panel === 'safety' ? <SafetyPanel /> : null },
          {
            value: 'costs',
            label: t('governance.tabs.costs'),
            panel:
              panel === 'costs' ? (
                <Stack gap="4">
                  {picker}
                  <CostsPanel period={period} />
                </Stack>
              ) : null,
          },
          {
            value: 'tiers',
            label: t('governance.tabs.tiers'),
            panel:
              panel === 'tiers' ? (
                <Stack gap="4">
                  {picker}
                  <TiersPanel period={period} />
                </Stack>
              ) : null,
          },
          { value: 'ai', label: t('governance.tabs.ai'), panel: panel === 'ai' ? <AiPolicyPanel /> : null },
          { value: 'web', label: t('governance.tabs.web'), panel: panel === 'web' ? <WebSearchPanel /> : null },
        ]}
      />
    </Stack>
  );
}

/** The settings dialog's section (src/app/shell/settings-sections.ts). */
export function Component() {
  return <GovernanceSection />;
}
