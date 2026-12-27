/**
 * ConsentPanel — what agreeing means (the props' JSDoc in ../../types.ts says when to use it): the ConsentHeader, the
 * intro line, the ScopeList, the notes, then the caller's settings.
 */
import { t } from '../../adapters/strings.ts';
import type { ConsentPanelProps } from '../../types.ts';
import { ConsentHeader } from '../ConsentHeader/ConsentHeader.tsx';
import { ScopeList } from '../ScopeList/ScopeList.tsx';
import styles from './ConsentPanel.module.css';

export function ConsentPanel({ subject, intro, groups, notes = [], children, headingLevel = 2 }: ConsentPanelProps) {
  return (
    <div className={styles['consent-panel']} data-ui="consent-panel">
      <ConsentHeader subject={subject} headingLevel={headingLevel} />
      <p className={styles['intro']}>{intro ?? t('ui.consentPanel.intro', { name: subject.name })}</p>
      <ScopeList
        label={t('ui.consentPanel.scopesLabel', { name: subject.name })}
        groups={groups}
        empty={t('ui.consentPanel.nothing')}
        headingLevel={headingLevel === 2 ? 3 : 4}
      />
      {notes.length === 0 ? null : (
        <ul className={styles['notes']}>
          {notes.map((note, index) => (
            <li key={index}>{note}</li>
          ))}
        </ul>
      )}
      {children}
    </div>
  );
}
