/**
 * Desktop local mode copy (CAPABILITIES.code.localMode; src/app/code/local): the folder a project's coding agent may
 * work on, its local settings, the permission prompts and the test drive. Tone: docs/design-bible/02-voice-and-copy.md
 * (plain; say what happens on the user's machine, never alarm).
 */
export const localMode = {
  /** Settings › Workers (L.18): other computers working for this app over the network, through its worker gateway. */
  workers: {
    title: 'Workers',
    intro:
      'Let other computers on your network run work for this app. Each one pairs once with a one-time code from Machines, then dials in with its own key.',
    switchLabel: 'Accept workers',
    on: 'On. Workers connect to {url}.',
    onNoNetwork: 'On, but this computer has no network to accept workers on right now.',
    bindFailed: 'On, but the port is in use, so no worker can connect.',
    starting: 'On. Starting…',
    off: 'Off. Every worker is refused, the ones already paired too.',
    fingerprintLabel: 'Certificate fingerprint',
    fingerprintHint:
      'A worker checks this when it pairs and refuses any other certificate afterwards, so nobody on the network can stand in for this app.',
    pairLabel: 'On the other computer',
    /** The command a worker pairs with; {code} is the one-time code from Machines. */
    pairCommand: '{command} worker pair <code> --hub {url} --pin {fingerprint}',
    noPasswordWarning:
      'This app is open on your network with no password, so anyone on it can pair a worker or change your machines. We strongly recommend a password (Open on my network).',
    saveFailed: 'Couldn’t change Accept workers.',
    loadFailed: 'Couldn’t load the worker settings.',
    copy: 'Copy',
  },
  /**
   * Settings › Workers › Instances on this network (L.23): other copies of the app on this network, paired once; one
   * uses another's machine at THAT machine's ceiling (sandbox by default, 2026-11-17).
   */
  swarm: {
    title: 'Instances on this network',
    intro:
      'Other copies of this app on your network can work together: one can run its sessions on another’s computer. Each pairs once with a code, and each computer decides how far the others may go on it.',
    self: 'This computer: {name}',
    onNetwork: 'Looking on {name} ({network}).',
    noNetwork: 'This computer has no network to look on right now.',
    alone: 'No other instance on this network yet.',
    makeCode: 'Make a code for another instance',
    codeHint: 'Type the code on the other computer, next to this one’s name. It works once, for 10 minutes.',
    codeLabel: 'Pairing code',
    copy: 'Copy',
    seen: 'On this network. Make a code on it and type it here to use it.',
    notAccepting: 'On this network, but it accepts nobody right now (Accept workers is off there).',
    joinLabel: 'Code from {name}',
    codePlaceholder: 'XXXX-XXXX-XXXX',
    join: 'Use it',
    using: 'Using {name}',
    stopUsing: 'Stop using',
    linkOnline: 'Connected: sessions here can run on it, as far as it allows.',
    linkOffline: 'Not connected right now; this app keeps trying.',
    linkNotAccepting: 'It accepts nobody right now (Accept workers is off there); this app keeps trying.',
    linkRefused: 'It no longer lets this app in. Stop using it, then pair again with a new code.',
    peerLabel: '{name} may use this computer',
    ceiling: {
      none: 'Not at all',
      sandbox: 'Sandboxed commands',
      direct: 'Direct control',
      full: 'Full control',
    },
    ceilingHint: {
      none: 'Its sessions can do nothing here.',
      sandbox: 'Its commands run in a sandbox here, never as you.',
      direct: 'Its sessions run commands here as you, in this computer’s project folders.',
      full: 'Its sessions run commands here as you, with no limits.',
    },
    remove: 'Remove',
    noPasswordWarning:
      'This app is open on your network with no password, so anyone on it can pair an instance or change how far others may go here. We strongly recommend a password (Open on my network).',
    codeFailed: 'Couldn’t make a pairing code.',
    joinFailed: 'Couldn’t pair with {name}.',
    leaveFailed: 'Couldn’t stop using {name}.',
    ceilingFailed: 'Couldn’t change how far {name} may go here.',
    removeFailed: 'Couldn’t remove {name}.',
    loadFailed: 'Couldn’t look for other instances.',
    /** Working together (L.23): the connected instances' rooms and work queues. */
    together: {
      title: 'Working together',
      intro:
        'Connected instances share their rooms and their work. Each keeps its own; this app reads theirs over the paired connection and copies nothing into its own records.',
      connected: 'Connected now: {names}.',
      none: 'No instance is connected right now.',
      workTitle: 'Work on this network',
      workLabel: 'Work for any session on the network',
      workPlaceholder: 'What needs doing',
      post: 'Post',
      workEmpty: 'No open work on this app or any connected instance.',
      where: 'On {where}, posted by {by}.',
      heldBy: 'On {where}, taken by {name}.',
      take: 'Take it',
      done: 'Done',
      giveBack: 'Give it back',
      roomTitle: 'From the other rooms',
      roomHint: 'The latest posts in the connected instances’ rooms. They inform only: none of them approves anything.',
      roomEmpty: 'Nothing posted in the other rooms yet.',
      postFrom: '{from} on {instance}:',
      postFailed: 'Couldn’t post the work.',
      takeFailed: 'Couldn’t take “{title}”.',
      doneFailed: 'Couldn’t mark “{title}” done.',
      releaseFailed: 'Couldn’t give “{title}” back.',
      loadFailed: 'Couldn’t read the work on this network.',
    },
    /** Changes from paired instances (L.23): this computer's own rule, off by default, and what they asked. */
    changes: {
      switchLabel: 'Allow changes from paired instances',
      on: 'On. The instances paired with this computer may change its machines’ limits and Accept workers from theirs. Each change is kept below.',
      off: 'Off. The instances paired with this computer can read how it is set, but change nothing here.',
      recentTitle: 'Changes asked from other instances',
      recentHint:
        'Every change another instance asked of this computer, the newest first, and what this computer did about it.',
      none: 'No instance has asked to change this computer.',
      ceiling: 'the limit of {machine} to {value}',
      acceptWorkers: 'Accept workers {value}',
      applied: '{from} changed {what}.',
      refused: '{from} asked to change {what}; refused: {reason}',
      failed: 'Couldn’t change whether paired instances may change this computer.',
    },
  },
  /**
   * Settings › Where this window works (docs/recipes/connect-the-desktop-app-to-a-server.md): this computer's own
   * engine, or another computer's {appName} reached over the network with its certificate pinned.
   */
  server: {
    title: 'Where this window works',
    intro:
      'This window can work on this computer, or on another computer running {appName}, such as a home server. On a server, everything here comes from that computer, and it keeps working there when you close the app.',
    onThisComputer: 'This window works on this computer.',
    onServer: 'This window works on {url}.',
    state: {
      connecting: 'Connecting…',
      ready: 'Connected.',
      unreachable: 'The server can’t be reached right now. The window keeps trying.',
      signedOut:
        'The server signed this window out: the sign-in expired, the server’s password changed, or its page was turned off. Sign in again to keep working there.',
      pinMismatch:
        'The server presented a different certificate from the one you checked, so nothing is sent to it. If you changed the server’s certificate yourself, connect again and check the new fingerprint. If not, something else may be answering in its place: use this computer until you know why.',
    },
    fingerprintLabel: 'Server certificate (SHA-256)',
    fingerprintHint: 'The certificate this window accepts from the server. Any other is refused.',
    copied: 'Fingerprint copied',
    connect: 'Connect to a server…',
    connectOther: 'Connect to another server…',
    signInAgain: 'Sign in again…',
    useThisComputer: 'Use this computer',
    // What stands instead of the app when the server it works on refuses it (src/app/server-access).
    access: {
      signedOut: {
        title: 'Signed out of {server}',
        titleUnnamed: 'Signed out of the server',
        description:
          'The server ended this window’s sign-in: it expired, the server’s password changed, or its page was turned off. Sign in again to keep working there. Your work on the server is still there.',
        page: 'This page’s sign-in ended: it expired, the password changed, or the page was turned off. Sign in again to keep working. Your work is still there.',
        action: 'Sign in again',
      },
      hub: {
        title: 'Your AutoHUB sign-in ended',
        description:
          'AutoHUB stopped letting this page reach your app: its sign-in expired. Sign in again to keep working. Your work is still there.',
        refused:
          'AutoHUB did not renew the sign-in. Sign in to AutoHUB again in this tab, then try once more. Your work is still there.',
        action: 'Sign in again',
      },
      reconnecting: {
        title: 'Reconnecting to Cuck Code…',
        description:
          'The app’s engine is not answering for a moment. This page tries again by itself; your work is still there.',
      },
      certificateChanged: {
        title: '{server} presented a different certificate',
        titleUnnamed: 'The server presented a different certificate',
        description:
          'It is not the certificate you checked, so nothing was sent to it. If you changed the server’s certificate yourself, check the new fingerprint and connect again. If not, something else may be answering in its place.',
        action: 'Check the new certificate',
      },
    },
    loadFailed: 'Couldn’t read where this window works.',
    notHere: 'Connecting to a server is available in the {appName} desktop app.',
    switchFailed: 'Couldn’t go back to this computer.',
    disconnectConfirm: {
      title: 'Use this computer?',
      description:
        'This window goes back to the work on this computer and signs out of {url}. Nothing on the server is deleted, and you can connect again later.',
      confirm: 'Use this computer',
      cancel: 'Stay on the server',
    },
    dialog: {
      title: 'Connect to a server',
      addressDescription:
        'Enter the address the server shows under Settings › Open on my network, for example 10.0.0.20:47800.',
      address: 'Server address',
      check: 'Check the server',
      checking: 'Checking…',
      trustTitle: 'Check the server’s certificate',
      trust:
        'The server made its own certificate, so nobody else can vouch for it. Compare the fingerprint below with the one the server shows under Settings › Open on my network. Connect only if they are the same.',
      fingerprint: 'Fingerprint (SHA-256)',
      password: 'Server password',
      passwordDescription:
        'The password set under Open on my network on the server. It is sent only to that server and never stored.',
      submit: 'They match: connect',
      back: 'Back',
      reloading: 'Connected. Opening the server’s work…',
      error: {
        'invalid-address':
          'That isn’t a server address. Use the address and port the server shows, like 10.0.0.20:47800.',
        'plain-http':
          'Use the server’s https address. Over plain http your password would cross the network unencrypted.',
        'invalid-fingerprint': 'That fingerprint isn’t valid. Start again.',
        unreachable:
          'The server can’t be reached. Check the address, and that the server is on and shared on your network.',
        'not-tls': 'Something answered at that address, but not a {appName} server over https.',
        'wrong-password': 'That password isn’t right.',
        locked: 'Too many wrong passwords. Wait a minute, then try again.',
        'pin-mismatch':
          'The server presented a different certificate from the one shown here, so the password wasn’t sent. Start again and check the new fingerprint.',
        'not-a-server': 'That address answered, but it isn’t a {appName} server.',
        'engine-missing': 'This copy of the app is missing a part it needs to connect. Reinstall it.',
        'not-enabled': 'This build of the app can’t connect to a server.',
        failed: 'Couldn’t connect. Try again.',
      },
    },
  },
  /** Settings › Open on my network (A1.20): the desktop app's page, served to a phone on the same Wi-Fi. */
  network: {
    title: 'Open on my network',
    intro: 'Show this app’s page to a phone or another computer on your Wi-Fi, so you can use it from there.',
    notHere: 'Opening on your network is available in the {appName} desktop app.',
    warning: 'Anyone on your Wi-Fi can open this. Only turn it on at home or on a network you trust.',
    switchLabel: 'Open on my network',
    off: 'Off. Nothing is shared.',
    on: 'On. Open {url} on your phone.',
    passwordSet: 'A password is needed to open it.',
    /** Where the stored password came from (server/core/lan/controller.ts `passwordSource`). */
    passwordSource: {
      app: 'Set here.',
      startup: 'From the server’s start-up settings.',
      account: 'It’s your admin account’s password: changing it here changes the account’s.',
    },
    /** A served instance (`serve`): its start-up password only seeds the page's; a password set here wins at every start. */
    servedReset:
      'A password set here is kept when the server restarts. Forgot it? Restart the server with SERVE_PASSWORD set and SERVE_PASSWORD_RESET=1: that start-up password replaces it.',
    noPassword: 'No password: anyone on your network can open it.',
    /** Shown while it is on with no password (2026-11-17: allowed, never blocked, strongly discouraged). */
    noPasswordWarning:
      'We strongly recommend a password. Without one, anyone on this network can open the app and do everything it can, including running commands on this computer.',
    /** The person forced plain HTTP (docs/architecture/lan-page.md › TLS): the password crosses in clear. */
    plainHttp:
      'You chose plain HTTP, so the page is not encrypted: your password and everything you send cross the network in clear, and anyone on this network could read them. Go back to HTTPS unless a device can’t open it.',
    /** Windows asks once whether the app's engine may take connections (docs/architecture/lan-page.md › Windows). */
    windowsFirewall:
      'Windows may ask whether to allow {appName} on your networks. Allow it, including on public networks if Windows calls your home network public, or phones can’t connect.',
    /** HTTPS with the app's pinned certificate (L.17, docs/architecture/lan-page.md › TLS). */
    tls: {
      scan: 'Scan this with your phone to open the page.',
      qrLabel: 'QR code that opens {url}',
      check:
        'Your phone will warn that it can’t check this page’s certificate, because this app made it itself. Before you continue, open the certificate’s details on the phone and check that its SHA-256 fingerprint is the one below. If it differs, stop: something else is answering in this app’s place.',
      fingerprintLabel: 'Certificate fingerprint (SHA-256)',
      fingerprintHint: 'The same certificate your workers pin.',
      own: 'The page uses your own certificate (LAN_TLS_CERT), so devices that trust its issuer open it with no warning.',
      copied: 'Fingerprint copied',
      usePlainHttp: 'Use plain HTTP instead…',
      backToHttps: 'Go back to HTTPS',
      plainConfirm: {
        title: 'Use plain HTTP?',
        description:
          'The page will not be encrypted. Your password and everything you send will cross the network in clear, where anyone on this network could read them. Only do this if a device can’t open the HTTPS page.',
        confirm: 'Use plain HTTP',
        cancel: 'Keep HTTPS',
      },
    },
    interface: {
      label: 'Network',
      description: 'The page is shared on the one network you pick.',
      /** One interface: its name and address. */
      option: '{name} ({address})',
      virtual: 'A virtual network (Docker, WSL or a VM). Phones usually can’t reach it.',
      notPrivate: 'Not a home or office network address, so the page can’t be shared on it.',
      network: 'Network {network}',
      none: 'This computer has no network to share the page on right now.',
    },
    changePassword: 'Change password…',
    removePassword: 'Remove the password',
    setPassword: 'Set a password…',
    loadFailed: 'Couldn’t read the network setting',
    saveFailed: 'Your change wasn’t saved',
    problem: {
      'no-network': 'This computer is not on a network right now.',
      'engine-unavailable': 'The app’s engine is not running yet. Try again in a moment.',
      'bind-failed': 'The page could not start. Another program may be using its port.',
      'choose-interface': 'Pick the network to share the page on.',
      'network-changed':
        'It turned off because this computer moved to another network. Turn it on again to share it here.',
      'no-certificate':
        'The page could not start: its certificate could not be read. Check the certificate files, or remove them to use the app’s own.',
    },
    dialog: {
      title: 'Choose a password',
      description:
        'One password for everyone who opens the page, and no accounts. We recommend you set one: without it, anyone who joins your Wi-Fi can use this app, including its access to your files.',
      password: 'Password',
      passwordDescription: 'At least 8 characters. It is stored scrambled, and only on this computer.',
      confirm: 'Repeat the password',
      submit: 'Turn on',
      submitChange: 'Save',
      skip: 'Skip, no password (not recommended)',
      tooShort: 'Use at least 8 characters.',
      mismatch: 'The two passwords differ.',
    },
    skipConfirm: {
      title: 'Open it with no password?',
      description:
        'Anyone on your Wi-Fi will be able to open this app and use what it can reach, with no sign-in. We recommend a password.',
      confirm: 'Open with no password',
      cancel: 'Go back',
    },
    removeConfirm: {
      title: 'Remove the password?',
      description: 'Anyone on your Wi-Fi will be able to open this app with no sign-in.',
      confirm: 'Remove the password',
      cancel: 'Keep it',
    },
    /**
     * On the served page itself (2026-11-19): its one change to its own door is the password
     * (server/core/lan/page-password.ts). The refusals are the gateway's codes.
     */
    page: {
      title: 'Password',
      intro:
        'Change the password this page asks for. Every other browser signed in to it is signed out; this one stays in. Turning the page off or removing its password is done in the {appName} desktop app.',
      current: 'Current password',
      currentMissing: 'Enter the current password.',
      password: 'New password',
      passwordDescription: 'At least 8 characters. It is stored scrambled, only on the computer that shares this page.',
      submit: 'Change password',
      changed: 'Changed. Other signed-in browsers were signed out.',
      refused: {
        'wrong-password': 'That is not the current password.',
        locked: 'Too many wrong passwords. Wait a minute, then try again.',
        'password-length': 'Use 8 to 200 characters.',
        mismatch: 'The two passwords differ.',
        'signed-out': 'You were signed out. Reload the page and sign in again.',
        'no-password': 'This page has no password to change. Set one in the {appName} desktop app.',
        'wrong-origin': 'The change was refused because it did not come from this page. Reload the page and try again.',
        'json-required': 'The change was refused because it was not sent by this page. Reload the page and try again.',
        'too-large': 'That was too long to send.',
        invalid: 'The change could not be read. Reload the page and try again.',
        failed: 'Couldn’t change the password. Check your connection and try again.',
      },
    },
  },
  settings: {
    title: 'Local folders',
    intro:
      'Let the coding agent work on a folder on this computer. It can read and change files there and run commands, and it asks you first.',
    /** The web app and mobile: nothing to grant. */
    notHere: 'Local folders are available in the {appName} desktop app.',
    project: 'Project',
    /** A project's own name, as the server sends it. */
    projectName: '{name}',
    folder: 'Folder',
    noFolder: 'No folder chosen yet.',
    folderMissing: 'This folder can’t be found. Choose it again.',
    choose: 'Choose folder…',
    change: 'Change folder…',
    /** The native picker's title. */
    pickerTitle: 'Choose a folder for {project}',
    revoke: 'Stop sharing',
    revokeConfirm: {
      title: 'Stop sharing this folder?',
      description: 'The agent can no longer read or change {folder}. Your files stay as they are.',
      confirm: 'Stop sharing',
      cancel: 'Keep sharing',
    },
    mode: {
      label: 'Before the agent acts',
      description: 'Plan only lets it read. It never runs anything without asking, whichever you pick.',
      ask: 'Ask me',
      acceptEdits: 'Allow edits',
      plan: 'Plan only',
    },
    testCommand: {
      label: 'Test command',
      description: 'What the agent runs to test its changes, in the folder. Leave empty to have it ask.',
    },
    gitHooks: {
      label: 'Run git hooks on commits',
      description: 'Hooks are scripts from the repository. Leave this off unless you trust them.',
    },
    saveTestCommand: 'Save',
    errors: {
      tooBroad: 'That folder is too broad to share. Choose a project folder instead.',
      failed: 'That didn’t work. Try again.',
      notEnabled: 'Local folders are turned off in this version.',
    },
    empty: {
      title: 'No projects yet',
      description: 'Create a coding project, then choose its folder here.',
    },
    loading: 'Loading projects',
  },
  drive: {
    title: 'Try it',
    show: 'Try the agent on this folder',
    hide: 'Hide',
    prompt: 'Ask the agent',
    defaultPrompt: 'Fix the failing test',
    run: 'Run',
    stop: 'Stop',
    working: 'The agent is working…',
    done: 'Done',
    stopped: 'Stopped',
    failed: 'The agent couldn’t finish. Try again.',
    /** A permission prompt from the local host. */
    permission: {
      edit: 'Change {target}?',
      execute: 'Run {target}?',
      vcs: 'Change the repository: {target}?',
      where: 'In {cwd}',
      allowOnce: 'Allow once',
      allowSession: 'Allow this kind for the rest of the session',
      deny: 'Deny',
      allowed: 'Allowed',
      denied: 'Denied',
    },
    edit: {
      applied: 'Changed {path}',
      rejected: 'Left {path} as it was',
      pending: 'Proposed a change to {path}',
    },
    tests: {
      running: 'Running the tests…',
      passed: 'Tests passed ({passed} of {total})',
      failed: 'Tests failed ({failed} of {total})',
      other: 'Tests didn’t finish',
    },
    reply: 'Reply',
  },
} as const;
