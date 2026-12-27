/**
 * Valid CSS fixtures, each formatted the way Prettier writes it and placed at the path it pretends to live at.
 * They double as reference examples of what the repository config accepts in each location; config.test.ts
 * asserts every one lints clean with stylelint.config.js AND compiles with Lightning CSS (the build's CSS
 * transformer), so lint can never certify CSS the build rejects.
 */
export interface CssFixture {
  readonly file: string;
  readonly code: string;
}

export const VALID_FIXTURES: Readonly<Record<string, CssFixture>> = {
  uiComponent: {
    file: 'packages/ui/src/Button/button.module.css',
    code: `@layer components {
  .root {
    --_pad-inline: var(--cc-space-3);

    display: inline-flex;
    gap: var(--cc-space-2);
    align-items: center;
    min-block-size: var(--cc-layout-touch-target);
    padding-block: var(--cc-space-1_5);
    padding-inline: var(--_pad-inline);
    border: thin solid var(--cc-color-border);
    border-radius: var(--cc-radius-md);
    background-color: var(--cc-color-surface);
    color: var(--cc-color-fg);
    font-family: var(--cc-font-sans);
    font-size: var(--cc-font-size-md);
    font-weight: var(--cc-font-weight-medium);
    line-height: var(--cc-line-height-md);
    letter-spacing: var(--cc-letter-spacing-normal);
    cursor: pointer;
    transition:
      background-color var(--cc-duration-fast) var(--cc-easing-standard),
      box-shadow var(--cc-duration-fast) var(--cc-easing-standard);
  }

  .root:hover {
    background-color: var(--cc-color-surface-hover);
  }

  .root:focus-visible {
    outline: var(--cc-focus-ring-width) solid var(--cc-focus-ring-color);
    outline-offset: var(--cc-focus-ring-offset);
  }

  .inset:focus-visible {
    outline-offset: calc(var(--cc-focus-ring-width) * -1);
    box-shadow: inset 0 0 0 var(--cc-focus-ring-width) var(--cc-focus-ring-color);
  }

  .root[data-disabled] {
    cursor: not-allowed;
    opacity: 1;
  }

  .root svg {
    flex: none;
    inline-size: var(--cc-icon-size-md);
    block-size: var(--cc-icon-size-md);
    stroke: currentcolor;
    stroke-width: var(--cc-icon-stroke);
  }

  .popup {
    z-index: var(--cc-z-popover);
    max-inline-size: min(65ch, 100%);
    max-block-size: var(--available-height);
    padding-block-end: max(var(--cc-space-2), env(safe-area-inset-bottom));
    box-shadow: var(--cc-shadow-md);
    transform-origin: var(--transform-origin);
  }

  .indicator {
    inset-inline-start: var(--active-tab-left, 0);
    inline-size: var(--active-tab-width);
    transition: inset-inline-start var(--cc-duration-base) var(--cc-easing-emphasized);
  }

  .dialog {
    --_lift: calc(var(--cc-space-2) * -1);

    position: fixed;
    inset-block-start: 50%;
    inset-inline-start: 50%;
    inline-size: min(40rem, calc(100vw - var(--cc-space-8)));
    translate: -50% calc(-50% + var(--_lift));
  }

  .spinner {
    --_ring-opacity: 1;

    inline-size: var(--cc-icon-size-md);
    block-size: var(--cc-icon-size-md);
    border: var(--cc-focus-ring-width) solid var(--cc-color-border);
    border-block-start-color: var(--cc-color-accent);
    border-radius: var(--cc-radius-full);
    opacity: var(--_ring-opacity);
    animation: spin var(--cc-duration-slow) linear infinite;
  }

  @keyframes spin {
    to {
      rotate: 1turn;
    }
  }

  .code {
    font-family: var(--cc-font-mono);
    font-variant-numeric: tabular-nums;
    text-align: start;
  }

  @media (forced-colors: active) {
    .root[aria-pressed='true'] {
      outline: thin solid currentcolor;
    }
  }
}
`,
  },

  featureModule: {
    file: 'src/features/chat/composer/composer.module.css',
    code: `@layer features {
  .composer {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: var(--space-2);
    max-inline-size: var(--layout-content-max-width);
    margin-inline: auto;
    padding-inline: var(--space-4);
    padding-block-end: max(var(--space-3), env(safe-area-inset-bottom));

    :global([data-layout='compact']) & {
      padding-inline: var(--space-2);
    }
  }

  .timeline {
    overflow-anchor: none;
    block-size: calc(100dvh - var(--layout-header-height));
    overscroll-behavior: none;
    scrollbar-gutter: stable;
  }

  .actions {
    display: flex;
    justify-content: end;

    & > .action:focus-visible {
      outline-offset: var(--focus-ring-offset);
    }
  }
}
`,
  },

  scrollbars: {
    file: 'packages/ui/src/styles/scrollbars.css',
    code: `@layer base {
  @supports (scrollbar-color: auto) {
    :root {
      scrollbar-color: var(--cc-color-scrollbar-thumb) var(--cc-color-scrollbar-track);
    }

    *,
    *::before,
    *::after {
      scrollbar-width: thin;
    }
  }

  @supports not (scrollbar-color: auto) {
    *::-webkit-scrollbar {
      inline-size: var(--cc-scrollbar-size);
      block-size: var(--cc-scrollbar-size);
    }

    *::-webkit-scrollbar-thumb {
      border-radius: var(--cc-radius-full);
      background-color: var(--cc-color-scrollbar-thumb);
    }

    *::-webkit-scrollbar-thumb:hover {
      background-color: var(--cc-color-scrollbar-thumb-hover);
    }

    *::-webkit-scrollbar-track {
      background-color: var(--cc-color-scrollbar-track);
    }
  }
}
`,
  },

  reset: {
    file: 'packages/ui/src/styles/reset.css',
    code: `@layer reset {
  *,
  *::before,
  *::after {
    box-sizing: border-box;
  }

  html {
    overscroll-behavior: none;
    text-size-adjust: none;
    -webkit-tap-highlight-color: transparent;
  }

  body {
    margin: 0;
    background-color: var(--cc-color-bg);
    color: var(--cc-color-fg);
    font-family: var(--cc-font-sans);
    font-size: var(--cc-font-size-md);
    line-height: var(--cc-line-height-md);
  }

  ::selection {
    background-color: var(--cc-color-selection);
  }
}
`,
  },
};
