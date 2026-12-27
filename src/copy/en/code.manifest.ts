/**
 * The code feature's strings its manifest shows before its tab's catalog (./code.ts) loads: palette commands,
 * settings section titles, notification kinds. Part of the start-up catalog (./core.ts); the rest of the `code`
 * namespace loads with the tab (the manifest's `copy`). Same namespace, so the keys read `code.…` either way.
 */
export const codeManifestCopy = {
  commands: {
    goToFile: 'Go to file',
    goToFileKeywords: 'open file quick open find file code',
    runTests: 'Run the tests',
    runTestsKeywords: 'test suite check code',
    newTerminal: 'New terminal',
    newTerminalKeywords: 'shell console command line code',
  },
  /** Settings section titles the Code tab adds to the settings dialog (A5.3: MCP servers). */
  settingsSections: {
    mcpServers: 'MCP servers',
    credentials: 'Credentials',
    uploadLimits: 'Uploads and imports',
  },
  /**
   * The chat's Harness menu, Convert harness and Claude account menu (src/app/code/harness): the Code tab's chats and
   * the Chat tab's assistant chats share them, so their words load at start-up.
   */
  agent: {
    /**
     * A finished reply's tool calls, under one row (src/app/message-parts/ReplyFlow.tsx): every tab's rows draw with
     * the same components, so their words load at start-up.
     */
    toolGroup: {
      show: { one: '{count} tool call: {names}', other: '{count} tool calls: {names}' },
      hide: { one: 'Hide the tool call', other: 'Hide the {count} tool calls' },
      earlier: { one: '{count} earlier tool call: {names}', other: '{count} earlier tool calls: {names}' },
      hideEarlier: { one: 'Hide the earlier tool call', other: 'Hide the {count} earlier tool calls' },
      name: '{name} ×{count}',
      more: { one: 'Show {count} more tool call', other: 'Show {count} more tool calls' },
      wholeFailed: 'The whole call could not be loaded',
    },
    /** The chat's Harness menu (2026-11-28): which agent answers this session's turns. */
    harness: {
      label: 'Harness: {name}',
      cuckCode: 'Cuck Code',
      claudeCode: 'Claude Code',
      claudeCodeRefused: 'Claude Code (unavailable)',
      cuckCodeItem: 'Cuck Code — any model, Auto routing (API)',
      claudeCodeItem: 'Claude Code — your Claude subscription',
      claudeCodeItemAs: 'Claude Code — as {account}',
      elsewhere: 'Harness: on another computer (Session tab)',
      /** A harness picked while a reply runs: it takes over when that reply ends. */
      next: '{name}, after this reply',
      afterTurn: 'Applies after this reply',
      /** A harness the server lists (its name and its line, as data). */
      itemOf: '{name} — {description}',
      itemAs: '{name} — as {account}',
      /** One that cannot answer here: Convert harness says why. */
      itemUnavailable: '{name} (unavailable)',
      refusedName: '{name} (unavailable)',
      convert: 'Convert harness…',
      /** The names a harness has before the server's list has loaded. */
      names: { opencode: 'OpenCode', codex: 'Codex' },
    },
    /**
     * Convert harness (2026-11-29: one button that opens a modal to pick the harness, instead of a button per
     * harness): the chat moves to another harness, and the dialog says what comes along.
     */
    convert: {
      title: 'Convert harness',
      description:
        'Pick which agent answers this chat from now on. The chat, its approvals and its costs stay here; only who answers changes.',
      region: 'Harnesses',
      error: 'The harnesses could not be read',
      empty: 'No harness is offered here',
      current: 'Now: {name}',
      target: 'Convert to',
      option: '{name}',
      optionDescription: '{description}',
      refused: 'Unavailable: {reason}',
      elsewhere: 'This chat runs on another computer or machine: move it back here from the Session tab first.',
      noneAvailable: 'No other harness can answer this chat here now.',
      carries: 'What comes along into {name}',
      carry: {
        conversation: 'A summary of the conversation so far (the newest messages word for word)',
        memory: 'The project’s memory, its documents and the notes recalled for each message',
        files: 'Files you attach to a message',
        tools: 'This app’s own tools (memory, the project, your machines), lent to each run',
        resume: 'Its own conversation, picked up again when the chat comes back to it on the same account',
      },
      staysHere: 'The transcript, its approvals and its costs stay in this chat',
      carryConversation: 'Carry the conversation into {name}',
      carryConversationDescription:
        'Off: it starts fresh, with the project’s memory and documents but not what was said here.',
      afterReply: 'The agent is answering: the new harness takes over when this reply ends.',
      cancel: 'Cancel',
      confirm: 'Convert to {name}',
      confirmNone: 'Convert',
      done: 'This chat now runs on {name}.',
      doneAfter: 'This chat runs on {name} after this reply.',
      failed: 'The chat was not converted: {reason}',
    },
    /**
     * The chat's Claude account (2026-11-29), beside the Harness menu while the chat runs on Claude Code: the
     * project's account (the default) or one of the person's other Claude accounts, for this chat only.
     */
    claudeAccount: {
      label: 'Account: {name}',
      /** The chat follows the project's account. */
      followsProject: '{name} (project’s)',
      projectItem: 'Project’s account ({name})',
      projectNone: 'Project’s account (none)',
      /** A chat with no project: its Claude Code runs as the person's default Claude account unless it picks another. */
      followsDefault: '{name} (your default)',
      defaultItem: 'Your default account ({name})',
      defaultNone: 'Your default account (none)',
      /** One account and its state, as the menu lists it. */
      item: '{name} · {state}',
      apiKey: '{name} (API key, billed)',
      active: 'Active',
      outUntil: 'Out until {time}',
      out: 'Out',
      revoked: 'Revoked',
      saveFailed: 'The chat’s Claude account was not changed: {reason}',
      /** The out-of-usage end of a Claude Code reply: move the chat to another account. */
      switchTo: 'Switch this chat to {name}',
      switched: 'This chat now runs as {name}.',
    },
    /**
     * The chat's API accounts per platform (2026-12-09), beside the Harness menu: on this app's agent, a platform
     * with two or more keys (its first entry: the project's pool decides); on OpenCode, each platform's accounts, one
     * ticked per platform (none ticked: all of them), and the model list follows.
     */
    accountPicks: {
      label: 'API keys: {name}',
      openCodeLabel: 'Accounts: {name}',
      /** Nothing picked on this app's agent. */
      poolDefault: 'project’s pool',
      /** Nothing ticked on OpenCode. */
      allAccounts: 'all of yours',
      /** More than one pick. */
      many: '{count} picked',
      /** A platform's first entry on this app's agent. */
      platformDefault: 'Project’s pool decides',
      item: '{name} · {state}',
      active: 'Active',
      out: 'Out',
      outUntil: 'Out until {time}',
      revoked: 'Revoked',
      saveFailed: 'The chat’s account was not changed: {reason}',
      platforms: {
        anthropic: 'Anthropic',
        'openai-compatible': 'OpenAI or compatible',
        fireworks: 'Fireworks',
        ollama: 'Ollama (local)',
        local: 'Local server',
        cloudflare: 'Cloudflare',
        aimlapi: 'AIMLAPI',
      },
    },
    options: {
      claudeCodeSwitchFailed: 'The session wasn’t switched: {reason}',
    },
  },
} as const;
