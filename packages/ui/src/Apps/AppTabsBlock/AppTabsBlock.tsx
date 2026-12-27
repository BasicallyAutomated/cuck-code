/**
 * AppTabsBlock — an app's tabs (the props' JSDoc in ../../types.ts says when to use it): the library's Tabs, each
 * panel a block list; the first tab shows first. The tab list is named by the tabs' labels joined (data).
 */
import { useState } from 'react';
import type { AppTabsBlockProps } from '../../types.ts';
import { Tabs } from '../../Tabs/Tabs.tsx';
import { AppBlockList } from '../AppBlockList/AppBlockList.tsx';
import { dataText } from '../runtime.ts';

export function AppTabsBlock({ block }: AppTabsBlockProps) {
  const first = block.tabs[0]?.id ?? '';
  const [chosen, setChosen] = useState(first);
  const value = block.tabs.some((tab) => tab.id === chosen) ? chosen : first;
  return (
    <Tabs
      label={dataText(block.tabs.map((tab) => tab.label).join(' · '))}
      value={value}
      onChange={setChosen}
      tabs={block.tabs.map((tab) => ({
        value: tab.id,
        label: dataText(tab.label),
        panel: <AppBlockList blocks={tab.children} />,
      }))}
    />
  );
}
