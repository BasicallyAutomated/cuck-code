/** Copy owned by slice S4 (the chat page). `{appName}` is injected automatically from the brand. */
export const chat = {
  thread: {
    /** The open conversation's page heading (its title is user/server data). */
    title: '{title}',
    /** Accessible name of the message feed. */
    feedLabel: 'Messages in {title}',
    loading: 'Loading conversation…',
    notFound: 'Conversation not found',
    error: 'Couldn’t load this conversation',
    /** Accessible name of the thread region (announced with aria-busy while it loads). */
    region: 'Conversation',
    back: 'Back to conversations',
    /** The conversation's More menu in its header (rename, pin, delete). */
    actions: 'Conversation actions',
  },
  /** The new-conversation screen: /chat, and an open conversation that has no messages yet. */
  welcome: {
    title: 'What are we working on today?',
    body: 'Start anywhere: a question, a rough idea, or the code you’re stuck on.',
  },
  /** An old chat the import has not moved into the one chat yet (sessions/ChatNotMoved.tsx). */
  notMoved: {
    /** Its heading while its title is not known. */
    heading: 'Chat',
    title: 'This chat hasn’t moved yet',
    description: 'Chats from before the update open here once they’ve been moved over. Nothing in it is lost.',
    /** A build without the Code tab: the Chat tab has messages only. */
    messagesOnly: 'This app has messages only. The chat is kept as it was.',
  },
  /** /chat with messages only (a build without the Code tab). */
  messagesHome: {
    title: 'Your messages',
    description: 'Pick a conversation, or start a new message.',
  },
  newChat: {
    title: 'New chat',
    failedTitle: 'Couldn’t start the conversation',
    failed: 'Couldn’t start the conversation. {reason}',
    /** The harness picked before the first message could not be set; the message was not sent (it stays in the new chat). */
    harnessFailed: 'The chat wasn’t put on the harness you picked, so your message wasn’t sent: {reason}',
  },
  timeline: {
    loadEarlier: 'Load earlier messages',
    loadingOlder: 'Loading earlier messages…',
    beginning: 'Beginning of conversation',
    jumpToLatest: 'Jump to latest',
    loadedOlder: {
      one: 'Loaded {count} earlier message',
      other: 'Loaded {count} earlier messages',
    },
  },
  /**
   * The retired client queue's region (one chat step 17, D2: a message sent mid-reply is a steer); kept as the name
   * the one chat's steer test checks never shows.
   */
  queued: {
    region: 'Messages waiting to send',
  },
  message: {
    you: 'You',
    /** Shown beside the rolling swell while a reply streams (read in its place; the end is announced). */
    streaming: 'Writing…',
    stopped: 'Stopped',
    failed: 'Not completed',
    retry: 'Retry',
    /** Retry pressed while another reply in the same conversation is still streaming (announced). */
    retryBusy: 'A response is still being written. Retry when it is done.',
    copy: 'Copy message',
    copied: 'Message copied',
    copyFailed: 'Couldn’t copy the message',
    regenerate: 'Regenerate response',
    /** Under a message the author changed. */
    edited: 'Edited',
  },
  composer: {
    label: 'Message',
    placeholder: 'Say what’s on your mind…',
    /** The placeholder on the compact layout, where the long one would wrap the one-line composer. */
    placeholderShort: 'Message…',
    regenerate: 'Regenerate last response',
    hintSend: 'to send',
    /** Between the two hints (drawn only; screen readers hear the two sentences). */
    hintSeparator: '·',
    hintNewline: 'for a new line',
    /** The Attach button: shows (or hides) the drop area with "Choose files". */
    attach: 'Attach files',
    dropzone: {
      label: 'Attach files',
      description: 'Images, PDFs and text files, up to {max} each.',
    },
    /** Accessible name of the list of files waiting to be sent. */
    files: 'Files to send',
    /** A file is still uploading: Send waits for it (announced when Send is pressed). */
    uploading: 'Wait for the files to finish uploading.',
    /** The model picker (`CAPABILITIES.chat.modelPicker`). */
    model: 'Model',
    modelTags: {
      fast: 'Fast',
      reasoning: 'Reasoning',
      vision: 'Images',
      beta: 'Preview',
    },
    /** Why a listed model can't be chosen. */
    modelUnavailable: 'Not included in your plan',
    /** The Add menu at the composer's start (A2.40): files, and a photo on touch devices. */
    add: 'Add',
    addFiles: 'Files from this device',
    addPhoto: 'Take a photo',
    /** A picked file over the size limit (announced; the others are added). */
    tooLarge: '{name} is larger than {max} and wasn’t added.',
    /** Above the field while a sent message is being edited. */
    editing: {
      title: 'Editing your message',
      description: 'Sending replaces the reply and everything after it.',
      cancel: 'Cancel editing',
      send: 'Send edited message',
    },
    /** The focus-the-composer shortcut's name in the keyboard-shortcuts help. */
    focusShortcut: 'Go to the message field',
  },
  announce: {
    complete: 'Response complete',
    stopped: 'Response stopped',
    failed: 'The response failed. {reason}',
  },
  /** The canvas: a document beside the conversation (capability `chat.canvas`). */
  canvas: {
    /** The Sheet's title (medium, compact) and the side pane's name before the document loads. */
    label: 'Canvas',
    /** The side pane's name once the document is known (expanded). */
    region: 'Canvas: {title}',
    /** Names the separator between the conversation and the canvas. */
    resize: 'Resize the conversation and the canvas',
    /** Names the document's region inside the canvas (its loading, error and loaded states). */
    documentRegion: 'Document',
    loading: 'Opening the document',
    errorTitle: 'Couldn’t open this document',
    untitled: 'Untitled document',
    titleLabel: 'Document title',
    titlePlaceholder: 'Untitled document',
    bodyLabel: 'Document text',
    bodyPlaceholder: 'Write in markdown…',
    close: 'Close the canvas',
    /** Names the row of document actions. */
    actions: 'Document actions',
    actionsGroup: 'Share',
    copy: 'Copy as markdown',
    download: 'Download as .md',
    openInDocuments: 'Open in Documents',
    /** An earlier version, shown read-only. */
    version: {
      title: 'Version {index} of {count}, as the assistant wrote it',
      description: 'Restore it to keep working from this version, or go back to the latest.',
      restore: 'Restore this version',
      latest: 'Back to the latest',
      failed: 'Couldn’t load this version',
    },
    conflict: {
      title: 'This document changed somewhere else',
      description: 'Reload to see the latest version, or overwrite it with yours.',
      reload: 'Reload',
      overwrite: 'Overwrite',
      failed: 'Couldn’t reach the latest version. {reason}',
    },
    announce: {
      opened: '“{title}” is open in the canvas',
      newVersion: 'The assistant changed “{title}”: version {index} of {count}',
      restored: 'Version {index} restored',
      copied: 'Document copied',
      copyFailed: 'Couldn’t copy the document',
      downloaded: 'Download started',
      downloadFailed: 'Couldn’t download the document',
    },
  },
  /** Apps a reply made, open beside the conversation (capability `apps.inChat`). */
  apps: {
    /** The Sheet's title (medium, compact) and the side panel's name. */
    panel: 'App',
    /** The panel's title once the app is known (its title is data). */
    title: '{title}',
    region: '{title} app',
    loading: 'Loading app',
    error: 'Couldn’t open the app',
    untitled: 'Untitled app',
    close: 'Close app',
    openInApps: 'Open in Apps',
    announce: {
      opened: '{title} is open beside the conversation',
    },
  },
  sidebar: {
    /** The sidebar slot's name (column landmark / drawer title). */
    label: 'Conversations',
    listLabel: 'Conversations',
    newChat: 'New chat',
    /** A chat on sessions nobody named yet. */
    untitled: 'New chat',
    /** Messenger mode's two views of the list (A2.40). */
    views: {
      label: 'Show',
      assistant: 'Assistant',
      messages: 'Messages',
      messagesUnread: 'Messages {count}',
    },
    opened: 'Opened {title}',
    loadMore: 'Load more conversations',
    loadingMore: 'Loading more conversations…',
    end: 'No more conversations',
    error: 'Couldn’t load your conversations',
    empty: {
      title: 'No conversations yet',
      description: 'Start a new chat to see it here.',
    },
    /** Recency groups (shown above their first conversation; each row also carries its date for screen readers). */
    sections: {
      pinned: 'Pinned',
      today: 'Today',
      week: 'This week',
      earlier: 'Earlier',
    },
    /** Read with a pinned conversation (its group label is drawn for sighted users only). */
    pinned: 'Pinned',
    search: {
      label: 'Search conversations',
      /** The list's name while it shows search results. */
      results: 'Matching conversations',
      empty: {
        title: 'No conversations match',
        description: 'Try other words, or clear the search.',
      },
    },
    actions: {
      /** The list's context menu (right click, long press, Shift+F10). */
      label: 'Conversation actions',
      rename: 'Rename',
      pin: 'Pin',
      unpin: 'Unpin',
      delete: 'Delete',
      archive: 'Archive',
      /** A chat on sessions: Delete moves it to the Trash (30 days). */
      trash: 'Delete',
    },
    rename: {
      title: 'Rename conversation',
      label: 'Title',
      save: 'Save',
      cancel: 'Cancel',
    },
    delete: {
      title: 'Delete this conversation?',
      description: '“{title}” and all its messages are deleted. This can’t be undone.',
      confirm: 'Delete',
    },
    /** A chat on sessions: it goes to the Trash for 30 days (the projects page's Trash restores it). */
    trash: {
      title: 'Move this chat to the Trash?',
      description:
        '“{title}” stays in the Trash for 30 days: restore it with Undo, or from the Trash on the Code tab’s projects page.',
      confirm: 'Move to Trash',
      undo: 'Undo',
    },
    announce: {
      renamed: 'Conversation renamed',
      pinned: 'Conversation pinned',
      unpinned: 'Conversation unpinned',
      deleted: 'Conversation deleted',
      failed: 'Couldn’t change the conversation. {reason}',
      archived: 'Chat archived',
      trashed: 'Moved “{title}” to the Trash',
      restored: 'Chat restored',
    },
  },
  /**
   * Messenger mode (capability `messaging`): direct, group and channel conversations. Names, titles and message text
   * are data, passed in as parameters.
   */
  messenger: {
    /** A person's name as a message's author or a heading (data). */
    name: '{name}',
    /** An author the client does not know (someone who left a channel). */
    someone: 'Someone',
    /** A channel's title as shown everywhere. */
    channel: '#{title}',
    deleted: 'This message was deleted',
    edited: 'Edited',
    /** A direct, group or channel conversation with no messages yet. */
    empty: {
      title: 'The start of {title}',
      description: 'Say hello: what you send appears here for everyone in the conversation.',
    },
    voice: {
      from: 'Voice message from {name}',
      yours: 'Your voice message',
      loading: 'Loading the voice message…',
      failed: 'Couldn’t load this voice message',
      record: 'Record a voice message',
      /** The name a recording is uploaded under. */
      fileName: 'Voice message',
      unavailable: 'Voice messages need a microphone this device does not offer.',
    },
    actions: {
      label: 'Message actions',
      reply: 'Reply',
      thread: 'Reply in thread',
      edit: 'Edit',
      delete: 'Delete',
    },
    remove: {
      title: 'Delete this message?',
      description: 'It is removed for everyone in the conversation. This can’t be undone.',
      confirm: 'Delete',
    },
    announce: {
      deleted: 'Message deleted',
      failed: 'That didn’t work. {reason}',
      sendFailed: 'Your message wasn’t sent. {reason}',
      edited: 'Message changed',
    },
    composer: {
      /** The message field's placeholder in a direct or group conversation. */
      placeholder: 'Message {title}',
      /** … in a channel. */
      channelPlaceholder: 'Message #{title}',
      editing: {
        title: 'Editing your message',
        description: 'Saving changes it for everyone.',
        send: 'Save changes',
      },
    },
    header: {
      /** Opens the members panel (the header's avatar group is its picture). */
      members: 'Members',
      membersCount: {
        one: '{count} member',
        other: '{count} members',
      },
      direct: 'Direct message',
    },
    members: {
      title: 'Members',
      you: '{name} (you)',
      owner: 'Owner',
      admin: 'Admin',
      bot: 'Assistant',
      error: 'Couldn’t load the members',
    },
    thread: {
      title: 'Thread',
      /** The thread panel's region name. */
      label: 'Thread on a message by {name}',
      close: 'Close thread',
      replies: 'Replies',
      empty: 'No replies yet. Start the thread.',
      error: 'Couldn’t load the thread',
      composer: 'Reply in thread',
      placeholder: 'Reply…',
      resize: 'Resize the thread',
    },
    /** Under the offline banner's title. */
    offline: 'Messages you send wait here and go out as soon as you’re back online.',
    sidebar: {
      sections: {
        direct: 'Direct messages',
        groups: 'Groups',
        channels: 'Channels',
        assistant: 'Assistant',
      },
      /** A row's unread count, read with its title. */
      unread: '{count} unread',
      newMessage: 'New message',
    },
    newMessage: {
      title: 'New message',
      kind: {
        label: 'Start',
        people: 'With people',
        channel: 'A channel',
      },
      people: 'To',
      peoplePlaceholder: 'Search people',
      peopleDescription: 'One person starts a direct conversation; more start a group.',
      searching: 'Searching people…',
      noMatches: 'No people match',
      groupName: 'Group name (optional)',
      channelName: 'Channel name',
      members: 'Members (optional)',
      create: 'Start conversation',
      createChannel: 'Create channel',
      cancel: 'Cancel',
      needPeople: 'Choose at least one person.',
      needName: 'Give the channel a name.',
      failed: 'Couldn’t start the conversation. {reason}',
    },
    /** `/chat?to=<person>` (the People tab's Message): opening or starting the direct conversation. */
    opening: 'Opening the conversation…',
    openFailed: 'Couldn’t open the conversation. {reason}',
  },
  /** Voice mode (capability `media.voiceMode`, ../../features/chat/voice). */
  voice: {
    open: 'Talk with voice',
    title: 'Voice conversation',
    transcript: 'Transcript',
    empty: 'Say something to start',
    mode: 'Talk mode',
    push: 'Push to talk',
    handsFree: 'Hands-free',
    hold: 'Hold to talk',
    release: 'Release to send',
    hint: {
      push: 'Hold the button while you talk',
      handsFree: 'Just talk, and pause when you are done',
      interrupt: 'Talk to interrupt',
    },
    mute: 'Mute the microphone',
    unmute: 'Turn the microphone back on',
    muted: 'Microphone off',
    voiceName: '{name}',
    refused: 'Couldn’t use the microphone. Check that the app may use it.',
    failed: 'Voice mode couldn’t start. {reason}',
    silent: 'Replies show as words only: this device can’t play them.',
    saved: { one: 'Saved {count} turn to this conversation', other: 'Saved {count} turns to this conversation' },
  },
  /** Calls (capability `media.calls`, ../../features/chat/calls). */
  calls: {
    audio: 'Start an audio call',
    video: 'Start a video call',
    calling: 'Calling…',
    connecting: 'Connecting…',
    ringing: 'Ringing…',
    titleWith: 'Call with {name}',
    length: 'Call length',
    participants: 'Participants',
    controls: 'Call controls',
    mute: 'Mute',
    unmute: 'Unmute',
    cameraOn: 'Turn the camera on',
    cameraOff: 'Turn the camera off',
    shareScreen: 'Share your screen',
    stopSharing: 'Stop sharing',
    leave: 'Leave the call',
    minimized: 'Ongoing call with {name}',
    callBack: 'Call back',
    join: 'Join',
    busy: 'You are already in a call.',
    refused: 'Couldn’t use the camera or microphone. Check that the app may use them.',
    screenRefused: 'Screen sharing didn’t start.',
    failed: 'The call couldn’t continue. {reason}',
    ended: 'Call ended',
    missed: 'Missed call from {name}',
    declined: '{name} declined',
  },
  /** The chat's first-visit tour (capability `tours.enabled`, flag `tours.chat`). */
  tour: {
    label: 'Chat tour',
    newChat: { title: 'Start fresh', body: 'Open a new conversation here. Earlier ones stay in the list below.' },
    composer: { title: 'Ask anything', body: 'Write your message here and press Send. You can attach files too.' },
    model: { title: 'Pick a model', body: 'Choose which model answers. Your choice stays for the next message.' },
  },
  /** The Attach button when the plan has no files in chat (capability `billing`): it opens the plans. */
  attachLocked: 'Attach files (upgrade to use)',
  /** The chat's agent controls (config/capabilities.ts › chat: temporary, assistantPicker, promptInsert, contextTools). */
  workingProject: {
    label: 'Works in',
    none: 'No project',
    in: 'In {name}',
    noneDescription: 'No folder: the web, your machines, memory and your other chats.',
    projectDescription: 'Its folder and every tool: files, commands, git, tests. The chat stays here.',
    failed: 'Could not change where this chat works: {reason}',
  },
  moveToProject: {
    action: 'Move into a project…',
    notice:
      'This chat has no project of its own. Pick one under “Works in” (or ask it) and it works there with every tool, or move it into a project.',
    title: 'Move this chat into a project',
    description: 'Its whole history moves with it. In a project it gets the project’s folder, files and git.',
    where: 'Move it into',
    new: 'A new project',
    newDescription: 'An empty folder, named after the project.',
    existing: 'One of my projects',
    existingDescription: 'It joins that project’s sessions.',
    noProjects: 'You have no projects yet: make a new one.',
    project: 'Project',
    projectRequired: 'Pick a project.',
    name: 'Name',
    nameRequired: 'Enter a name.',
    submit: 'Move',
    moved: 'Moved into {name}',
    failed: 'The chat could not be moved',
    refused: 'It is answering now: stop it first.',
  },
  agent: {
    temporary: {
      toggle: 'Temporary chat',
      bannerTitle: 'Temporary chat',
      bannerOn: 'This chat won’t appear in your history or be used for memory.',
      banner: 'It won’t appear in your history or be used for memory.',
    },
    assistant: {
      label: 'Assistant',
      default: 'Default assistant',
      defaultDescription: 'Your custom instructions and the usual tools.',
    },
    tools: {
      label: 'Tools for this chat',
      memoryGroup: 'Memory',
      useMemory: 'Use memory',
      useMemoryDescription: 'Remember things from this chat and use what was remembered.',
      memoryOff: 'Memory is off in Settings → Personalization.',
      connectorsGroup: 'Connectors',
      noConnectors: 'No connectors yet.',
      unavailable: 'Not available right now',
      knowledgeGroup: 'Knowledge bases',
      noKnowledge: 'No knowledge bases yet.',
      saveFailed: 'Your change wasn’t saved',
      /** The Connectors / Knowledge bases row's value in the options menu. */
      onCount: '{count} on',
      loading: 'Loading…',
      /** The chat's agent: the same agent as a Code session (its approval mode and its tools). */
      approvals: 'Approvals',
      modes: {
        plan: 'Plan',
        ask: 'Ask first',
        acceptEdits: 'Auto-edit',
        auto: 'Auto',
        bypass: 'Bypass',
      },
      modeDescriptions: {
        plan: 'It looks and plans, and changes nothing.',
        ask: 'It asks you before it runs a command or changes a file.',
        acceptEdits: 'It changes files in its folder without asking, and asks before commands.',
        auto: 'A reviewer decides each action; it asks you when the reviewer is unsure. Add your own rules for it in Settings › Personalization.',
        bypass: 'It never asks. Use only on a machine you can throw away.',
      },
      agentGroup: 'Agent tools',
      agentCount: { one: '{count} tool', other: '{count} tools' },
      agentToolNote: 'Always available: your approval mode decides what asks first.',
      noAgentTools: 'This app has no agent tools.',
    },
  },
} as const;
