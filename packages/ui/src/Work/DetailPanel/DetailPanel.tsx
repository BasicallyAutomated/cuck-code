/**
 * DetailPanel — one record in full, as a panel's CONTENT (DetailPanelProps; the frame around it is a Sheet or a
 * SidePanel): its head (a CardHeader: eyebrow, title, badges, the actions at the end), its properties (a
 * DescriptionList), then titled sections (SectionHeader + content).
 */
import type { DetailPanelProps } from '../../types.ts';
import { CardHeader } from '../../CardHeader/CardHeader.tsx';
import { DescriptionList } from '../../DescriptionList/DescriptionList.tsx';
import { SectionHeader } from '../SectionHeader/SectionHeader.tsx';
import styles from './DetailPanel.module.css';

export function DetailPanel({
  eyebrow,
  title,
  headingLevel = 2,
  badges,
  actions,
  properties,
  propertiesLabel,
  sections,
  sectionLevel = 3,
}: DetailPanelProps) {
  return (
    <div className={styles['detail-panel']} data-ui="detail-panel">
      <CardHeader
        title={title}
        headingLevel={headingLevel}
        {...(eyebrow === undefined ? {} : { eyebrow })}
        {...(badges === undefined ? {} : { badges })}
        {...(actions === undefined ? {} : { trailing: actions })}
      />
      {properties === undefined || properties.length === 0 ? null : (
        <DescriptionList
          layout="properties"
          items={properties}
          {...(propertiesLabel === undefined ? {} : { label: propertiesLabel })}
        />
      )}
      {sections.map((section) => (
        <section key={section.id} className={styles['section']} aria-labelledby={`detail-${section.id}`}>
          <SectionHeader
            id={`detail-${section.id}`}
            title={section.title}
            level={sectionLevel}
            {...(section.count === undefined ? {} : { count: section.count })}
            {...(section.countLabel === undefined ? {} : { countLabel: section.countLabel })}
            {...(section.actions === undefined ? {} : { actions: section.actions })}
          />
          {section.content}
        </section>
      ))}
    </div>
  );
}
