/**
 * The models a reply ran through (src/app/message-calls): the info line under every assistant reply (desk, phone, the
 * Chat tab, projectless chats) and its details dialog. A service catalog, loaded at start-up, because the line shows
 * in the Chat tab and in the Code tab alike.
 */
export const messageCalls = {
  line: {
    /** The model that wrote the reply (data). */
    generated: '{model}',
    /** An outside engine's turn: the model it reported, and the engine. */
    onEngine: '{model} on {engine}',
    /** The reply ran on another model than the one picked for the message: said first, in the warning tone. */
    mismatch: 'ran on {model}, not your choice {asked}: {reason}',
    noReason: 'no reason recorded',
    routedBy: 'routed by {model}',
    reviewedBy: 'reviewed by {models}',
    calls: { one: '{count} call', other: '{count} calls' },
    cost: '{amount}',
    unpriced: { one: '{count} without a price', other: '{count} without a price' },
    noPrice: 'no price',
    running: 'running',
    approximate: 'matched by time',
    none: 'No AI calls recorded',
    loading: 'Finding the models…',
    error: 'The models could not be loaded',
  },
  /** An outside engine's name (a product's: kept as it is). */
  engine: {
    claudeCode: 'Claude Code',
    opencode: 'OpenCode',
  },
  details: {
    title: 'Models this reply ran through',
    description:
      'Every AI call made for this reply, from the cost ledger: who routed it, who reviewed it, who wrote it.',
    running: 'This reply is still running: the list updates as its calls are made.',
    approximate:
      'Some calls were matched by the reply’s time, not by its id (they were recorded before replies were tagged): they may belong to a neighbouring reply.',
    asked: 'You picked {model} for this message.',
    askedAuto: 'You picked Auto for this message: the router chose the model.',
    mismatch: 'It ran on {model} instead: {reason}',
    errorTitle: 'The calls could not be loaded',
    empty: {
      title: 'No AI calls recorded',
      description: 'Nothing on the ledger names this reply, and nothing was recorded in its time.',
    },
    copy: 'Copy the calls as text',
    tableLabel: '{group}: AI calls',
    group: {
      subagent: 'Subagent {id}',
    },
    column: {
      role: 'Role',
      model: 'Model',
      account: 'Account',
      outcome: 'Outcome',
      tokens: 'Tokens',
      cost: 'Cost',
      latency: 'Latency',
      time: 'Time',
    },
    role: {
      router: 'Router',
      coder: 'Coding model',
      reviewer: 'Auto reviewer',
      decision: 'Decision model',
      supervisor: 'Supervisor',
      summary: 'Summary (compaction)',
      memory: 'Memory',
      knowledge: 'Knowledge (embed and rerank)',
      check: 'Check',
      engine: 'Claude Code engine',
      other: 'Other',
    },
    outcome: {
      ok: 'Answered',
      fellBack: 'Fell back',
      failed: 'Failed',
      refused: 'Refused',
      parked: 'Parked',
    },
    /** A hop the call left: the model and why. */
    hop: 'tried {model}: {why}',
    /** The hop that answered. */
    used: 'used {model}',
    reason: 'Why: {reason}',
    tokens: '{input} in, {output} out',
    cache: '{read} cache read, {write} cache write',
    noPrice: 'no price ({gap})',
    noPriceBare: 'no price',
    latency: '{ms} ms',
    none: '—',
    approximateMark: 'matched by time',
    engine: 'reported by {engine}',
    noAccount: 'no account',
    noModel: 'no model tried',
  },
} as const;
