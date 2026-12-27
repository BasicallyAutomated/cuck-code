/**
 * The transactional emails: which copy each uses (src/copy/en/email.ts), in which blocks, and the variables the
 * backend fills. The renderer (./render.ts) turns each into HTML + text; the manifest (`dist/email/manifest.json`)
 * publishes the variables so a backend knows what to pass.
 *
 * Variable kinds:
 *  - `text`: plain text, HTML-escaped by the backend's template engine (Mustache `{{name}}` escapes by default);
 *  - `url`: an absolute `https:` URL the backend builds (never user input), used as a link target;
 *  - `list`: a Mustache section (`{{#items}}…{{/items}}`) over objects with the `fields` given.
 *
 * Add an email: a block of copy in src/copy/en/email.ts, an entry here, then `pnpm build:email --check`. Remove one:
 * delete its entry and its copy block. New block kinds: ./blocks.ts.
 */

export type EmailVariableKind = 'text' | 'url' | 'list';

export interface EmailVariable {
  readonly name: string;
  readonly kind: EmailVariableKind;
  readonly description: string;
  /** What the preview (and the tests) fill in. A list's example is its items. */
  readonly example: string | readonly Readonly<Record<string, string>>[];
  /** A list's item fields (all `text` or `url`). */
  readonly fields?: readonly EmailVariable[];
}

import type { EmailBlock } from './blocks.ts';

export interface EmailTemplate {
  /** File name and manifest id (kebab-case). */
  readonly id: string;
  /** The copy block in src/copy/en/email.ts. */
  readonly copy: string;
  readonly variables: readonly EmailVariable[];
  /** The card's content, top to bottom (./blocks.ts). */
  readonly blocks: readonly EmailBlock[];
  /** The small print under the card (default: EMAIL_FOOTER). */
  readonly footer?: readonly EmailBlock[];
}

/** The small print every email ends with, unless a template sets its own. */
export const EMAIL_FOOTER: readonly EmailBlock[] = [
  { kind: 'footer', lines: ['common.footer', 'common.sentBy'], homepage: true },
];

const IGNORE: EmailBlock = { kind: 'paragraph', copy: 'common.ignore', tone: 'muted' };
const HEADING: EmailBlock = { kind: 'heading', copy: 'heading' };
const button = (copy: string, variable: string): EmailBlock => ({
  kind: 'button',
  copy,
  variable,
  fallback: 'common.linkFallback',
});

const EXPIRES_IN_MINUTES: EmailVariable = {
  name: 'expiresInMinutes',
  kind: 'text',
  description: 'Minutes until the code expires (a number).',
  example: '15',
};
const CODE: EmailVariable = {
  name: 'code',
  kind: 'text',
  description: 'The one-time code the user types into the app (also in the subject).',
  example: '482913',
};

export const EMAIL_TEMPLATES: readonly EmailTemplate[] = [
  {
    id: 'verify-email',
    copy: 'verifyEmail',
    variables: [
      { name: 'name', kind: 'text', description: 'The recipient’s display name.', example: 'Sam' },
      CODE,
      EXPIRES_IN_MINUTES,
    ],
    blocks: [
      HEADING,
      { kind: 'paragraph', copy: 'intro' },
      { kind: 'code', variable: 'code', label: 'common.codeLabel' },
      { kind: 'paragraph', copy: 'expiry', tone: 'muted' },
      IGNORE,
    ],
  },
  {
    id: 'reset-password',
    copy: 'resetPassword',
    variables: [
      { name: 'email', kind: 'text', description: 'The account’s email address.', example: 'sam@example.com' },
      CODE,
      EXPIRES_IN_MINUTES,
    ],
    blocks: [
      HEADING,
      { kind: 'paragraph', copy: 'intro' },
      { kind: 'code', variable: 'code', label: 'common.codeLabel' },
      { kind: 'paragraph', copy: 'expiry', tone: 'muted' },
      IGNORE,
    ],
  },
  {
    id: 'invite',
    copy: 'invite',
    variables: [
      { name: 'inviterName', kind: 'text', description: 'Who sent the invitation.', example: 'Alex Rivera' },
      { name: 'workspaceName', kind: 'text', description: 'What they are invited to.', example: 'Design team' },
      {
        name: 'acceptUrl',
        kind: 'url',
        description: 'Signed, single-use link that accepts the invitation.',
        example: 'https://app.example.com/invite/abc123',
      },
      {
        name: 'expiresOn',
        kind: 'text',
        description: 'When the invitation expires, formatted for the recipient’s locale.',
        example: 'October 23, 2026',
      },
    ],
    blocks: [
      HEADING,
      { kind: 'paragraph', copy: 'intro' },
      button('action', 'acceptUrl'),
      { kind: 'paragraph', copy: 'expiry', tone: 'muted' },
      IGNORE,
    ],
  },
  {
    id: 'digest',
    copy: 'digest',
    variables: [
      { name: 'unreadCount', kind: 'text', description: 'Number of unread messages (formatted).', example: '12' },
      { name: 'since', kind: 'text', description: 'Start of the period, formatted.', example: 'Monday' },
      {
        name: 'items',
        kind: 'list',
        description: 'The latest unread messages, newest first (keep it short: 5 or fewer).',
        example: [
          { from: 'Alex Rivera', conversation: 'Launch plan', preview: 'Can you check the dates before Friday?' },
          { from: 'Priya Shah', conversation: 'Design team', preview: 'New mockups are up.' },
        ],
        fields: [
          { name: 'from', kind: 'text', description: 'Sender’s display name.', example: 'Alex Rivera' },
          { name: 'conversation', kind: 'text', description: 'Conversation title.', example: 'Launch plan' },
          {
            name: 'preview',
            kind: 'text',
            description: 'First line of the message, plain text, truncated by the backend.',
            example: 'Can you check the dates before Friday?',
          },
        ],
      },
      { name: 'openUrl', kind: 'url', description: 'Link that opens the app.', example: 'https://app.example.com/' },
      {
        name: 'settingsUrl',
        kind: 'url',
        description: 'Link to the email preferences (one-click unsubscribe target too).',
        example: 'https://app.example.com/settings/notifications',
      },
    ],
    blocks: [
      HEADING,
      { kind: 'paragraph', copy: 'intro' },
      { kind: 'items', variable: 'items', title: { copy: 'item' }, detail: 'preview' },
      button('action', 'openUrl'),
      { kind: 'divider' },
      { kind: 'link', copy: 'settings', variable: 'settingsUrl' },
    ],
  },
  {
    id: 'receipt',
    copy: 'receipt',
    variables: [
      { name: 'planName', kind: 'text', description: 'What was bought.', example: 'Team plan (monthly)' },
      { name: 'receiptNumber', kind: 'text', description: 'The receipt’s number.', example: 'R-2026-0042' },
      { name: 'paidOn', kind: 'text', description: 'Payment date, formatted.', example: 'October 16, 2026' },
      {
        name: 'paymentMethod',
        kind: 'text',
        description: 'Masked payment method.',
        example: 'Visa ending 4242',
      },
      {
        name: 'lineItems',
        kind: 'list',
        description: 'What the total is made of.',
        example: [
          { description: 'Team plan × 5 seats', amount: '$40.00' },
          { description: 'Tax', amount: '$4.00' },
        ],
        fields: [
          { name: 'description', kind: 'text', description: 'Line description.', example: 'Team plan × 5 seats' },
          { name: 'amount', kind: 'text', description: 'Amount with currency, formatted.', example: '$40.00' },
        ],
      },
      { name: 'total', kind: 'text', description: 'Total paid with currency, formatted.', example: '$44.00' },
      {
        name: 'billingUrl',
        kind: 'url',
        description: 'Link to the billing page.',
        example: 'https://app.example.com/settings/billing',
      },
    ],
    blocks: [
      HEADING,
      { kind: 'paragraph', copy: 'intro' },
      {
        kind: 'facts',
        rows: [
          { copy: 'number', variable: 'receiptNumber' },
          { copy: 'date', variable: 'paidOn' },
          { copy: 'method', variable: 'paymentMethod' },
        ],
      },
      { kind: 'items', variable: 'lineItems', title: { field: 'description' }, amount: 'amount' },
      { kind: 'facts', rows: [{ copy: 'total', variable: 'total', strong: true }] },
      button('action', 'billingUrl'),
    ],
  },
  {
    // Account deletion (capability `privacy.accountDeletion`): sent when it is scheduled; the link cancels it.
    id: 'deletion-scheduled',
    copy: 'deletionScheduled',
    variables: [
      { name: 'name', kind: 'text', description: 'The recipient’s display name.', example: 'Sam' },
      {
        name: 'deletionDate',
        kind: 'text',
        description: 'When the account is deleted for good (the end of the grace period), formatted.',
        example: 'November 16, 2026',
      },
      {
        name: 'restoreUrl',
        kind: 'url',
        description:
          'The app’s /account-deletion page with the single-use restore token (`?token=…&on=…`): cancels the deletion while signed out.',
        example: 'https://app.example.com/account-deletion?token=abc123',
      },
    ],
    blocks: [
      HEADING,
      { kind: 'paragraph', copy: 'intro' },
      { kind: 'paragraph', copy: 'retained', tone: 'muted' },
      button('action', 'restoreUrl'),
      { kind: 'paragraph', copy: 'ignore', tone: 'muted' },
    ],
  },
  {
    // "Download my data" (capability `privacy.dataExport`): sent when an export is ready.
    id: 'export-ready',
    copy: 'exportReady',
    variables: [
      { name: 'size', kind: 'text', description: 'The archive’s size, formatted.', example: '48 MB' },
      {
        name: 'downloadUrl',
        kind: 'url',
        description: 'A signed, short-lived link to the archive that also checks the account (never a public URL).',
        example: 'https://app.example.com/exports/abc123',
      },
      {
        name: 'expiresOn',
        kind: 'text',
        description: 'When the link stops working, formatted.',
        example: 'October 24, 2026',
      },
    ],
    blocks: [
      HEADING,
      { kind: 'paragraph', copy: 'intro' },
      button('action', 'downloadUrl'),
      { kind: 'paragraph', copy: 'expiry', tone: 'muted' },
    ],
  },
];
