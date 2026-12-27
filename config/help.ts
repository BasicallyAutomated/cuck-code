/**
 * Help and feedback settings that are not branding (capability group `help`;
 * docs/recipes/write-help-articles-and-changelog.md). Dependency-free: the app, tools and tests import it.
 */

/**
 * Where help comes from.
 *  - `articles`: `local` (default) reads the markdown files in help/ (bundled into one lazy chunk, loaded when help
 *    first opens). `remote` asks the backend (`GET /v1/help/articles`, a CMS behind the contract) and falls back to
 *    the local files when it cannot answer.
 *  - `changelog`: `local` (default) reads CHANGELOG.md (written by `pnpm release:version`); `remote` asks
 *    `GET /v1/changelog`, with the same fallback.
 */
export const HELP_SOURCE = {
  articles: 'local' as 'local' | 'remote',
  changelog: 'local' as 'local' | 'remote',
};

/**
 * How "Contact support" reaches you:
 *  - `{ kind: 'form' }` (default): the feedback form, set to "Something else" (works without anything else to set up);
 *  - `{ kind: 'email', address }`: a mailto: link (the address must be on the external-URL allowlist's terms);
 *  - `{ kind: 'url', href }`: an `https:` support page or chat, opened outside the app;
 *  - `{ kind: 'none' }`: no Contact support anywhere.
 */
export type SupportContact =
  | { readonly kind: 'form' }
  | { readonly kind: 'email'; readonly address: string }
  | { readonly kind: 'url'; readonly href: string }
  | { readonly kind: 'none' };

export const SUPPORT_CONTACT: SupportContact = { kind: 'form' };

/** What's new (capability `help.whatsNew`). */
export const WHATS_NEW = {
  /** Open the release notes once, on the first start after an update that has notes. */
  autoOpen: true as boolean,
  /** How many releases the dialog lists (newest first). */
  maxReleases: 10,
};

/** Feedback (capability `help.feedback`). */
export const FEEDBACK = {
  /** How many recent errors "Include diagnostics" adds (newest first). */
  maxErrors: 5,
  /** Screenshots per message (capability `help.feedbackScreenshot`). */
  maxScreenshots: 3,
  /** Largest screenshot, in bytes (the server enforces its own). */
  maxScreenshotBytes: 10_000_000,
};
