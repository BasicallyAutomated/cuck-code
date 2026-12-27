/**
 * Glue shared by the Brand sections (brand-*.tsx): the active brand with its contrast index, the "which brand is
 * this" callout, and the colour-role lists the colour sections render from COLOR_GROUPS. Composition only: every
 * visual is a library component (packages/ui/src/Tokens), every value comes from the active brand (../active-brand.ts).
 */
import type { ReactNode } from 'react';
import type { BrandConfig, ColorRole } from '../../../../brand/types.ts';
import type { ContrastColorRef } from '../../../../tools/vite-plugin-brand/contrast.ts';
import { t } from '../../../copy/index.ts';
import {
  Callout,
  ColorSample,
  Grid,
  Heading,
  Stack,
  Text,
  TokenScale,
  TokenValue,
  type TokenScaleItem,
} from '@cuckcode/ui';
import {
  COLOR_GROUPS,
  colorToken,
  colorValues,
  roleUsage,
  SCHEMES,
  type ColorGroupId,
  type Scheme,
  type Token,
} from '../brand-data.ts';
import { schemeLabel, type BrandView } from '../brand-view.ts';

/** Which brand file the sections show, whether it is a previewed variant, and whether tuning is live. */
export function ActiveBrandCallout({ view }: { readonly view: BrandView }) {
  const { file, variant } = view.source;
  return (
    <Callout tone={view.tuned ? 'warning' : 'accent'} icon="info" title={t('gallery.brand.active.title', { file })}>
      <Stack gap="1" align="start">
        <TokenValue value={file} />
        <Text as="p" size="sm">
          {variant !== null
            ? t('gallery.brand.active.variant', { variant })
            : file === 'brand/brand.config.ts'
              ? t('gallery.brand.active.main')
              : t('gallery.brand.active.other')}
        </Text>
        {view.tuned ? (
          <Text as="p" size="sm" weight="medium">
            {t('gallery.brand.active.tuned')}
          </Text>
        ) : null}
      </Stack>
    </Callout>
  );
}

/** One colour (a role, chart slot or syntax scope) in light and dark beside each other, with its contrast pairs. */
export function SchemePair({
  token,
  valueOf,
  contrastRef,
  view,
}: {
  readonly token: Token;
  readonly valueOf: (scheme: Scheme) => string;
  readonly contrastRef: ContrastColorRef;
  readonly view: BrandView;
}) {
  return (
    <Grid minColumn="md" gap="2">
      {SCHEMES.map((scheme) => (
        <ColorSample
          key={scheme}
          scheme={scheme}
          label={schemeLabel(scheme)}
          token={token}
          values={colorValues(valueOf(scheme))}
          contrast={view.contrast.pairsFor(contrastRef, scheme)}
        />
      ))}
    </Grid>
  );
}

function roleItem(role: ColorRole, view: BrandView): TokenScaleItem {
  const brand: BrandConfig = view.brand;
  return {
    id: role,
    title: t(`gallery.tune.roles.${role}`),
    token: colorToken(role),
    note: t('gallery.brand.note', { note: roleUsage(role) }),
    children: (
      <SchemePair
        token={colorToken(role)}
        valueOf={(scheme) => brand.color[role][scheme]}
        contrastRef={role}
        view={view}
      />
    ),
  };
}

/** The colour groups' roles, each group under its heading, from the COLOR_GROUPS registry. */
export function ColorGroups({ groups, view }: { readonly groups: readonly ColorGroupId[]; readonly view: BrandView }) {
  return groups.map((id): ReactNode => {
    const group = COLOR_GROUPS.find((entry) => entry.id === id);
    if (group === undefined) return null;
    const title = t(`gallery.brand.groups.${id}`);
    return (
      <Stack key={id} gap="2">
        <Heading level={3} size="md">
          {title}
        </Heading>
        <TokenScale
          label={t('gallery.brand.groupList', { group: title })}
          items={group.roles.map((role) => roleItem(role, view))}
        />
      </Stack>
    );
  });
}
