/**
 * The words every chat surface shares (src/app/chat-surface: the Chat tab's rows and the Code tab's alike), in the
 * start-up catalog (./core.ts): the Chat tab is the default tab and must never read a key that loads only with the
 * Code tab (one-chat step 2, plan §3.3: the shared keys merge into `chatSurface.*`).
 */
export const chatSurface = {
  /**
   * What a transcript shows (src/app/chat-surface/TranscriptFilter.tsx; one choice on this device for every chat), and
   * the jump back to the person's last message (the transcript's corner, over its foot).
   */
  view: {
    filter: 'Choose what this chat shows',
    title: 'Show in chats',
    group: 'Show',
    kind: {
      mine: 'Your messages',
      replies: 'Replies',
      thinking: 'Thinking',
      tools: 'Tool calls',
      work: 'Edits, commands and sub-agents',
    },
    note: 'Anything waiting on you always shows. This applies to every chat on this device.',
    showAll: 'Show everything',
    jumpToMine: 'Jump to your last message',
  },
  message: {
    actions: 'Message actions',
    fork: 'Fork from here',
    resend: 'Resend unchanged',
    resendRunning: {
      title: 'Stop and send this again?',
      description:
        'The agent is still working. It stops, the chat goes back to before this message, and it is sent again.',
      confirm: 'Stop and resend',
    },
    resendFrom: {
      title: 'Go back to before this message?',
      description:
        'This message and everything after it leave the chat, then your words are sent in its place. Those turns changed files: choose whether the files go back too.',
      confirm: 'Send',
    },
    /** The person's row (its visually hidden heading). */
    you: 'You',
    /** A reply's row. */
    agent: 'Agent',
    /** A turn the app started itself (the supervisor's status check): its words, not the person's. */
    systemNote: 'Note from the supervisor (not your message)',
    /** The app's own note in a reply (its loop breaker stepped in): never the model's words. */
    loopNote: 'Cuck Code: {note}',
    /** A test the reply updated to follow the person's request (./tests-followed.ts). */
    testsFollowed: 'Tests updated to follow your request: {file} — {was} → {now}',
    /** A restart (an update) cut the reply off: nothing is sent for the person; they carry on themselves. */
    interruptedByRestart: 'Stopped: the app restarted (an update) while this reply ran. Send a message to carry on.',
    /** A failed turn with no row of its own to say so (TurnErrorNote). */
    turnFailed: 'The agent stopped with an error: {reason}',
    retry: 'Retry',
  },
  rewind: {
    action: 'Rewind to before this turn',
    title: 'Rewind to before this turn?',
    description: 'Choose what goes back to how it was before this turn.',
    whileRunning: 'The reply that is running now stops first.',
    choices: 'What to rewind',
    conversation: 'Conversation only',
    conversationHelp: 'This turn and every later one leave the chat. Your files stay as they are.',
    both: 'Conversation and files',
    bothHelp: 'The chat goes back, and the files return to how they were before this turn.',
    files: 'Files only',
    filesHelp: 'The files return to how they were before this turn. The chat stays as it is.',
    noCheckpoint: 'Not available: this turn saved no copy of the files to go back to.',
    confirm: 'Rewind',
  },
} as const;
