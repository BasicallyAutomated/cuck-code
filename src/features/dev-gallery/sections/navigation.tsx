/** Links and the three NavItem placements (rail, bottom tabs, drawer), each with a current item. */
import { paths } from '../../../app/route-paths.ts';
import { t } from '../../../copy/index.ts';
import { Grid, Link, NavItem, Stack, Text } from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import styles from '../gallery.module.css';

const EXTERNAL_SAMPLE = 'https://www.w3.org/WAI/standards-guidelines/wcag/';

function NavItems({ placement }: { readonly placement: 'rail' | 'tabs' | 'drawer' }) {
  return (
    <>
      <NavItem
        to={paths.route('chat')}
        icon="routeChat"
        label={t('shell.routes.chat')}
        current
        placement={placement}
        badge={3}
      />
      <NavItem
        to={paths.route('gallery')}
        icon="routeLibrary"
        label={t('gallery.navigation.sampleDestination')}
        current={false}
        placement={placement}
      />
      <NavItem
        to={paths.route('settings')}
        icon="routeSettings"
        label={t('shell.routes.settings')}
        current={false}
        placement={placement}
      />
    </>
  );
}

export function NavigationSection() {
  return (
    <GallerySection name="navigation" title={t('gallery.sections.navigation')}>
      <Stack gap="6">
        <Specimen caption={t('gallery.captions.variants')}>
          <Text as="p">
            <Link to={paths.route('settings')}>{t('gallery.navigation.internal')}</Link>
          </Text>
          <Text as="p">
            <Link to={EXTERNAL_SAMPLE} external>
              {t('gallery.navigation.external')}
            </Link>
          </Text>
        </Specimen>
        <Grid gap="6" minColumn="sm">
          <Specimen caption={t('gallery.navigation.rail')}>
            <nav className={styles['nav-rail']} aria-label={t('gallery.navigation.rail')}>
              <NavItems placement="rail" />
            </nav>
          </Specimen>
          <Specimen caption={t('gallery.navigation.drawer')}>
            <nav className={styles['nav-drawer']} aria-label={t('gallery.navigation.drawer')}>
              <NavItems placement="drawer" />
            </nav>
          </Specimen>
        </Grid>
        <Specimen caption={t('gallery.navigation.tabs')}>
          <nav className={styles['nav-tabs']} aria-label={t('gallery.navigation.tabs')}>
            <NavItems placement="tabs" />
          </nav>
        </Specimen>
        {/* @gen:specimens:navigation */}
      </Stack>
    </GallerySection>
  );
}
