/**
 * Copy owned by billing (src/app/billing, capability `billing`): the plans dialog, the "Plan and usage" and
 * "Billing" settings sections, the limit notices and the plan gates. Plan names and highlights are server data.
 */
export const billing = {
  meters: {
    messages: 'Messages',
    tokens: 'Tokens',
    storage: 'Storage',
    seats: 'Seats',
  },
  entitlements: {
    attachments: 'Files in chat',
    advancedModels: 'Advanced models',
    sharedWorkspaces: 'Shared workspaces',
    prioritySupport: 'Priority support',
  },
  plans: {
    title: 'Plans',
    description: 'Choose the plan that fits. You can change it at any time.',
    label: 'Plans',
    loading: 'plans',
    errorTitle: 'Couldn’t load the plans',
    empty: {
      title: 'No plans to choose from',
      description: 'Plans aren’t available right now. Try again later.',
    },
    reason: {
      meter: 'You’ve reached a limit of your plan: {meter}. A larger plan lifts it.',
      entitlement: '{feature} comes with a larger plan.',
    },
    action: {
      current: 'Current plan',
      upgrade: 'Upgrade to {plan}',
      downgrade: 'Switch to {plan}',
    },
    confirmDowngrade: {
      title: 'Switch to {plan}?',
      description: 'Your limits change to those of {plan}. Anything over them stays, but you can’t add more.',
      confirm: 'Switch plan',
    },
    done: {
      changed: 'You’re on {plan} now',
      scheduled: 'Your plan changes to {plan} on {date}',
      checkout: 'Finish the payment in your browser',
      checkoutDescription: 'Your plan changes as soon as the payment goes through.',
      returned: 'Payment received. Your plan is updated.',
      cancelled: 'Checkout cancelled. Your plan hasn’t changed.',
    },
    failed: 'Couldn’t change the plan',
  },
  settings: {
    plan: {
      title: 'Plan and usage',
      description: 'Your plan and how much of it you’ve used this period.',
      loading: 'your plan',
      errorTitle: 'Couldn’t load your plan',
      change: 'Change plan',
      renews: 'Renews on {date}',
      changes: 'Changes to {plan} on {date}',
      usage: 'Usage',
      resets: 'Resets on {date}',
    },
    billing: {
      title: 'Billing',
      description: 'The payment method and invoices. Payments are handled by our payment provider.',
      manage: 'Update',
      add: 'Add a payment method',
      invoices: 'Invoices',
      invoicesLoading: 'invoices',
      invoicesError: 'Couldn’t load the invoices',
      more: 'Show older invoices',
      portalFailed: 'Couldn’t open the billing portal',
    },
  },
  limit: {
    warning: {
      title: '{meter}: almost at your plan’s limit',
      description: '{usage} used this period. When it runs out, you can’t add more until it resets or you upgrade.',
    },
    reached: {
      title: '{meter}: your plan’s limit is reached',
      description: '{usage} used. Upgrade your plan to continue now.',
      resets: '{usage} used. Upgrade your plan to continue now, or wait until {date}.',
    },
    upgrade: 'Upgrade',
    usage: '{meter} used',
  },
  gate: {
    locked: '{feature} · Upgrade',
  },
  // @gen:billing-copy (new keys go above this line)
} as const;
