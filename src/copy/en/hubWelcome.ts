/**
 * The welcome inside AutoHUB (accounts phase 4a, 2026-12-04; src/app/shell/onboarding/HubWelcomeScreen.tsx): the
 * first thing an AutoHUB person with no account here yet sees of {appName}, and their one choice: a new account made
 * from their AutoHUB profile, or the account they already have (its email and password, once). Loads with the screen
 * (./parts.ts): only on a page that shows it. Tone: docs/design-bible/02-voice-and-copy.md (plain, warm, says what
 * happens next).
 */
export const hubWelcome = {
  /** The hosted page waits for this one answer before it opens the app. */
  checking: 'Opening {appName}',
  checkingLabel: 'Checking your account…',
  regionLabel: 'Your {appName} account',
  errorTitle: 'We couldn’t check your account',
  title: 'Welcome to {appName}, {name}',
  titleUnnamed: 'Welcome to {appName}',
  description: 'You’ve opened {appName} from {hubName} on AutoHUB. Choose how you’d like to use it.',
  /** Between the two choices. */
  or: 'or',
  create: {
    title: 'Create my {appName} account',
    description:
      'A new account made from your AutoHUB profile. AutoHUB signs you in, so there’s no password to remember. You can add one later in Settings.',
    detailsLabel: 'Your new account',
    name: 'Name',
    email: 'Email',
    /** The hub has no email for them. */
    noEmail: 'None',
    action: 'Create my account',
    /** Why a new account can’t be made (the engine refuses it): only linking works then. */
    taken: '{email} already has a {appName} account. If it’s yours, link it below.',
    /**
     * Accounts phase 5: the account the address has was made from another AutoHUB and has no password ({hub}: that
     * hub's name), so linking here needs one set there first. Never merged by email.
     */
    takenFrom:
      'This address already has a {appName} account, made from {hub}. Open {appName} from {hub}, set a password in Settings › Sign-in methods, then come back and link it here.',
    noEmailReason:
      'AutoHUB didn’t share an email address for you, so a new account can’t be made here. If you already have an account, link it below.',
    failed: 'Your account wasn’t created',
  },
  link: {
    title: 'I already have an account',
    description: 'Sign in once with your {appName} email and password. From then on, AutoHUB signs you in.',
    formLabel: 'Link your {appName} account',
    email: 'Email',
    password: 'Password',
    action: 'Link and continue',
    /** 403: the engine says only that the pair is wrong. */
    wrong: 'That email or password isn’t right.',
    /** 429: five wrong tries from this page lock linking for a minute. */
    lockedOut: 'Too many tries. Wait a minute, then try again.',
    /** 409: that account is already linked to another AutoHUB person here. */
    alreadyLinked: 'That account is already linked to someone else on this AutoHUB.',
    failed: 'Your account wasn’t linked',
    errors: {
      emailInvalid: 'Enter an email address, like name@example.com.',
      passwordMissing: 'Enter your password.',
    },
  },
} as const;
