/**
 * First-run onboarding (accounts plan, phase 1; src/app/shell/onboarding/OnboardingGate.tsx): the screen a fresh
 * install shows until its admin account exists, and the moment after. Start-up copy (it shows before any tab loads).
 * Tone: docs/design-bible/02-voice-and-copy.md (plain, calm, says what to do next).
 */
export const onboarding = {
  title: 'Welcome to {appName}',
  description:
    'Create the admin account for this {appName}. The admin looks after everything here: projects, machines, people and settings.',
  detail: 'This happens once. The first account made here becomes the admin.',
  form: {
    label: 'Create the admin account',
    displayName: 'Your name',
    displayNameDescription: 'Shown on your profile and next to what you do.',
    email: 'Email',
    emailDescription: 'You sign in with this.',
    password: 'Password',
    passwordDescription: 'At least 8 characters. A short phrase is easy to remember and hard to guess.',
    confirm: 'Type the password again',
    submit: 'Create admin account',
  },
  errors: {
    displayNameMissing: 'Enter your name.',
    emailInvalid: 'Enter an email address, like name@example.com.',
    passwordLength: 'Use 8 to 200 characters.',
    mismatch: 'The two passwords don’t match.',
    /** Someone finished first (a 409): this machine already has its admin. */
    taken: 'This {appName} already has an admin account, so there’s nothing to set up here.',
  },
  taken: {
    action: 'Continue',
  },
  done: {
    title: 'You’re all set',
    description:
      'You’re the admin of this {appName}, signed in as {email}. Keep your password somewhere safe: it’s how you get back in.',
    action: 'Open {appName}',
  },
} as const;
