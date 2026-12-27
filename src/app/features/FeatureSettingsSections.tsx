/**
 * Settings sections (manifest `settingsSections`, the shell's, the settings dialog's own), rendered for the group the
 * dialog shows: each a titled SettingsSection around its lazily loaded rows, so only these sections' code loads and
 * only their queries run. `reveal` names a section the address asked for (`?settings=<group>/<section>`): once its
 * rows have loaded it is scrolled into view and its focus ring flashes; a new `token` asks again for the same one.
 */
import { memo, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useCopy } from '../../copy/index.ts';
import { SettingsSection, Skeleton } from '@cuckcode/ui';
import styles from './feature-settings.module.css';
import { settingsSectionElementId, type SettingsSectionView } from './settings-sections.ts';

/** How long a revealed section keeps its ring. */
const FLASH_MS = 1600;

export interface SettingsReveal {
  readonly id: string;
  /** Changes for every request, so asking for the same section again scrolls and flashes again. */
  readonly token: number;
}

/** Calls back when it mounts (inside the section's Suspense: after its rows arrived). */
function Reveal({ onShown }: { readonly onShown: () => void }) {
  useEffect(onShown, [onShown]);
  return null;
}

function SectionFrame({ view, reveal }: { readonly view: SettingsSectionView; readonly reveal: number | null }) {
  const t = useCopy();
  const frame = useRef<HTMLDivElement>(null);
  const [flashing, setFlashing] = useState(false);
  const { Component } = view;
  const onShown = useCallback(() => {
    frame.current?.scrollIntoView({ block: 'start' });
    setFlashing(true);
    const timer = setTimeout(() => {
      setFlashing(false);
    }, FLASH_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  return (
    <div ref={frame} className={[styles['frame'], flashing ? styles['flash'] : null].filter(Boolean).join(' ')}>
      {view.selfFramed === true ? (
        <Suspense fallback={<Busy />}>
          <Component />
          {reveal === null ? null : <Reveal key={reveal} onShown={onShown} />}
        </Suspense>
      ) : (
        <SettingsSection headingLevel={3} id={settingsSectionElementId(view.id)} title={t(view.titleKey)}>
          <Suspense fallback={<Busy />}>
            <Component />
            {reveal === null ? null : <Reveal key={reveal} onShown={onShown} />}
          </Suspense>
        </SettingsSection>
      )}
    </div>
  );
}

/** Busy while the rows' chunk loads: the Skeleton itself is hidden from assistive technology. */
function Busy() {
  return (
    <div aria-busy="true">
      <Skeleton />
    </div>
  );
}

export interface FeatureSettingsSectionsProps {
  readonly sections: readonly SettingsSectionView[];
  readonly reveal?: SettingsReveal | null;
}

export const FeatureSettingsSections = memo(function FeatureSettingsSections({
  sections,
  reveal = null,
}: FeatureSettingsSectionsProps) {
  return sections.map((view) => (
    <SectionFrame key={view.id} view={view} reveal={reveal?.id === view.id ? reveal.token : null} />
  ));
});
