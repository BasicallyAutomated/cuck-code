/**
 * Accounts (phase 2f, capability `code.localMode`; src/app/accounts): Settings › People (this app's admins),
 * Organization (the organization this device acts in, for its owners and admins and this app's admins) and Sign-in
 * methods (everyone: their password and their AutoHUB links, phase 4a). Loads with the first of those sections
 * (./parts.ts); their titles and search words are start-up copy (`shell.accounts`, `settings.search.terms.accounts`).
 * Refusals say the catalog's sentence for their code (`errors.code.*`), or the more precise one here. Tone:
 * docs/design-bible/02-voice-and-copy.md.
 */
export const accounts = {
  /** A name, an email or an organization's name, as data. */
  data: '{value}',
  /** The fixed roles of an organization. */
  roles: { owner: 'Owner', admin: 'Admin', member: 'Member', guest: 'Guest' },
  /** Shared checks of the forms (the engine's own bounds: 8 to 200 characters for a password). */
  errors: {
    nameMissing: 'Enter a name.',
    emailInvalid: 'Enter an email address, like name@example.com.',
    passwordLength: 'Use 8 to 200 characters.',
    mismatch: 'The two passwords don’t match.',
    currentMissing: 'Enter your current password.',
  },
  people: {
    intro: 'Everyone who can sign in to {appName}. Admins add people, set their passwords and make organizations.',
    regionLabel: 'People of {appName}',
    listLabel: 'People',
    errorTitle: 'The people couldn’t be loaded',
    empty: {
      title: 'It’s just you so far',
      description: 'Add the people you work with. Each one gets a personal organization of their own.',
    },
    add: 'Add person',
    badges: { owner: 'Owner', admin: 'Admin', disabled: 'Disabled', you: 'You' },
    /** How each person signs in (this app's admins see it): quiet facts under their name. */
    methods: {
      password: 'Password',
      passwordLabel: 'Signs in with a password',
      autohub: { one: 'AutoHUB', other: '{count} AutoHUBs' },
      autohubLabel: { one: 'Signs in through AutoHUB', other: 'Signs in through {count} AutoHUBs' },
    },
    /** Accounts phase 5: an AutoHUB a person comes from (its name, data), a chip beside what they are. */
    hub: '{name} · AutoHUB',
    /**
     * Accounts phase 5: the machines assigned to a person, quietly under their name (the names are data, `names` a
     * list of them). An admin uses every machine, so nothing is asked for them.
     */
    machines: {
      loading: 'Machines…',
      loadingLabel: 'Loading their machines',
      failed: 'Machines couldn’t be loaded',
      none: 'No machines',
      noneLabel: 'No machine is assigned to them',
      admin: 'Every machine',
      adminLabel: 'An admin uses every machine',
      list: '{names}',
      listLabel: { one: 'Their machine: {names}', other: 'Their {count} machines: {names}' },
    },
    actions: {
      label: 'Account actions for {name}',
      resetPassword: 'Set a new password…',
      makeAdmin: 'Make admin…',
      removeAdmin: 'Remove admin',
      disable: 'Disable…',
      enable: 'Enable',
    },
    addDialog: {
      title: 'Add a person',
      description:
        'They sign in with this email and password. Share the password somewhere safe: they can change it in Settings.',
      name: 'Name',
      email: 'Email',
      emailDescription: 'They sign in with this.',
      password: 'First password',
      passwordDescription: 'At least 8 characters.',
      confirm: 'Type the password again',
      admin: 'Admin',
      adminDescription: 'Admins add and disable people, set passwords and make organizations.',
      submit: 'Add person',
      /** The engine refused the email (409): someone signs in with it already. */
      taken: 'Someone here already signs in with that email.',
    },
    resetDialog: {
      title: 'New password for {name}',
      description: '{name} signs in with it from now on, and is signed out on every other device.',
      password: 'New password',
      confirm: 'Type it again',
      submit: 'Set password',
    },
    confirmDisable: {
      title: 'Disable {name}?',
      description: 'They can’t sign in or do anything until they’re enabled again. Their work and memberships stay.',
      confirm: 'Disable',
    },
    confirmAdmin: {
      title: 'Make {name} an admin?',
      description: 'Admins look after everything here: people, passwords, organizations and this machine.',
      confirm: 'Make admin',
    },
    done: {
      added: '{name} was added',
      passwordSet: 'New password set for {name}',
      madeAdmin: '{name} is now an admin',
      removedAdmin: '{name} is no longer an admin',
      disabled: '{name} was disabled',
      enabled: '{name} was enabled',
    },
    failed: {
      add: 'The person wasn’t added',
      change: '{name} wasn’t changed',
      password: 'The password wasn’t set',
    },
  },
  organization: {
    intro: 'The people who work in {name}, and what each of them may do.',
    yourRole: 'Your role: {role}',
    regionLabel: 'Members of {name}',
    tableLabel: 'Members of {name} and their roles',
    errorTitle: 'The members couldn’t be loaded',
    /** The line under your own name in the members table. */
    you: 'You · {email}',
    status: 'Status',
    disabled: 'Disabled',
    /** A member's role choice and menu, named by the member (data), in the phone's list of members. */
    roleFor: 'Role for {name}',
    actionsFor: 'Actions for {name}',
    /**
     * Accounts phase 5: a business's organisation, made by an AutoHUB's directory ({hub}: what the hub calls itself,
     * data). Its members come from that hub; the ones it gave are marked and kept as AutoHUB says.
     */
    hub: {
      title: 'From {hub}',
      description:
        'Its members come from AutoHUB: {hub} adds the people of this business, with their role. Members marked From AutoHUB can’t be removed or given another role here, since AutoHUB would undo it the next time it sends its directory: change them in AutoHUB. You can add other people here by hand.',
      column: 'Source',
      badge: 'From AutoHUB',
    },
    empty: {
      title: 'It’s just you here',
      description: 'Add people of {appName} to work together in {name}.',
    },
    add: 'Add members',
    remove: 'Remove from {organization}…',
    addDialog: {
      title: 'Add people to {name}',
      description: 'They get the role you choose. People who are disabled or already members aren’t listed.',
      peopleLabel: 'People of {appName}',
      submit: 'Add',
    },
    confirmRemove: {
      title: 'Remove {name} from {organization}?',
      description: 'They lose access to {organization}’s work. Their account and personal organization stay.',
      confirm: 'Remove',
    },
    confirmOwner: {
      title: 'Make {name} an owner of {organization}?',
      description: 'Owners can do everything in {organization}, including giving and taking the owner role.',
      confirm: 'Make owner',
    },
    done: {
      added: { one: '{name} was added to {organization}', other: '{count} people were added to {organization}' },
      role: '{name} is now {role}',
      removed: '{name} was removed from {organization}',
    },
    failed: {
      add: 'Nobody was added',
      role: 'The role of {name} wasn’t changed',
      remove: '{name} wasn’t removed',
    },
    personal: {
      title: 'You’re in your personal organization',
      description:
        'Only you work here. Make an organization to work with others, then switch to it from your profile menu.',
    },
    create: {
      action: 'New organization',
      title: 'New organization',
      description: 'You’ll be its owner. Switch to it to add its members.',
      name: 'Name',
      submit: 'Create organization',
      failed: 'The organization wasn’t created',
    },
    created: {
      title: '{name} is ready',
      description: 'Switch to it to add its members. The app reloads in it.',
      confirm: 'Switch to {name}',
      cancel: 'Not now',
    },
  },
  password: {
    intro: 'The password you sign in to {appName} with. Changing it signs you out on your other devices.',
    formLabel: 'Change your password',
    current: 'Current password',
    password: 'New password',
    passwordDescription: 'At least 8 characters. A short phrase is easy to remember and hard to guess.',
    confirm: 'Type the new password again',
    submit: 'Change password',
    /** The engine refused the current password (403). */
    wrongCurrent: 'That isn’t your current password.',
    changed: 'Your password was changed',
    failed: 'Your password wasn’t changed',
    /** A person with no password yet (made at the welcome inside AutoHUB) sets their first one. */
    setIntro:
      'You don’t have a password yet: AutoHUB signs you in. Set one to also sign in with the desktop app and on your network.',
    setFormLabel: 'Set a password',
    setSubmit: 'Set password',
    set: 'Your password was set',
    setFailed: 'Your password wasn’t set',
  },
  signIn: {
    intro: 'The ways you sign in to {appName}: your password, and each AutoHUB your account is linked on.',
    regionLabel: 'Your sign-in methods',
    errorTitle: 'Your sign-in methods couldn’t be loaded',
    password: { title: 'Password', on: 'Set', off: 'Not set' },
    autohub: {
      title: 'AutoHUB',
      intro: 'Opening {appName} inside a linked AutoHUB signs you in as you.',
      listLabel: 'Linked AutoHUBs',
      linked: 'Linked',
      created: 'Account made here',
      unlink: 'Unlink',
      /** The last way in (no password, no other link): the engine refuses to unlink it. */
      lastWayIn: 'This is your only way in. Set a password before you unlink it.',
      none: 'No AutoHUB is linked. Open {appName} inside AutoHUB to link your account there.',
      confirm: {
        title: 'Unlink {hubName}?',
        description:
          'Opening {appName} inside {hubName} won’t sign you in any more. To link it again, open {appName} there and sign in with your email and password.',
        confirm: 'Unlink',
      },
      done: '{hubName} was unlinked',
      failed: '{hubName} wasn’t unlinked',
    },
  },
} as const;
