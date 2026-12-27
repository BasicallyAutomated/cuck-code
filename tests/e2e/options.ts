/**
 * Per-project e2e options: set in playwright.config.ts `use`, consumed by ./fixtures.ts. DOM-free on
 * purpose — the Node-side config (tsconfig.node) imports this type.
 */
export interface E2eOptions {
  /**
   * CSS features the page's JS must treat as unsupported: `CSS.supports()` answers false whenever the
   * queried property or condition mentions one, which forces the JS fallbacks (TextArea auto-grow).
   * Stylesheet `@supports` blocks are unaffected — engines evaluate those natively, so CSS-only fallbacks
   * (e.g. the legacy `::-webkit-scrollbar` styling) are covered by the engines that need them instead.
   */
  readonly unsupportedCss: readonly string[];
  /** Root font-size applied before any app script runs (e.g. '200%' for the resize-text project). */
  readonly rootFontSize: string | null;
}
