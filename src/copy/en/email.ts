/**
 * Transactional email copy: what `pnpm build:email` (scripts/build-email.ts) turns into the branded HTML and text
 * templates the backend sends. Not part of the app's catalog (`en` in
 * ./index.ts): the app never shows it, so it never ships in a bundle.
 *
 * Placeholders: `{appName}`, `{publisher}` and `{homepage}` are filled from the brand at build time; every other
 * `{name}` becomes a backend variable (`{{name}}` in the output), which each template declares
 * (scripts/lib/email/templates.ts). Tone: docs/design-bible/02-voice-and-copy.md — short, plain, one job per email.
 */
export const email = {
  common: {
    ignore: 'If you didn’t ask for this, you can ignore this email. Nothing changes until you act.',
    linkFallback: 'If the button doesn’t work, copy this link into your browser:',
    footer: 'You’re getting this email because of your {appName} account.',
    sentBy: 'Sent by {publisher}',
    codeLabel: 'Your code',
  },
  verifyEmail: {
    subject: '{code} is your {appName} code',
    preheader: 'Enter this code to confirm your email address.',
    heading: 'Confirm your email',
    intro: 'Hi {name}, enter this code in {appName} to confirm your email address.',
    expiry: 'The code expires in {expiresInMinutes} minutes.',
  },
  resetPassword: {
    subject: 'Reset your {appName} password',
    preheader: 'Enter this code to choose a new password.',
    heading: 'Reset your password',
    intro: 'Someone asked to reset the password for {email}. Enter this code in {appName} to choose a new one.',
    expiry: 'The code expires in {expiresInMinutes} minutes.',
  },
  invite: {
    subject: '{inviterName} invited you to {workspaceName}',
    preheader: 'Join {workspaceName} on {appName}.',
    heading: 'You’re invited',
    intro: '{inviterName} invited you to join {workspaceName} on {appName}.',
    action: 'Accept the invitation',
    expiry: 'The invitation expires on {expiresOn}.',
  },
  digest: {
    subject: 'What you missed in {appName}',
    preheader: '{unreadCount} unread messages since {since}.',
    heading: 'Here’s what you missed',
    intro: 'You have {unreadCount} unread messages since {since}.',
    item: '{from} in {conversation}',
    action: 'Open {appName}',
    settings: 'Choose which emails you get',
  },
  receipt: {
    subject: 'Your {appName} receipt {receiptNumber}',
    preheader: 'Thanks for your payment of {total}.',
    heading: 'Thanks for your payment',
    intro: 'This is your receipt for {planName}. Keep it for your records.',
    number: 'Receipt number',
    date: 'Paid on',
    method: 'Payment method',
    total: 'Total',
    action: 'View billing',
  },
  deletionScheduled: {
    subject: 'Your {appName} account will be deleted on {deletionDate}',
    preheader: 'Changed your mind? You can cancel until then.',
    heading: 'Your account is scheduled for deletion',
    intro:
      'Hi {name}, we received a request to delete your {appName} account. It will be deleted for good on {deletionDate}, with your conversations, files and settings.',
    retained: 'Some records are kept longer where the law requires it, such as invoices.',
    action: 'Cancel the deletion',
    ignore: 'If you didn’t ask for this, cancel the deletion and change your password.',
  },
  exportReady: {
    subject: 'Your {appName} data is ready to download',
    preheader: 'The download link works until {expiresOn}.',
    heading: 'Your data is ready',
    intro: 'The copy of your {appName} data you asked for is ready ({size}).',
    action: 'Download your data',
    expiry: 'For your security the link works until {expiresOn}, and only for your account.',
  },
} as const;
