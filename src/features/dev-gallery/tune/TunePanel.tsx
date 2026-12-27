/**
 * The design tuning panel (`/__gallery?tune`, dev and e2e builds only): a Sheet beside the gallery (from the bottom
 * on compact layouts) whose controls retune the active brand live, with the contrast policy `brand:check` enforces
 * run against every change. Nothing is written to disk: "Copy as config" puts the changed fields on the clipboard,
 * "Download as variant" hands over a brand/variants/<name>.ts file (docs/rebranding.md › Experimenting with designs).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import type { RadiusRole } from '../../../../brand/types.ts';
import type { ContrastRow } from '../../../../tools/vite-plugin-brand/contrast.ts';
import { RADIUS_ROLES } from '../../../../tools/vite-plugin-brand/roles.ts';
import { GALLERY_TUNE_PARAM } from '../../../app/route-paths.ts';
import { useServices } from '../../../app/services.ts';
import { useLayoutClass } from '../../../app/shell/layout.ts';
import { t } from '../../../copy/index.ts';
import {
  Button,
  ColorField,
  Disclosure,
  Grid,
  Heading,
  Inline,
  SegmentedControl,
  Select,
  Sheet,
  Slider,
  Stack,
  Switch,
  Tabs,
  Text,
  TextField,
  useAnnounce,
  useToast,
} from '@cuckcode/ui';
import type { GalleryTheme } from '../theme.ts';
import {
  contrastCheck,
  loadedFamilies,
  opaqueHex,
  RADIUS_STEPS,
  TUNE_RANGES,
  tunableRoles,
  tunedFragment,
  tunedVariant,
  variantNameFrom,
  withColor,
  withRadiusRole,
  type FontSlot,
  type Scheme,
} from './tuning.ts';
import { useTune, type Tune } from './use-tune.ts';

type View = 'colors' | 'type' | 'shape' | 'motion';

/** Failing pairs listed by name; the rest are counted. */
const LISTED_FAILURES = 12;
const PERCENT = { kind: 'percent' } as const;

/** Slider steps are binary fractions: keep stored values readable (0.15, not 0.15000000000000002). */
const tidy = (value: number): number => Math.round(value * 1000) / 1000;

function ColorList({ tune, scheme }: { readonly tune: Tune; readonly scheme: Scheme }) {
  const roles = useMemo(() => tunableRoles(tune.base), [tune.base]);
  return (
    <Grid minColumn="sm" gap="4" align="start">
      {roles.map((role) => {
        return (
          <ColorField
            key={role}
            label={t(`gallery.tune.roles.${role}`)}
            value={opaqueHex(tune.tuned.color[role][scheme]) ?? ''}
            onChange={(hex) => {
              tune.update((state) => withColor(tune.base, state, role, scheme, hex));
            }}
          />
        );
      })}
    </Grid>
  );
}

function ColorsView({
  tune,
  scheme,
  onSchemeChange,
}: {
  readonly tune: Tune;
  readonly scheme: Scheme;
  readonly onSchemeChange: (scheme: Scheme) => void;
}) {
  return (
    <Tabs<Scheme>
      label={t('gallery.tune.schemes.label')}
      value={scheme}
      onChange={onSchemeChange}
      tabs={[
        { value: 'light', label: t('gallery.tune.schemes.light'), panel: <ColorList tune={tune} scheme="light" /> },
        { value: 'dark', label: t('gallery.tune.schemes.dark'), panel: <ColorList tune={tune} scheme="dark" /> },
      ]}
    />
  );
}

function TypeView({ tune }: { readonly tune: Tune }) {
  const families = useMemo(() => loadedFamilies(tune.base), [tune.base]);
  // Family names are data (the brand's own), shown as they are.
  const options = families.map((role) => ({
    value: role.family,
    label: t('gallery.tune.type.family', { family: role.family }),
  }));
  const select = (slot: FontSlot) => (
    <Select<string>
      label={t(`gallery.tune.type.${slot}`)}
      value={tune.tuned.typography.fonts[slot].family}
      options={options}
      onChange={(family) => {
        tune.update((state) => ({ ...state, fonts: { ...state.fonts, [slot]: family } }));
      }}
    />
  );
  return (
    <Stack gap="4">
      {select('sans')}
      {select('display')}
      <Slider
        label={t('gallery.tune.type.size')}
        value={tune.state.typeSize}
        {...TUNE_RANGES.typeSize}
        format={PERCENT}
        onChange={(value) => {
          tune.update((state) => ({ ...state, typeSize: tidy(value) }));
        }}
      />
      <Slider
        label={t('gallery.tune.type.ratio')}
        description={t('gallery.tune.type.ratioDescription')}
        value={tune.state.typeRatio}
        {...TUNE_RANGES.typeRatio}
        format={PERCENT}
        onChange={(value) => {
          tune.update((state) => ({ ...state, typeRatio: tidy(value) }));
        }}
      />
    </Stack>
  );
}

function ShapeView({ tune }: { readonly tune: Tune }) {
  const roleSlider = (role: RadiusRole) => {
    const step = tune.tuned.radiusRoles[role];
    return (
      <Slider
        key={role}
        label={t(`gallery.tune.shape.roles.${role}`)}
        description={t('gallery.tune.shape.step', { step })}
        value={RADIUS_STEPS.indexOf(step)}
        min={0}
        max={RADIUS_STEPS.length - 1}
        step={1}
        onChange={(index) => {
          const next = RADIUS_STEPS[index] ?? step;
          tune.update((state) => withRadiusRole(tune.base, state, role, next));
        }}
      />
    );
  };
  return (
    <Stack gap="4">
      <Slider
        label={t('gallery.tune.shape.spacing')}
        value={tune.state.spaceScale}
        {...TUNE_RANGES.spaceScale}
        format={PERCENT}
        onChange={(value) => {
          tune.update((state) => ({ ...state, spaceScale: tidy(value) }));
        }}
      />
      <Slider
        label={t('gallery.tune.shape.shadow')}
        value={tune.state.shadowStrength}
        {...TUNE_RANGES.shadowStrength}
        format={PERCENT}
        onChange={(value) => {
          tune.update((state) => ({ ...state, shadowStrength: tidy(value) }));
        }}
      />
      <Slider
        label={t('gallery.tune.shape.radiusScale')}
        value={tune.state.radiusScale}
        {...TUNE_RANGES.radiusScale}
        format={PERCENT}
        onChange={(value) => {
          tune.update((state) => ({ ...state, radiusScale: tidy(value) }));
        }}
      />
      <Heading level={3} size="md">
        {t('gallery.tune.shape.radiusRolesTitle')}
      </Heading>
      {RADIUS_ROLES.map(roleSlider)}
    </Stack>
  );
}

function MotionView({ tune }: { readonly tune: Tune }) {
  return (
    <Stack gap="4">
      <Slider
        label={t('gallery.tune.motion.speed')}
        description={t('gallery.tune.motion.speedDescription')}
        value={tune.state.motionSpeed}
        {...TUNE_RANGES.motionSpeed}
        format={PERCENT}
        onChange={(value) => {
          tune.update((state) => ({ ...state, motionSpeed: tidy(value) }));
        }}
      />
      <Slider
        label={t('gallery.tune.motion.stroke')}
        value={tune.tuned.icon.strokeWidth}
        {...TUNE_RANGES.iconStroke}
        onChange={(value) => {
          tune.update((state) => ({ ...state, iconStroke: tidy(value) }));
        }}
      />
      <Switch
        label={t('gallery.tune.motion.glyphs')}
        description={t('gallery.tune.motion.glyphsDescription')}
        checked={tune.tuned.icon.glyphs === 'brand'}
        onChange={(checked) => {
          tune.update((state) => ({ ...state, glyphs: checked ? 'brand' : 'base' }));
        }}
      />
    </Stack>
  );
}

function ContrastSummary({ failing, total }: { readonly failing: readonly ContrastRow[]; readonly total: number }) {
  const listed = failing.slice(0, LISTED_FAILURES);
  return (
    <Stack gap="2" role="region" aria-label={t('gallery.tune.contrast.title')}>
      <Heading level={3} size="md">
        {t('gallery.tune.contrast.title')}
      </Heading>
      <Text as="p" size="sm" tone={failing.length === 0 ? 'success' : 'danger'} weight="medium">
        {failing.length === 0
          ? t('gallery.tune.contrast.pass', { total })
          : t('gallery.tune.contrast.failing', { count: failing.length, total })}
      </Text>
      {listed.length > 0 ? (
        // Collapsed by default, so a failing pick does not push the controls being dragged.
        <Disclosure showLabel={t('gallery.tune.contrast.show')} hideLabel={t('gallery.tune.contrast.hide')}>
          <Stack gap="1">
            <Stack as="ul" gap="1">
              {listed.map((row) => (
                <Stack as="li" key={`${row.scheme} ${row.fg} ${row.bg}`}>
                  <Text size="sm">
                    {t('gallery.tune.contrast.row', {
                      scheme: row.scheme === 'light' ? t('gallery.tune.schemes.light') : t('gallery.tune.schemes.dark'),
                      fg: row.fg,
                      bg: row.bg,
                      ratio: row.ratio.toFixed(2),
                      min: row.min,
                    })}
                  </Text>
                </Stack>
              ))}
            </Stack>
            {failing.length > LISTED_FAILURES ? (
              <Text as="p" size="sm" tone="muted">
                {t('gallery.tune.contrast.more', { count: failing.length - LISTED_FAILURES })}
              </Text>
            ) : null}
          </Stack>
        </Disclosure>
      ) : null}
    </Stack>
  );
}

function Tuner({
  theme,
  onThemeChange,
}: {
  readonly theme: GalleryTheme;
  readonly onThemeChange: (theme: GalleryTheme) => void;
}) {
  const tune = useTune();
  const { platform } = useServices();
  const layout = useLayoutClass();
  const toast = useToast();
  const announce = useAnnounce();
  const [view, setView] = useState<View>('colors');
  const [scheme, setScheme] = useState<Scheme>(theme === 'dark' ? 'dark' : 'light');
  const { failing: rows, total } = useMemo(() => contrastCheck(tune.tuned), [tune.tuned]);

  // Say when the verdict changes (not on every slider step).
  const lastCount = useRef(rows.length);
  useEffect(() => {
    if (lastCount.current === rows.length) return;
    const wasPassing = lastCount.current === 0;
    lastCount.current = rows.length;
    if (rows.length === 0) announce(t('gallery.tune.contrast.announcePass'));
    else if (wasPassing) announce(t('gallery.tune.contrast.announceFailing', { count: rows.length }));
  }, [rows.length, announce]);

  const fileName = variantNameFrom(tune.name) || 'my-variant';

  const copy = (): void => {
    const fragment = tunedFragment(tune.base, tune.tuned);
    if (fragment === '') {
      toast.show({ title: t('gallery.tune.save.unchanged') });
      return;
    }
    // Synchronous inside the click (Safari/WKWebView refuse clipboard writes after an await).
    void platform.copyText(fragment).then((copied) => {
      toast.show(
        copied
          ? { title: t('gallery.tune.save.copied'), tone: 'success' }
          : { title: t('gallery.tune.save.copyFailed'), tone: 'danger' },
      );
    });
  };

  const download = (): void => {
    if (tune.neutral) {
      toast.show({ title: t('gallery.tune.save.unchanged') });
      return;
    }
    const save = platform.saveFile;
    if (save === undefined) return;
    // Synchronous inside the click, like Copy: the browser hands the file to its downloads.
    void save({
      name: `${fileName}.ts`,
      type: 'text/plain;charset=utf-8',
      data: tunedVariant(fileName, tune.base, tune.tuned),
    }).then((saved) => {
      toast.show(
        saved
          ? { title: t('gallery.tune.save.downloaded'), tone: 'success' }
          : { title: t('gallery.tune.save.downloadFailed'), tone: 'danger' },
      );
    });
  };

  const reset = (): void => {
    tune.reset();
    toast.show({ title: t('gallery.tune.save.resetDone') });
  };

  return (
    <>
      <Button
        variant="secondary"
        icon="settings"
        onClick={() => {
          tune.setOpen(true);
        }}
      >
        {t('gallery.tune.open')}
      </Button>
      <Sheet
        open={tune.open}
        onOpenChange={tune.setOpen}
        title={t('gallery.tune.title')}
        description={t('gallery.tune.description')}
        edge={layout === 'compact' ? 'bottom' : 'end'}
        // Non-modal: the gallery stays undimmed and scrollable beside the panel, so you see what you tune.
        modal={false}
        footer={
          <Inline gap="2" wrap>
            <Button variant="primary" icon="copy" onClick={copy}>
              {t('gallery.tune.save.copy')}
            </Button>
            {platform.saveFile === undefined ? null : (
              <Button variant="secondary" icon="file" onClick={download}>
                {t('gallery.tune.save.download')}
              </Button>
            )}
            <Button variant="ghost" icon="regenerate" onClick={reset}>
              {t('gallery.tune.save.reset')}
            </Button>
          </Inline>
        }
      >
        <Stack gap="5">
          <ContrastSummary failing={rows} total={total} />
          <SegmentedControl<View>
            label={t('gallery.tune.view.label')}
            value={view}
            onChange={setView}
            options={[
              { value: 'colors', label: t('gallery.tune.view.colors') },
              { value: 'type', label: t('gallery.tune.view.type') },
              { value: 'shape', label: t('gallery.tune.view.shape') },
              { value: 'motion', label: t('gallery.tune.view.motion') },
            ]}
          />
          {view === 'colors' ? (
            <ColorsView
              tune={tune}
              scheme={scheme}
              onSchemeChange={(next) => {
                setScheme(next);
                // Editing a scheme's colors previews that scheme.
                onThemeChange(next);
              }}
            />
          ) : view === 'type' ? (
            <TypeView tune={tune} />
          ) : view === 'shape' ? (
            <ShapeView tune={tune} />
          ) : (
            <MotionView tune={tune} />
          )}
          <TextField
            label={t('gallery.tune.save.name')}
            description={t('gallery.tune.save.nameDescription', { file: fileName })}
            value={tune.name}
            onChange={tune.setName}
          />
        </Stack>
      </Sheet>
    </>
  );
}

/** The panel's launcher and Sheet, when the page was opened with `?tune`; nothing otherwise. */
export function GalleryTuner(props: {
  readonly theme: GalleryTheme;
  readonly onThemeChange: (theme: GalleryTheme) => void;
}) {
  const [params] = useSearchParams();
  return params.has(GALLERY_TUNE_PARAM) ? <Tuner {...props} /> : null;
}
