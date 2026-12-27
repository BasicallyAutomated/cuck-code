/** SettingsSection — a titled group of settings (a <section> named by its heading; `id` is the anchor target). */
import type { SettingsSectionProps } from '../types.ts';
import { Heading } from '../Heading/Heading.tsx';
import styles from './SettingsSection.module.css';

export function SettingsSection({ id, headingLevel = 2, title, description, children }: SettingsSectionProps) {
  const titleId = `${id}-title`;
  return (
    <section id={id} aria-labelledby={titleId} className={styles['section']}>
      <div className={styles['header']}>
        <Heading level={headingLevel} size={headingLevel === 2 ? 'xl' : 'lg'} id={titleId}>
          {title}
        </Heading>
        {description !== undefined ? <p className={styles['description']}>{description}</p> : null}
      </div>
      <div className={styles['rows']}>{children}</div>
    </section>
  );
}
