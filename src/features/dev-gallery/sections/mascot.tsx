/**
 * The "Watcher and intro" gallery section (`mascot`): the Watcher at sm/md/lg and once, the Wordmark's lockups, the
 * IntroSequence over a mock shell, and the TagEye (the logo that watches): a Working switch morphs it between the logo
 * and the eye, beside fixed samples of both states in each ink. A reduced-motion preview holds every watcher still,
 * open, and swaps the TagEye without its morph (the theme toggle above shows light and dark).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  BrandMark,
  Box,
  Button,
  Inline,
  IntroLanding,
  IntroSequence,
  Skeleton,
  Stack,
  Switch,
  TagEye,
  Text,
  Watcher,
  Wordmark,
} from '@cuckcode/ui';
import styles from '../gallery.module.css';

const SIZES = ['sm', 'md', 'lg'] as const;
const INKS = ['brand', 'accent', 'ink'] as const;

/** How long the demo's "app" takes to get ready before the splash fades. */
const DEMO_LOAD_MS = 900;

export function MascotSection() {
  const [still, setStill] = useState(false);
  return (
    <GallerySection name="mascot" title={t('gallery.mascot.title')}>
      <Inline gap="4" wrap role="group" aria-label={t('gallery.mascot.controls')}>
        <Switch label={t('gallery.mascot.reducedMotion')} checked={still} onChange={setStill} />
      </Inline>
      <Specimen caption={t('gallery.mascot.watcher.caption')}>
        <Inline gap="6" align="end" wrap>
          {SIZES.map((size) => (
            <Watcher key={size} size={size} still={still} label={t('gallery.mascot.watcher.working')} />
          ))}
        </Inline>
      </Specimen>
      <Specimen caption={t('gallery.mascot.once.caption')}>
        <Watcher once still={still} />
      </Specimen>
      <Specimen caption={t('gallery.mascot.wordmark.caption')}>
        <Stack gap="4">
          <Inline gap="6" align="center" wrap>
            <Wordmark />
            <Wordmark withMark />
          </Inline>
          <Wordmark size="lg" />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.mascot.intro.caption')}>
        <IntroDemo />
      </Specimen>
      <Specimen caption={t('gallery.mascot.tagEye.caption')}>
        <TagEyeDemo still={still} />
      </Specimen>
      <Specimen caption={t('gallery.mascot.tagEye.inksCaption')}>
        <Inline gap="6" align="center" wrap>
          {INKS.map((ink) => (
            <Inline key={ink} gap="3" align="center">
              <TagEye ink={ink} still={still} />
              <TagEye ink={ink} still={still} watching />
            </Inline>
          ))}
        </Inline>
      </Specimen>
      {/* @gen:specimens:mascot */}
    </GallerySection>
  );
}

/** The TagEye at sm/md/lg: the Working switch morphs it from the logo into the eye and back. */
function TagEyeDemo({ still }: { readonly still: boolean }) {
  const [working, setWorking] = useState(false);
  return (
    <Stack gap="4">
      <Switch label={t('gallery.mascot.tagEye.working')} checked={working} onChange={setWorking} />
      <Inline gap="6" align="end" wrap>
        {SIZES.map((size) => (
          <TagEye key={size} size={size} watching={working} still={still} />
        ))}
      </Inline>
    </Stack>
  );
}

/** A mock shell (rail, sidebar, main) the intro plays over; "Play intro" replays it with a short fake load. */
function IntroDemo() {
  const [run, setRun] = useState(0);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (run === 0) return undefined;
    const timer = window.setTimeout(() => {
      setReady(true);
    }, DEMO_LOAD_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [run]);
  const play = () => {
    setReady(false);
    setRun(run + 1);
  };
  return (
    <Stack gap="3">
      <Inline gap="3">
        <Button size="sm" variant="secondary" icon="play" onClick={play}>
          {t('gallery.mascot.intro.play')}
        </Button>
      </Inline>
      <Box border radius="container" surface="bg">
        <div className={styles['intro-frame']}>
          {run === 0 ? (
            <MockShell />
          ) : (
            <IntroSequence key={run} ready={ready}>
              <MockShell />
            </IntroSequence>
          )}
        </div>
      </Box>
    </Stack>
  );
}

function MockShell(): ReactNode {
  return (
    <div className={styles['intro-shell']}>
      <Box surface="raised" padding="3" radius="panel">
        <Stack gap="3">
          <Skeleton shape="circle" size="sm" />
          <Skeleton shape="circle" size="sm" />
          <Skeleton shape="circle" size="sm" />
        </Stack>
      </Box>
      <Box surface="surface" padding="3" radius="panel">
        <Skeleton lines={5} />
      </Box>
      <Box surface="surface" padding="4" radius="panel">
        <Stack gap="3">
          <IntroLanding>
            <BrandMark size="sm" decorative />
          </IntroLanding>
          <Text weight="medium">{t('gallery.mascot.intro.main')}</Text>
          <Skeleton lines={3} />
        </Stack>
      </Box>
    </div>
  );
}
