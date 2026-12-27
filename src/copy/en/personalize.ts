/**
 * Personalisation copy (capability group `personalize`; src/app/personalize): the theme picker in Settings ›
 * Appearance and the Accessibility section. Tone: docs/design-bible/02-voice-and-copy.md (settings stay literal).
 */
export const personalize = {
  themes: {
    label: 'Theme',
    description: 'Each theme comes in light and dark. Your choice above decides which you see.',
    /** Per selectable theme (src/app/personalize/themes.ts maps ids to these); a theme without one shows its id. */
    names: {
      default: '{appName}',
      dusk: 'Dusk',
      highContrast: 'High contrast',
    },
    descriptions: {
      default: 'The colours {appName} was made with.',
      dusk: 'Warmer, softer light.',
      highContrast: 'Stronger inks and edges, a thicker focus ring.',
    },
  },
  /** Settings › Appearance › Naming style (A1.14; src/app/personalize/NamingStyleSetting.tsx). */
  namingStyle: {
    label: 'Naming style',
    description: 'The words {appName} uses for its own things. Both names of every command always work.',
    cuck: 'Cuck',
    standard: 'Standard',
    /** The words the chosen style uses, so the choice is not a guess. */
    preview: 'You’ll see {agent}, {subagents} and {killSwitch}.',
    languageOnly: 'This language has plain wording only, so it shows Standard.',
  },
  accessibility: {
    title: 'Accessibility',
    description: 'Make {appName} easier to see, read and use. Changes show at once.',
    motion: {
      label: 'Reduce motion',
      description: 'Stops sliding, gliding and looping animations.',
      system: 'System',
      reduce: 'Reduce',
      full: 'Full',
      systemReduces: 'Your device asks for less motion, so it’s reduced.',
      systemPlays: 'Your device doesn’t ask for less motion.',
    },
    contrast: {
      label: 'High contrast',
      description: 'Darker text and edges on lighter backgrounds (the reverse in dark mode), in every theme.',
      system: 'System',
      more: 'On',
      standard: 'Off',
      systemMore: 'Your device asks for more contrast, so it’s on.',
      systemStandard: 'Your device doesn’t ask for more contrast.',
    },
    textSize: {
      label: 'Text size',
      description: 'Pages rearrange to fit, on top of your browser’s own text size.',
      steps: {
        default: 'Default',
        large: 'Large',
        larger: 'Larger',
        largest: 'Largest',
      },
    },
    font: {
      label: 'Reading font',
      description: 'A typeface drawn so similar letters are easy to tell apart. Downloads when you turn it on.',
    },
    underlineLinks: {
      label: 'Underline links',
      description: 'Every link gets a clear line under it, so links never depend on colour.',
    },
    focusEmphasis: {
      label: 'Stronger focus ring',
      description: 'A thicker outline around whatever the keyboard is on.',
    },
  },
  sync: {
    failed: 'Your display choices weren’t saved to your account',
    failedDescription: 'They still apply on this device. We’ll try again next time you change one.',
  },
} as const;
