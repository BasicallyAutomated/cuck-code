/**
 * Gallery building blocks: a titled section (stable `data-gallery-section` hook for e2e screenshots and
 * scans) and a captioned specimen.
 */
import { useId, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { GALLERY_SECTION_PARAM } from '../../app/route-paths.ts';
import { Heading, Stack, Text, type CopyText } from '@cuckcode/ui';
import styles from './gallery.module.css';

export function GallerySection({
  name,
  title,
  children,
}: {
  readonly name: string;
  readonly title: CopyText;
  readonly children: ReactNode;
}) {
  const headingId = useId();
  const [params] = useSearchParams();
  // `?section=` narrows the page to one section (or a few, comma-separated), so a test that drives one section's
  // popups doesn't pay for rendering (and scanning) the whole library.
  const only = params.get(GALLERY_SECTION_PARAM)?.split(',');
  if (only !== undefined && !only.includes(name)) return null;
  return (
    <section className={styles['section']} aria-labelledby={headingId} data-gallery-section={name}>
      <Heading level={2} size="xl" id={headingId}>
        {title}
      </Heading>
      {children}
    </section>
  );
}

export function Specimen({ caption, children }: { readonly caption: CopyText; readonly children: ReactNode }) {
  return (
    <Stack gap="2">
      <Text size="xs" weight="medium" tone="muted">
        {caption}
      </Text>
      {children}
    </Stack>
  );
}
