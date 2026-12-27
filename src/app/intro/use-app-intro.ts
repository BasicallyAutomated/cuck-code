/**
 * The shell's intro (capability `mascot.intro`): whether it plays on this start, decided once when the shell
 * mounts (a later navigation never brings it back), and what to do when it ends (remember it was seen).
 */
import { useCallback, useState } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { appPath, paths } from '../route-paths.ts';
import { introSeen, markIntroSeen } from './seen.ts';
import { shouldPlayIntro } from './policy.ts';

export interface AppIntro {
  /** True when this start plays the intro: the shell wraps itself in IntroSequence. */
  readonly play: boolean;
  /** Pass to IntroSequence's onFinish. */
  readonly onFinish: () => void;
}

export function useAppIntro(): AppIntro {
  const mode = CAPABILITIES.mascot.intro;
  const [play] = useState(
    () =>
      mode !== 'off' &&
      shouldPlayIntro({
        mode,
        onDeepLinks: CAPABILITIES.mascot.introOnDeepLinks,
        pathname: appPath(),
        search: window.location.search,
        homePath: paths.home(),
        seen: introSeen(mode),
        devSurfaces: __DEV_SURFACES__,
      }),
  );
  const onFinish = useCallback(() => {
    markIntroSeen(mode);
  }, [mode]);
  return { play, onFinish };
}
