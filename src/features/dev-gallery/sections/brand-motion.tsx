/**
 * The "Brand elevation and motion" gallery section: the elevation steps as raised cards (both schemes' shadow
 * values), and the durations and easings as dots that cross their track when Play is pressed (never on load; under
 * reduced motion they jump), each with its token, value and "use for" note, read from the active brand.
 * Specimens go above the anchor.
 */
import { useState } from 'react';
import type { DurationStep, EasingStep, ShadowStep } from '../../../../brand/types.ts';
import {
  DURATION_USAGE,
  EASING_USAGE,
  LOOP_USAGE,
  SHADOW_STEP_USAGE,
} from '../../../../scripts/lib/design-bible-usage.ts';
import { t } from '../../../copy/index.ts';
import { Button, Stack, Text, TokenSample, TokenScale, TokenValue } from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import { durationToken, easingToken, loopToken, shadowToken } from '../brand-data.ts';
import { schemeLabel, useBrandView } from '../brand-view.ts';

const note = (text: string) => t('gallery.brand.note', { note: text.replaceAll('`', '') });

export function BrandMotionSection() {
  const { brand } = useBrandView();
  const [played, setPlayed] = useState(false);
  return (
    <GallerySection name="brand-motion" title={t('gallery.brandMotion.title')}>
      <Specimen caption={t('gallery.brandMotion.shadowCaption')}>
        <TokenScale
          label={t('gallery.brandMotion.shadowList')}
          items={(Object.keys(brand.shadow) as ShadowStep[]).map((step) => ({
            id: step,
            title: t('gallery.brandMotion.shadow', { step }),
            token: shadowToken(step),
            note: note(SHADOW_STEP_USAGE[step]),
            sample: <TokenSample kind="shadow" token={shadowToken(step)} />,
            children: (
              <Stack gap="0.5" align="start">
                <TokenValue label={schemeLabel('light')} value={brand.shadow[step].light} />
                <TokenValue label={schemeLabel('dark')} value={brand.shadow[step].dark} />
              </Stack>
            ),
          }))}
        />
      </Specimen>
      <Specimen caption={t('gallery.brandMotion.motionCaption')}>
        <Stack gap="3" align="start">
          <Text as="p" size="sm" tone="muted">
            {t('gallery.brandMotion.motionNote')}
          </Text>
          <Button
            variant="secondary"
            icon="play"
            onClick={() => {
              setPlayed((value) => !value);
            }}
          >
            {t('gallery.brandMotion.play')}
          </Button>
        </Stack>
        <TokenScale
          label={t('gallery.brandMotion.motionList')}
          items={[
            ...(Object.keys(brand.motion.duration) as DurationStep[]).map((step) => ({
              id: `duration-${step}`,
              title: t('gallery.brandMotion.duration', { step }),
              token: durationToken(step),
              value: brand.motion.duration[step],
              note: note(DURATION_USAGE[step]),
              sample: <TokenSample kind="motion" token={durationToken(step)} played={played} />,
            })),
            ...(Object.keys(brand.motion.easing) as EasingStep[]).map((step) => ({
              id: `easing-${step}`,
              title: t('gallery.brandMotion.easing', { step }),
              token: easingToken(step),
              value: brand.motion.easing[step],
              note: note(EASING_USAGE[step]),
              sample: (
                <TokenSample kind="motion" token={durationToken('slow')} easing={easingToken(step)} played={played} />
              ),
            })),
            ...(['drift', 'breath'] as const).map((name) => ({
              id: `loop-${name}`,
              title: t('gallery.brandMotion.loop', { name }),
              token: loopToken(name),
              value: brand.motion.loop[name],
              note: note(LOOP_USAGE[name]),
            })),
          ]}
        />
      </Specimen>
      {/* @gen:specimens:brand-motion */}
    </GallerySection>
  );
}
