/**
 * Copy owned by the UI library (slice S1). Every string a library component renders on its own — close
 * buttons, keyboard glyphs, copy feedback, landmark names — lives here; text that depends on the call site
 * arrives through `CopyText` props instead.
 */
export const ui = {
  dialog: {
    close: 'Close',
  },
  popover: {
    close: 'Close',
  },
  /** NotificationList: the read state in words and the per-row action. */
  notificationList: {
    unread: 'Unread',
    markRead: 'Mark “{title}” as read',
  },
  confirm: {
    cancel: 'Cancel',
  },
  commandPalette: {
    placeholder: 'Search commands…',
    empty: 'No matching commands',
    loading: 'Loading results…',
    /** Read with the search field: how to use it (the visible footer shows the same keys). */
    instructions: 'Use the up and down arrows to move, Enter to run, Escape to close.',
    move: 'Move',
    run: 'Run',
    close: 'Close',
  },
  breadcrumbs: {
    label: 'Breadcrumb',
    /** The compact trail's "…" button, which lists the steps it hides. */
    more: 'Show the hidden steps',
  },
  pagination: {
    label: 'Pagination',
    previous: 'Previous page',
    next: 'Next page',
    page: 'Page {page}',
    pageOf: 'Page {page} of {count}',
  },
  stepper: {
    /** Read after each step's label: its state in words (the marker shows it as a shape). */
    completed: 'completed',
    current: 'current step',
    upcoming: 'not started',
  },
  lightbox: {
    label: 'Image viewer',
    previous: 'Previous image',
    next: 'Next image',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    reset: 'Fit to screen',
    position: '{index} of {count}',
    zoom: 'Zoom {percent}%',
    /** The picture region's name (it pans with a drag and zooms with the wheel). */
    stage: 'Picture',
  },
  toast: {
    /** Landmark name of the toast stack: distinct from any page section (e.g. Settings → Notifications). */
    region: 'Status messages',
    dismiss: 'Dismiss notification',
    /** A countdown toast's seconds left (shown, not read: the description says the window). */
    countdown: '{seconds} s',
  },
  link: {
    external: '(opens in a new tab)',
  },
  brandMark: {
    label: '{appName}',
  },
  field: {
    requiredMark: '*',
  },
  /** Form controls (Wave 1 forms slice). */
  slider: {
    /** Names of a range slider's two thumbs. */
    rangeStart: '{label}, from',
    rangeEnd: '{label}, to',
  },
  numberField: {
    increment: 'Increase',
    decrement: 'Decrease',
    roleDescription: 'Number field',
  },
  combobox: {
    empty: 'No matches',
    loading: 'Searching…',
    toggle: 'Show options',
    clear: 'Clear',
    chips: 'Selected',
    chipHint: 'Press Backspace or Delete to remove',
  },
  chip: {
    remove: 'Remove {label}',
  },
  tagInput: {
    list: 'Added',
    added: 'Added {label}',
    removed: 'Removed {label}',
    duplicate: '{label} is already added',
    addedInvalid: 'Added {label}: {reason}',
    suggestions: 'Suggestions',
    noSuggestions: 'No suggestions',
    loadingSuggestions: 'Looking for matches…',
    suggestionCount: {
      one: '{count} suggestion',
      other: '{count} suggestions',
    },
    full: {
      one: 'You can add {count} item',
      other: 'You can add up to {count} items',
    },
  },
  passwordField: {
    show: 'Show password',
  },
  otpField: {
    slot: 'Character {index} of {count}',
  },
  fileDropzone: {
    prompt: 'Drag files here, or',
    browse: 'Choose files',
    accepted: {
      one: '{count} file added',
      other: '{count} files added',
    },
    rejectedType: '{name} is not a type this accepts',
    rejectedSize: '{name} is larger than {max}',
    rejected: {
      one: '{count} file was not added',
      other: '{count} files were not added',
    },
  },
  calendar: {
    previousMonth: 'Previous month',
    nextMonth: 'Next month',
    today: 'Today',
    /** Appended to a day's name when it is today or cannot be picked. */
    todayHint: '{date}, today',
    unavailable: '{date}, unavailable',
    rangeStart: '{date}, start of range',
    rangeEnd: '{date}, end of range',
  },
  /** The schedule views: TimeGrid, MonthGrid, AgendaList and WeekStrip. */
  schedule: {
    /** An event button's name: its title, then when ("Design review, Tuesday, October 13, 1:30 – 2:30 PM"). */
    event: '{title}, {time}',
    eventDetail: '{title}, {time}, {detail}',
    /** What an all-day event shows instead of a time. */
    allDay: 'All day',
    /** When an all-day event happens, inside its name. */
    allDayDates: 'all day, {dates}',
    /** The gutter label of the all-day lane, and the name of its list. */
    allDayLane: 'All day',
    allDayEvents: 'All-day events',
    /** Name of one day's list of events. */
    dayEvents: 'Events on {date}',
    /** Marks today (a day heading's badge; inside a day's name). */
    today: 'Today',
    todayNamed: '{date}, today',
    /** A month cell's name: its date (maybe "…, today") and how many events it has. */
    dayCount: {
      one: '{date}, {count} event',
      other: '{date}, {count} events',
    },
    /** The chip under a day's first events in a month cell. */
    more: '+{count} more',
    /** A week-strip day that has events. */
    marked: '{date}, has events',
    /** The current-time line's name (it is decorative; read as a hint where a page wants it). */
    now: 'Now, {time}',
  },
  datePicker: {
    choose: 'Choose date',
    invalid: 'Enter a date like {example}',
    tooEarly: 'Enter {min} or later',
    tooLate: 'Enter {max} or earlier',
    unavailable: '{date} is not available',
  },
  timeField: {
    invalid: 'Enter a time like {example}',
  },
  dateRangePicker: {
    start: 'Start date',
    end: 'End date',
    choose: 'Choose dates',
    endBeforeStart: 'The end date must be on or after the start date',
  },
  errorSummary: {
    title: 'There is a problem',
  },
  navItem: {
    /** Description of a navigation badge (the visible badge is the bare number). */
    badge: {
      one: '{count} new item',
      other: '{count} new items',
    },
  },
  countBadge: {
    /** Drawn above the cap ("99+"). */
    overflow: '{max}+',
    /** Default description of a count (the visible badge is the bare number). */
    unread: {
      one: '{count} unread',
      other: '{count} unread',
    },
  },
  presence: {
    /** A PresenceDot on its own. */
    label: {
      online: 'Online',
      away: 'Away',
      busy: 'Busy',
      offline: 'Offline',
    },
    /** An Avatar with presence: the person, then their presence. */
    named: {
      online: '{name}, online',
      away: '{name}, away',
      busy: '{name}, busy',
      offline: '{name}, offline',
    },
  },
  avatarGroup: {
    /** "Editors: Ada, Grace and 3 others". `people` is a locale-formatted list. */
    named: '{label}: {people}',
    /** The disc after the drawn avatars. */
    overflow: '+{count}',
    more: {
      one: '{count} other',
      other: '{count} others',
    },
  },
  progressBar: {
    /** What an indeterminate bar reads in place of a value. */
    indeterminate: 'In progress',
  },
  banner: {
    dismiss: 'Dismiss',
    offline: {
      title: 'You’re offline',
      description: 'Changes will be sent when the connection is back.',
    },
  },
  dataTable: {
    selectAll: 'Select all rows',
    loading: 'Loading {label}…',
  },
  codeBlock: {
    region: '{language} code',
    regionPlain: 'Code',
    copy: 'Copy code',
    copied: 'Copied',
    copyFailed: 'Could not copy',
    showMore: 'Show more',
    showLess: 'Show less',
    hiddenLines: {
      one: '{count} more line hidden',
      other: '{count} more lines hidden',
    },
  },
  chart: {
    /** Header of the category column in a chart's data table when the caller names none. */
    category: 'Period',
    /** Caption under a donut's total. */
    total: 'Total',
    /** A measure against its target (meters, goals). */
    valueOf: '{value} of {max}',
  },
  widget: {
    /** Name of a table widget's scrollable region (a keyboard stop when it scrolls sideways): the widget title. */
    tableRegion: '{title}',
    /** First column of a time chart's data table, by the widget's bucket granularity. */
    categories: {
      hour: 'Hour',
      day: 'Date',
      week: 'Week',
      month: 'Month',
    },
  },
  stat: {
    comparedWith: 'vs previous period',
    change: {
      up: 'Up {value}',
      down: 'Down {value}',
      flat: 'No change',
    },
  },
  errorState: {
    details: 'Show details',
    hideDetails: 'Hide details',
  },
  /* ── chat kit: assistant parts (packages/chat-ui/src) ── */
  thinkingBlock: {
    /** Summary while the model is still reasoning (beside the swell). */
    streaming: 'Thinking…',
    /** The same, with how long it has been thinking so far (`elapsed`: m:ss). */
    streamingFor: 'Thinking… {elapsed}',
    seconds: {
      one: 'Thought for {count} second',
      other: 'Thought for {count} seconds',
    },
    minutes: {
      one: 'Thought for {count} minute',
      other: 'Thought for {count} minutes',
    },
    /** Summary of finished reasoning whose duration is unknown. */
    complete: 'Reasoning',
    stopped: 'Stopped thinking',
  },
  toolCallCard: {
    /** Read before the tool's name (the name itself is shown as code). */
    tool: 'Tool',
    status: {
      running: 'Running',
      done: 'Done',
      error: 'Failed',
    },
    input: 'Arguments',
    output: 'Result',
  },
  citation: {
    /** Accessible name of an inline marker: its number, then the source. */
    label: 'Source {index}: {title}',
  },
  sourceList: {
    label: 'Sources',
    count: { one: '{count} source', other: '{count} sources' },
  },
  attachment: {
    remove: 'Remove {name}',
    uploading: 'Uploading {percent}',
    /** Accessible name of the progress bar. */
    progress: 'Uploading {name}',
    failed: 'Couldn’t upload',
    retry: 'Retry upload',
    /** A file's details: its kind and size, joined by the separator. */
    separator: ' · ',
    open: 'Open {name}',
    /** The last cell of a full image grid: opens the gallery at that image. */
    openMore: {
      one: 'Open {name} and {count} more image',
      other: 'Open {name} and {count} more images',
    },
    more: '+{count}',
    /** Accessible name of a message's attachments. */
    listLabel: 'Attachments',
    kinds: {
      image: 'Image',
      pdf: 'PDF',
      text: 'Text',
      audio: 'Audio',
      video: 'Video',
      archive: 'Archive',
      code: 'Code',
      file: 'File',
      document: 'Document',
      spreadsheet: 'Spreadsheet',
      presentation: 'Presentation',
      model: '3D model',
    },
  },
  documentCard: {
    /** The kicker before the summary. */
    action: { created: 'Created', edited: 'Edited' },
    /** The card's accessible name. */
    label: { created: 'Created document {title}', edited: 'Edited document {title}' },
    untitled: 'Untitled document',
    open: 'Open',
  },
  branchNavigator: {
    label: 'Versions',
    previous: 'Previous version',
    next: 'Next version',
    /** Read in place of the visible "2 / 3", and announced when it changes. */
    position: 'Version {index} of {count}',
    /** The visible counter. */
    counter: '{index} / {count}',
  },
  feedback: {
    label: 'Feedback',
    up: 'Good response',
    down: 'Bad response',
    /** Opens the follow-up reasons after a thumbs-down. */
    reason: 'Tell us why',
    reasonChosen: 'Reason: {reason}',
    reasons: {
      inaccurate: 'Not accurate',
      unhelpful: 'Not helpful',
      unsafe: 'Harmful or unsafe',
      other: 'Something else',
    },
  },
  modelPicker: {
    /** The line under a model that can't be chosen; `reason` is the caller's catalog text. */
    unavailable: 'Unavailable: {reason}',
  },
  /** ComposerMenu (chat kit): the composer's one options menu (A2.40). */
  composerMenu: {
    /** The trigger's name; `model` is the model's short name. */
    trigger: 'Options',
    triggerWithModel: 'Options, {model}',
    /** Read after the trigger's name while a setting differs from the chat's default. */
    changed: 'some settings changed',
    title: 'Options for this chat',
    back: 'Back',
    context: 'Context',
    /** The header's meter: `percent` of the window, `window` its size in tokens. */
    contextValue: '{percent} of {window}',
    contextRing: '{percent} of the context used',
  },
  messageActions: {
    label: 'Message actions',
    copy: 'Copy message',
    copied: 'Message copied',
    copyFailed: 'Couldn’t copy the message',
    regenerate: 'Regenerate response',
    edit: 'Edit message',
    more: 'More actions',
  },
  documentEditor: {
    /** Name of the tab list that switches the editor's view. */
    modes: 'Editor view',
    mode: {
      edit: 'Edit',
      split: 'Split',
      preview: 'Preview',
    },
    /** Name of the scrollable preview pane. */
    preview: 'Preview',
    /** Name of the separator between the source and the preview (Split view). */
    resize: 'Resize the editor and preview',
    toolbar: 'Formatting',
    group: {
      text: 'Text style',
      blocks: 'Blocks',
      insert: 'Insert',
    },
    format: {
      bold: 'Bold',
      italic: 'Italic',
      strikethrough: 'Strikethrough',
      heading: 'Heading',
      list: 'Bulleted list',
      orderedList: 'Numbered list',
      quote: 'Quote',
      code: 'Code',
      link: 'Link',
    },
    /** Announced when a keyboard shortcut formats the selection ("Bold applied"). */
    applied: '{format} applied',
    removed: '{format} removed',
    /** Inserted into the document by Link when nothing is selected, and as the link's address to type over. */
    linkText: 'link text',
    linkUrl: 'https://',
    words: { one: '{count} word', other: '{count} words' },
    characters: { one: '{count} character', other: '{count} characters' },
    /** Between the word and character counts. */
    countSeparator: '·',
    save: {
      unsaved: 'Unsaved changes',
      saving: 'Saving…',
      saved: 'Saved',
      offline: 'Offline — changes kept',
      failed: 'Couldn’t save',
      /** Between "Couldn’t save" and its Retry button. */
      separator: '·',
      retry: 'Retry',
    },
  },
  kbd: {
    separator: '+',
    /** Glyphs drawn on screen; the spoken names below are what assistive technology reads. */
    apple: {
      ctrl: '⌃',
      alt: '⌥',
      shift: '⇧',
      meta: '⌘',
    },
    standard: {
      ctrl: 'Ctrl',
      alt: 'Alt',
      shift: 'Shift',
      meta: 'Meta',
    },
    names: {
      apple: {
        ctrl: 'Control',
        alt: 'Option',
        shift: 'Shift',
        meta: 'Command',
      },
      standard: {
        ctrl: 'Control',
        alt: 'Alt',
        shift: 'Shift',
        meta: 'Meta',
      },
    },
    keys: {
      Enter: 'Enter',
      Escape: 'Esc',
      Space: 'Space',
      Tab: 'Tab',
      Backspace: 'Backspace',
      Delete: 'Del',
      Insert: 'Ins',
      ArrowUp: '↑',
      ArrowDown: '↓',
      ArrowLeft: '←',
      ArrowRight: '→',
      Home: 'Home',
      End: 'End',
      PageUp: 'PgUp',
      PageDown: 'PgDn',
    },
    keyNames: {
      Enter: 'Enter',
      Escape: 'Escape',
      Space: 'Space',
      Tab: 'Tab',
      Backspace: 'Backspace',
      Delete: 'Delete',
      Insert: 'Insert',
      ArrowUp: 'Up arrow',
      ArrowDown: 'Down arrow',
      ArrowLeft: 'Left arrow',
      ArrowRight: 'Right arrow',
      Home: 'Home',
      End: 'End',
      PageUp: 'Page up',
      PageDown: 'Page down',
    },
    /**
     * Spoken names of punctuation keys (the keycap still shows the character): screen readers at their
     * default punctuation level skip some symbols ('Control -' would be read as just 'Control').
     */
    symbolNames: {
      plus: 'Plus',
      minus: 'Minus',
      equals: 'Equals',
      comma: 'Comma',
      period: 'Period',
      slash: 'Slash',
      backslash: 'Backslash',
      semicolon: 'Semicolon',
      apostrophe: 'Apostrophe',
      backtick: 'Backtick',
      bracketLeft: 'Left bracket',
      bracketRight: 'Right bracket',
    },
  },
  /** The chat kit (packages/chat-ui/src): conversation parts shared by the assistant chat and messenger mode. */
  chat: {
    /** A person's display name (data) where a component needs it as copy (an avatar's name). */
    person: '{name}',
    /** The signed-in user among other people (reactions, read receipts). */
    you: 'You',
    unread: {
      label: 'New messages',
      count: {
        one: '{count} new message',
        other: '{count} new messages',
      },
    },
    typing: {
      one: '{name} is typing…',
      other: '{count} people are typing…',
    },
    reactions: {
      /** Name of the reactions toolbar under a message. */
      label: 'Reactions',
      add: 'Add reaction',
      /** A reaction pill's accessible name: the emoji, the count and who reacted. */
      named: {
        one: '{emoji}, {count} reaction: {people}',
        other: '{emoji}, {count} reactions: {people}',
      },
      anonymous: {
        one: '{emoji}, {count} reaction',
        other: '{emoji}, {count} reactions',
      },
    },
    emoji: {
      /** Name of the picker (its popup and its grid when searching). */
      label: 'Emoji',
      search: 'Search emoji',
      placeholder: 'Search by name',
      loading: 'Loading emoji…',
      failed: 'Couldn’t load the emoji',
      results: {
        one: '{count} emoji found',
        other: '{count} emoji found',
      },
      empty: 'No emoji match',
      categories: {
        recent: 'Recently used',
        smileys: 'Smileys and emotion',
        people: 'People and gestures',
        nature: 'Animals and nature',
        food: 'Food and drink',
        activities: 'Activities and travel',
        objects: 'Objects',
        symbols: 'Symbols',
      },
    },
    mention: {
      /** Name of the suggestion list. */
      label: 'People to mention',
      empty: 'No one matches',
      loading: 'Searching…',
      handle: '@{handle}',
      count: {
        one: '{count} person to mention',
        other: '{count} people to mention',
      },
    },
    reply: {
      replyingTo: 'Replying to {name}',
      cancel: 'Cancel reply',
    },
    /** The composer's send slot while a reply runs (ComposerSendSlot): the Send beside Stop. */
    sendSlot: {
      send: 'Send message',
      stop: 'Stop the reply',
      midTurnSend: 'Send now',
      midTurnHint: 'Send now: it lands between the agent’s steps',
    },
    quote: {
      /** Read after the quote's text when it is a button. */
      jump: 'Go to the original message',
    },
    thread: {
      replies: {
        one: '{count} reply',
        other: '{count} replies',
      },
      lastReply: 'last reply {time}',
      /** Drawn between the count and the time. */
      separator: '·',
      /** The chip's accessible name (the dot is not read). */
      label: '{replies}, {lastReply}',
    },
    delivery: {
      sending: 'Sending…',
      sent: 'Sent',
      delivered: 'Delivered',
      read: 'Read',
      readBy: 'Read by {people}',
      failed: 'Not sent',
      retry: 'Retry',
      /** Readers beyond the avatars shown. */
      more: '+{count}',
    },
    audio: {
      play: 'Play',
      pause: 'Pause',
      /** Name of the seek slider. */
      position: 'Position',
      /** The slider's spoken value. */
      positionValue: '{current} of {total}',
      time: '{current} / {total}',
      /** The speed button: visible rate, and its name. */
      rate: '{rate}×',
      speed: 'Playback speed {rate}×',
    },
    recorder: {
      record: 'Record a voice message',
      stop: 'Stop and keep the recording',
      cancel: 'Discard the recording',
      starting: 'Starting the microphone…',
      recording: 'Recording',
      started: 'Recording started',
      stopped: 'Recording finished',
      discarded: 'Recording discarded',
      failed: 'Couldn’t use the microphone. Check that the app may use it.',
    },
    /** SuggestionPopup: the generic inline completion list. */
    suggestion: {
      loading: 'Searching…',
    },
    /** PromptSuggest: the saved prompts "/" lists in a message field. */
    promptSuggest: {
      label: 'Commands and saved prompts',
      empty: 'No command or saved prompt matches',
      count: {
        one: '{count} suggestion',
        other: '{count} suggestions',
      },
    },
    /** ContextMeter: the context window and the cost of a conversation. */
    contextMeter: {
      /** The button's name. */
      label: 'Context usage, {percent} used',
      /** The ring's text. */
      ring: '{percent} of the context window used',
      word: 'Context',
      title: 'Context window',
      tokens: 'Used',
      tokensValue: '{used} of {window} tokens',
      input: 'Input tokens',
      output: 'Output tokens',
      cost: 'Cost so far',
      /** A share above 0 that rounds to 0 ("<1%"). */
      underOne: '<{percent}',
      almostFull: 'Almost full',
      full: 'Nearly full: start a new chat to keep answers sharp.',
    },
    /** A command handed back to the person (A2.42, HandBackCard): Run is a one-time approval of exactly it. */
    handBack: {
      titleRun: 'Run this command?',
      titleApprove: 'Approve this action?',
      /** `{rule}` is the refusing rule's id; the rule's own words follow it. */
      refusedBy: 'Refused by {rule}:',
      explain: 'Run approves exactly this command, once, and runs it. A changed command needs a new approval.',
      copyOnly: 'This device cannot run it here: copy it and run it yourself.',
      running: 'Running…',
      expired: 'This is no longer offered.',
      run: 'Run',
      copy: 'Copy',
      copied: 'Copied',
      copyFailed: 'Couldn’t copy. Select the command and copy it yourself.',
      ran: 'Ran',
      failed: 'Ran, and it failed (exit {code})',
      couldNotRun: 'It could not run',
      once: 'Approved once',
      showOutput: 'Show output',
      hideOutput: 'Hide output',
    },
    /** The crew bar, panel and cards (A2.7, A2.33): the session's subagents at a glance. */
    modelTrail: {
      /** Between the line's phrases (the accessible name joins them with commas instead). */
      separator: '·',
      /** Ends the line's accessible name: what pressing it does. */
      open: 'Show every model this reply ran through',
    },
    crew: {
      /** The bar's and the panel's name. */
      label: 'Subagents',
      count: { one: '{count} subagent', other: '{count} subagents' },
      working: '{count} working',
      waiting: '{count} waiting on you',
      machine: { one: '{count} waiting for a machine', other: '{count} waiting for machines' },
      spent: '{amount} spent',
      allowed: '{active} of {allowed} allowed',
      /** Between the bar's phrases (the accessible name joins them with commas instead). */
      separator: '·',
      open: 'Show subagents',
      close: 'Hide subagents',
      empty: 'No subagents yet',
      role: {
        explorer: 'Explorer',
        coder: 'Coder',
        verifier: 'Verifier',
        researcher: 'Researcher',
        designer: 'Designer',
        reviewer: 'Reviewer',
      },
      status: {
        starting: 'Starting',
        working: 'Working',
        waiting_on_you: 'Waiting on you',
        waiting_for_machine: 'Waiting for a machine',
        done: 'Done',
        failed: 'Failed',
        stopped: 'Stopped',
        paused: 'Paused',
      },
      card: {
        /** `{action}` is data: a tool name and what it is about ("read_file src/a.ts"). */
        doingNow: 'Now: {action}',
        progress: '{done} of {total} done',
        queue: 'Number {position} in line',
        elapsed: 'Running for {time}',
        took: 'Took {time}',
        /** `{model}` and `{reason}` are data (the model's name; the router's or the parent's reason). */
        model: 'Model: {model}',
        modelWhy: 'Model: {model}, because {reason}',
        noModel: 'Model not picked yet',
        showSummary: 'Show what it found',
        hideSummary: 'Hide what it found',
        machine: 'On {machine}',
        below: { one: '{count} subagent below', other: '{count} subagents below' },
        waitingBelow: { one: '{count} below waits on you', other: '{count} below wait on you' },
        supervisor: {
          green: 'On track',
          amber: 'Worth a look',
          red: 'Stuck',
        },
        /** The extra checks its task's budget planned (A2b.16): what runs, and the task's risk. */
        checks: {
          /** `{kinds}` lists the check names below. */
          runs: 'Checks: {kinds}',
          none: 'No extra checks',
          /** A push, a deploy, Full access or the line's proof needs it. */
          required: '{kind} (needed)',
          risk: { low: 'low risk', medium: 'medium risk', high: 'high risk' },
          kind: {
            reviewer: 'Reviewer',
            verifierDepth: 'Verifier depth',
            mutation: 'Mutation testing',
            ladderReview: 'Review by the next model',
            planCritic: 'Plan critic',
            research: 'Research',
            supervisor: 'Supervisor sweeps',
          },
        },
        /** Parent by request: a worker whose model its parent named, or that its parent escalated to. */
        worker: {
          /** `{model}` and `{asked}` are data (the named model; the words the person or the parent used). */
          named: 'Worker on {model}',
          namedAsked: 'Worker on {model} (asked as “{asked}”)',
          /** A worker escalated to by tier only; `{tier}` is one of `tier` below. */
          escalatedTier: 'Escalated to {tier}',
          round: 'Round {round}',
          /** `{from}` is data (the model it took the task over from); `{reason}` is the parent's words. */
          escalation: 'Took over from {from}: {reason}',
          escalationUnknown: 'Took over from another worker: {reason}',
          /** `{input}` and `{output}` are formatted token counts. */
          tokens: '{input} in · {output} out',
          tier: { fast: 'Fast', standard: 'Standard', strong: 'Strong', frontier: 'Frontier' },
        },
      },
      /** Parent by request: the session's closing line, its workers' spend against the parent alone (an estimate). */
      workerSpend: {
        /** `{workers}` and `{alone}` are formatted amounts; `{model}` is data (the parent's model). */
        line: 'Workers spent {workers}; {model} alone ≈ {alone}',
        noEstimate: 'Workers spent {workers}; no estimate for the parent alone',
        /** A spend with an unpriced call in it is a floor. */
        floor: 'at least {amount}',
        count: { one: '{count} worker', other: '{count} workers' },
      },
      action: {
        open: 'Open {title}',
        message: 'Message {title}',
        pause: 'Pause {title}',
        resume: 'Resume {title}',
        stop: 'Stop {title}',
      },
      started: { one: 'Started {count} subagent', other: 'Started {count} subagents' },
      result: {
        done: '{title} finished',
        failed: '{title} failed',
        stopped: '{title} stopped',
        open: 'Open the transcript',
      },
      askedBy: 'Asked by {title}',
      transcript: {
        label: 'Transcript of {title}',
        back: 'Back to {title}',
        /** The breadcrumb's first step: the person's own session. */
        session: 'Session',
        trail: 'Where you are',
      },
    },
    /** The coding agent from the phone (A2.38): a chat-first session view. */
    phone: {
      views: 'Session views',
      chat: 'Chat',
      changes: 'Changes',
      terminal: 'Terminal',
      files: 'Files',
      preview: 'Preview',
      session: 'Session',
      more: 'More',
      timeline: {
        label: 'Progress',
        /** `{path}`, `{command}`, `{label}`, `{target}` are data. */
        edit: 'Edit {path}',
        command: 'Run {command}',
        tests: 'Tests: {command}',
        checkpoint: 'Checkpoint: {label}',
        plan: { one: 'Plan: {done} of {count} step', other: 'Plan: {done} of {count} steps' },
        permission: 'Asked: {target}',
        status: {
          pending: 'Not started',
          running: 'Running',
          done: 'Done',
          failed: 'Failed',
          waiting: 'Waiting on you',
          skipped: 'Not done',
        },
      },
      approval: {
        label: 'Waiting for you',
        count: { one: '{count} waits for you', other: '{count} wait for you' },
        edit: 'Change a file',
        execute: 'Run a program',
        vcs: 'Change the repository',
        where: 'In {cwd}',
        allowOnce: 'Allow once',
        allowSession: 'Allow this kind for the rest of the session',
        deny: 'Deny',
        accept: 'Accept the change',
        reject: 'Reject the change',
        viewDiff: 'See the change',
      },
      diff: {
        label: 'Changes',
        empty: 'No changes yet',
        position: 'File {index} of {count}',
        previous: 'Previous file',
        next: 'Next file',
        all: 'All changes',
        of: 'Changes to {path}',
      },
      term: {
        label: 'Terminal, read only',
        keys: 'Terminal keys',
        top: 'Top',
        pageUp: 'Page up',
        pageDown: 'Page down',
        latest: 'Latest',
        copy: 'Copy',
        copied: 'Copied',
        empty: 'No output yet',
        none: 'No terminal is open',
      },
      latest: 'Jump to latest',
    },
    // @gen:ui-copy:chat (chat kit components' blocks go above this line)
  },
  /** FileTile: the kind word of a folder (its details line starts with it). */
  fileTile: {
    folder: 'Folder',
  },
  /** CoverSurface. */
  cover: {
    close: 'Close',
  },
  /** Voice mode's parts (packages/ui/src/Media: VoiceStatus, VoiceTranscript, PushToTalkButton, SpeechControls, VoiceStage). */
  voice: {
    activity: {
      connecting: 'Connecting…',
      idle: 'Ready',
      listening: 'Listening',
      hearing: 'Hearing you',
      thinking: 'Thinking…',
      speaking: 'Speaking',
      paused: 'Paused',
    },
    you: 'You',
    assistant: 'Assistant',
    interrupted: 'Interrupted',
    /** Announced once a spoken reply has finished: "Assistant said: …". */
    said: '{name} said: {text}',
    playback: 'Playback',
    pause: 'Pause the voice',
    resume: 'Resume the voice',
    speed: 'Speed',
    rate: '{rate}×',
    voice: 'Voice',
    end: 'End',
  },
  /** The calls' parts (packages/ui/src/Media: CallTile, CallControls, IncomingCall, CallDock, CallLogEntry, ElapsedTime). */
  call: {
    /** A person's name in a call (data in a catalog frame). */
    person: '{name}',
    participants: 'Participants',
    you: '{name} (you)',
    screenOf: '{name}’s screen',
    speaking: 'speaking',
    muted: 'muted',
    cameraOff: 'camera off',
    incomingVideo: 'Incoming video call',
    incomingAudio: 'Incoming audio call',
    accept: 'Accept',
    acceptAudio: 'Accept without video',
    decline: 'Decline',
    expand: 'Back to the call',
    minimize: 'Minimise the call',
    log: {
      video: 'Video call',
      audio: 'Audio call',
      withLength: '{kind} · {length}',
      missedVideo: 'Missed video call',
      missedAudio: 'Missed audio call',
      declinedVideo: 'Declined video call',
      declinedAudio: 'Declined audio call',
      cancelledVideo: 'Cancelled video call',
      cancelledAudio: 'Cancelled audio call',
      ongoing: 'Call in progress',
    },
  },
  /** Image generation's parts (packages/ui/src/Media: ImageOption, ImageVariations, ImageGenerationCard, MaskCanvas, …). */
  image: {
    /** An ImageOption's name in its ImageVariations. */
    variation: 'Variation {index} of {count}',
    /** The ImageGenerationCard's ActionBar. */
    actions: 'Image actions',
    generating: 'Generating images…',
    tools: 'Mask tools',
    tool: 'Tool',
    brush: 'Brush',
    eraser: 'Eraser',
    brushSize: 'Brush size',
    clear: 'Clear the mask',
    keyboardHint: 'Arrow keys move the brush, Space paints, Shift moves faster.',
    openMedia: 'Open {caption}',
  },
  /** VideoPlayer. */
  video: {
    captionsOn: 'Show captions',
    captionsOff: 'Hide captions',
    fullscreen: 'Full screen',
    exitFullscreen: 'Exit full screen',
  },
  /** The collaboration kit (packages/ui/src/Work): boards, cards, comments, members, invitations, sharing. */
  work: {
    kanban: {
      /** `aria-roledescription` of a card. */
      cardRole: 'card',
      instructions: 'Press Space to pick up a card, the arrow keys to move it, Space to drop it, Escape to cancel.',
      instructionsReadOnly: 'Use the arrow keys to move between cards. Press Enter to open one.',
      empty: 'Nothing here',
      count: {
        one: '{count} card',
        other: '{count} cards',
      },
      pickedUp: '{item} picked up. {column}, position {position} of {total}.',
      moved: '{column}, position {position} of {total}.',
      dropped: '{item} dropped in {column}, position {position} of {total}.',
      cancelled: 'Move cancelled. {item} is back in {column}, position {position}.',
      moveMenu: 'Move {item}',
      moveTo: 'Move to {column}',
    },
    actionBar: {
      label: 'Actions',
    },
    meta: {
      label: 'Details',
    },
    review: {
      approve: 'Approve',
      requestChanges: 'Request changes',
      note: 'What should change?',
      noteRequired: 'Say what should change',
      send: 'Send to the agent',
      cancel: 'Cancel',
    },
    comments: {
      empty: 'No comments yet',
      submit: 'Comment',
      attach: 'Attach files',
      files: 'Files to attach',
    },
    section: {
      count: {
        one: '{count} item',
        other: '{count} items',
      },
    },
    members: {
      member: 'Member',
      role: 'Role',
      joined: 'Joined',
      lastActive: 'Last active',
      never: 'Never',
      roleFor: 'Role for {name}',
      actionsFor: 'Actions for {name}',
    },
    permissions: {
      permission: 'Permission',
      allowed: 'Allowed',
      notAllowed: 'Not allowed',
      toggle: '{role}: {permission}',
      /** PermissionLabel: what a permission needs ("Needs View projects"). */
      needs: 'Needs {permissions}',
    },
    invite: {
      emails: 'Email addresses',
      emailsHint: 'Press Enter or type a comma after each address.',
      role: 'Role',
      submit: 'Send invitations',
      missing: 'Enter at least one email address',
      invalid: 'Check these addresses: {emails}',
    },
    audit: {
      time: 'Time',
      actor: 'Who',
      action: 'What',
      target: 'On',
      ip: 'Address',
      export: 'Export',
    },
    filters: {
      clear: 'Clear filters',
      /** A number range filter's two fields ("Amount from", "Amount to"). */
      rangeFrom: '{label} from',
      rangeTo: '{label} to',
    },
    /** MemberPicker: the people search, the role and Add. */
    memberPicker: {
      placeholder: 'Search by name or email',
      empty: 'Nobody else matches',
      loading: 'Searching…',
      role: 'Role',
      submit: 'Add',
      missing: 'Choose at least one person',
    },
    /** AddMembersDialog: the switch between its two ways in. */
    addMembers: {
      mode: 'How to add people',
      people: 'People in the organisation',
      email: 'Invite by email',
    },
    /** InviteCard: an invitation as the invited person reads it. */
    inviteCard: {
      invitedBy: '{name} invited you to join as {role}',
      project: 'Also adds you to the project {project}',
      expires: 'Expires',
      expired: 'Expired',
    },
    /** InviteStatusScreen: each state of an invitation link's landing. */
    inviteStatus: {
      actions: 'Invitation',
      pending: { title: 'Join {org}', description: 'Accept to start working with your team.' },
      signedOut: {
        title: 'Join {org}',
        description: 'Sign in, or create an account, with the address this invitation was sent to.',
      },
      wrongAccount: {
        title: 'This invitation is for another account',
        description: 'Only the invited address can accept it. Switch accounts to continue.',
      },
      alreadyMember: {
        title: 'You’re already in {org}',
        description: 'There’s nothing to accept. Open it and carry on.',
      },
      joined: { title: 'Welcome to {org}', description: 'You’re in, and it’s now your current organisation.' },
      declined: {
        title: 'Invitation declined',
        description: 'You won’t join {org}. If that was a mistake, ask for a new invitation.',
      },
      expired: {
        title: 'This invitation has expired',
        description: 'Ask the person who invited you to send a new one.',
      },
      revoked: {
        title: 'This invitation isn’t valid',
        description: 'It was withdrawn, or the link is incomplete. Ask for a new invitation.',
      },
      used: {
        title: 'This invitation was already used',
        description: 'Each link works once. If you accepted it, the organisation is in your list.',
      },
    },
  },
  /** PriceTag (packages/ui/src/Billing): a free plan's price and the interval after an amount. */
  priceTag: {
    free: 'Free',
    per: { month: 'per month', year: 'per year' },
  },
  /** FeatureList: said before an item the thing lacks. */
  featureList: {
    notIncluded: 'Not included',
  },
  /** PlanCard and PricingTable. */
  planCard: {
    current: 'Current plan',
    recommended: 'Recommended',
    includes: '{plan} includes',
  },
  pricingTable: {
    interval: { label: 'Billing period', month: 'Monthly', year: 'Yearly' },
  },
  /** UsageBar, UsageMeter, LimitNotice: figures and levels in words. */
  usage: {
    valueOf: '{used} of {limit}',
    unlimited: '{used} · Unlimited',
    level: { warning: 'Almost at the limit', reached: 'Limit reached' },
  },
  /** InvoiceList. */
  invoiceList: {
    columns: { date: 'Date', number: 'Invoice', amount: 'Amount', status: 'Status', actions: 'Actions' },
    status: { paid: 'Paid', open: 'Due', void: 'Void', uncollectible: 'Uncollectible' },
    view: 'View',
    empty: { title: 'No invoices yet', description: 'Invoices appear here after the first payment.' },
  },
  /** PaymentMethodCard. */
  paymentMethod: {
    title: 'Payment method',
    none: 'No payment method on file',
    card: '{brand} ending in {last4}',
    expires: 'Expires {month}/{year}',
    /** Card brands as their owners write them (keep them unless the brand writes itself differently there). */
    brands: {
      visa: 'Visa',
      mastercard: 'Mastercard',
      amex: 'American Express',
      discover: 'Discover',
      jcb: 'JCB',
      unionpay: 'UnionPay',
      diners: 'Diners Club',
    },
  },
  /** SubscriptionSummary: the subscription's status. */
  subscription: {
    status: { active: 'Active', trialing: 'Trial', past_due: 'Payment due', canceled: 'Canceled' },
  },
  /** FlagOverrideRow / FlagOverridesPanel (a developer surface). */
  flagOverrides: {
    override: 'Override {name}',
    choice: { default: 'Default', on: 'On', off: 'Off' },
    defaultValue: { on: 'Default on', off: 'Default off' },
    remoteValue: { on: 'Server on', off: 'Server off', none: 'No server value' },
    effective: { on: 'In effect: on', off: 'In effect: off' },
    reset: 'Reset overrides',
  },
  /** Tour and TourStepCard. */
  tour: {
    step: 'Step {index} of {count}',
    next: 'Next',
    back: 'Back',
    done: 'Done',
    skip: 'Skip tour',
  },
  /** The app runtime and builder (packages/ui/src/Apps): blocks, their states, the builder's panels. */
  apps: {
    /** App text (data the document holds) where the library takes catalog text. */
    data: '{text}',
    blocks: {
      heading: 'Heading',
      text: 'Text',
      image: 'Image',
      form: 'Form',
      input: 'Input',
      table: 'Table',
      list: 'List',
      chart: 'Chart',
      stat: 'Number',
      button: 'Button',
      grid: 'Columns',
      tabs: 'Tabs',
      card: 'Card',
      model: '3D model',
    },
    /** What a new block holds (data once added: the person edits it). */
    defaults: {
      heading: 'New section',
      text: 'Say what this part of the app is for.',
      submit: 'Add',
      chart: 'New chart',
      stat: 'Total',
      button: 'Start over',
      tab: 'Tab {number}',
    },
    values: {
      yes: 'Yes',
      no: 'No',
      none: '(none)',
      choose: 'Choose…',
      createdAt: 'Added',
    },
    code: {
      unavailable: {
        title: 'This app can’t run here',
        description: 'It runs its own code, which this version of {appName} doesn’t allow.',
      },
    },
    model: {
      unavailable: {
        title: '3D models can’t be shown here',
        description: 'This version of {appName} doesn’t load 3D models.',
      },
      noAddress: 'Add the model’s address to show it.',
    },
    form: {
      required: 'Enter {field}',
      added: 'Added to {collection}',
    },
    records: {
      region: '{name} records',
      empty: 'Nothing here yet',
      emptyHint: 'What gets added shows up here.',
      actions: 'Actions',
      thisRecord: 'this record',
      delete: 'Delete',
      deleteNamed: 'Delete {name}',
      deleteTitle: 'Delete {name}?',
      deleteDescription: 'This can’t be undone.',
      deleted: 'Deleted {name}',
      deleteFailed: 'Couldn’t delete it',
    },
    chart: {
      region: '{name} chart',
      empty: 'No data to chart yet',
      count: 'Count',
      measure: {
        count: 'Count',
        sum: 'Total {field}',
        avg: 'Average {field}',
        min: 'Lowest {field}',
        max: 'Highest {field}',
      },
    },
    stat: {
      region: '{name} figure',
    },
    button: {
      clearTitle: 'Delete everything in {collection}?',
      clearConfirm: 'Delete all',
      cleared: 'Deleted everything in {collection}',
      reset: 'Back to the starting values',
    },
    preview: {
      invalid: 'That doesn’t fit this collection.',
    },
    builder: {
      tools: 'Builder tools',
      history: 'History',
      undo: 'Undo',
      redo: 'Redo',
      add: 'Add block',
      valid: 'Ready',
      issues: {
        one: '1 problem',
        other: '{count} problems',
      },
      view: 'Show',
      noSelection: 'Choose a block in the outline to change it.',
      previewLabel: 'Preview',
      previewNote: 'Try it here: what you add in the preview isn’t saved.',
      panels: {
        label: 'Builder panels',
        structure: 'Structure',
        blocks: 'Blocks',
        properties: 'Properties',
        data: 'Data',
        preview: 'Preview',
        json: 'JSON',
      },
    },
    outline: {
      label: 'Blocks',
      node: '{kind} · {detail}',
      tab: 'Tab · {label}',
      tools: 'Block actions',
      order: 'Order',
      block: 'Block',
      moveUp: 'Move up',
      moveDown: 'Move down',
      duplicate: 'Duplicate',
      delete: 'Delete block',
      empty: {
        title: 'No blocks yet',
        description: 'Add a block to start the app.',
      },
    },
    properties: {
      names: {
        text: 'Text',
        level: 'Level',
        tone: 'Style',
        src: 'Image address',
        url: 'Model address',
        alt: 'Description',
        collection: 'Collection',
        fields: 'Fields',
        submitLabel: 'Button text',
        title: 'Title',
        variable: 'Input',
        columns: 'Columns',
        allowDelete: 'Allow deleting',
        primary: 'Main line',
        secondary: 'Second line',
        chart: 'Kind of chart',
        groupBy: 'Group by',
        measure: 'Measure',
        label: 'Label',
        value: 'Value',
        format: 'Number format',
        action: 'When pressed',
        tabs: 'Tabs',
        children: 'Blocks',
      },
      options: {
        level: { '2': 'Section', '3': 'Subsection' },
        tone: {
          default: 'Regular',
          muted: 'Quiet',
          primary: 'Main action',
          secondary: 'Secondary',
          danger: 'Destructive',
        },
        chart: { bar: 'Bars', line: 'Line', donut: 'Donut' },
        columns: '{count} across',
      },
      default: 'Default',
      none: '(none)',
      op: 'Measure by',
      ops: {
        count: 'How many',
        sum: 'Total',
        avg: 'Average',
        min: 'Lowest',
        max: 'Highest',
      },
      measureField: 'Of',
      valueKind: 'Comes from',
      valueKinds: {
        aggregate: 'Data',
        expression: 'Calculation',
      },
      expression: 'Calculation',
      expressionHint: 'Use + − × ÷ with these inputs: {names}',
      expressionNoVariables: 'Numbers and + − × ÷ (add inputs in Data to use them here)',
      actionKind: 'Action',
      actions: {
        addRecord: 'Add a record',
        clearCollection: 'Delete every record',
        setVariable: 'Set an input',
        resetVariables: 'Reset the inputs',
      },
      formatKind: 'Show as',
      formats: {
        number: 'Number',
        compact: 'Short number',
        percent: 'Percent',
        duration: 'Duration',
        currency: 'Money',
      },
      currency: 'Currency code',
      tabLabel: 'Tab {number}',
      removeTab: 'Remove tab {label}',
      addTab: 'Add tab',
    },
    dataPanel: {
      collections: 'Collections',
      noCollections: 'No collections yet. A collection holds what forms add and tables show.',
      collectionName: 'Collection name',
      newCollection: 'Collection {number}',
      addCollection: 'Add collection',
      removeCollection: 'Remove {name}',
      fieldGroup: 'Field {name}',
      fieldName: 'Field name',
      fieldType: 'Type',
      fieldTypes: {
        text: 'Text',
        number: 'Number',
        date: 'Date',
        boolean: 'Yes or no',
        choice: 'Choice',
      },
      newField: 'Field {number}',
      addField: 'Add field',
      removeField: 'Remove field',
      required: 'Required',
      options: 'Choices, one per line',
      variables: 'Inputs',
      noVariables: 'No inputs yet. Inputs are numbers people set, for calculations.',
      variableName: 'Input name',
      variableType: 'Type',
      variableTypes: {
        number: 'Number',
        choice: 'Choice',
        toggle: 'On or off',
      },
      newVariable: 'Input {number}',
      addVariable: 'Add input',
      removeVariable: 'Remove {name}',
      initial: 'Starts at',
      min: 'Lowest',
      max: 'Highest',
      initialOn: 'Starts on',
      choiceOptions: 'Choices',
      choiceOptionsHint: 'One per line, as “Label = number”',
    },
    issueList: {
      title: {
        one: 'This app has 1 problem',
        other: 'This app has {count} problems',
      },
      app: 'The app',
      line: '{place}: {message}',
    },
    /** What each validation issue code means, in the person's words (the validator's messages are for the model). */
    issues: {
      wrong_type: 'This isn’t the right kind of value.',
      required: 'This is needed.',
      unknown_property: 'This setting isn’t one this block has.',
      schema_version: 'This app was made for another version.',
      unknown_kind: 'This isn’t a kind of app.',
      unknown_block_type: 'This isn’t a kind of block.',
      too_long: 'This is too long.',
      too_many: 'There are too many of these.',
      too_few: 'There need to be more of these.',
      not_allowed: 'This choice isn’t allowed here.',
      out_of_range: 'This number is out of range.',
      invalid_id: 'This name can only use letters, digits, “_” and “-”.',
      duplicate_id: 'Two things have the same name.',
      unknown_collection: 'Choose a collection that exists.',
      unknown_field: 'Choose a field of the collection.',
      wrong_field_type: 'This field’s type doesn’t work here.',
      missing_required_field: 'A required field of the collection is missing.',
      unknown_variable: 'Use inputs that exist.',
      expression: 'This calculation can’t be worked out.',
      too_deep: 'Blocks are nested too deeply.',
      unsafe_url: 'Use an https address.',
    },
    json: {
      label: 'App as JSON',
      description: 'Edit, then Apply. Nothing changes until it’s a valid app.',
      apply: 'Apply',
      revert: 'Revert',
      applied: 'Applied',
      notJson: 'That isn’t valid JSON. Check the brackets, quotes and commas.',
      invalid: 'That isn’t a valid app yet.',
    },
  },
  /** AppCard: an app a reply made or changed. */
  appCard: {
    action: { created: 'Created', updated: 'Updated' },
    label: { created: 'Created app {title}', updated: 'Updated app {title}' },
    untitled: 'Untitled app',
    open: 'Open',
  },
  /** AppTile: one app in a gallery. */
  appTile: {
    untitled: 'Untitled app',
    code: 'Runs code',
    shared: 'Shared by link',
    actions: 'Actions for {title}',
  },
  /** VersionList: the versions of a thing. */
  versionList: {
    version: 'Version {version}',
    current: 'Current',
    author: { user: 'You', assistant: 'The assistant' },
    meta: '{author} · {time}',
    restoredFrom: 'Restored from version {version}',
    restore: 'Restore',
  },
  /** ShareDialog: who can open the thing. */
  shareDialog: {
    title: 'Share',
    create: 'Create link',
    update: 'Update link',
    revoke: 'Stop sharing',
    link: 'Link',
    copied: 'Link copied',
    loading: 'Loading the link',
  },
  /** SidePanel: closing the panel. */
  sidePanel: {
    close: 'Close panel',
  },
  /** AppCodeFrame: a code app in its sandbox (the frame's own words are SandboxFrame's). */
  appCodeFrame: {
    /** A build without a user-content origin (APPS_ORIGIN): code apps cannot run in it. */
    unavailable: 'Apps that run their own code aren’t set up in this app yet.',
  },
  /** SandboxFrame: sandboxed content (a code app, a plugin) starting, stopped, or unable to run in this build. */
  sandboxFrame: {
    /** The region around the frame while it starts. */
    starting: 'Starting {name}…',
    stoppedTitle: '{name} stopped',
    /** The runtime never answered. */
    timeout: 'It didn’t start. Check your connection, then try again.',
    /** The content tried to go somewhere else. */
    navigated: 'It tried to leave its page, so it was closed.',
    retry: 'Try again',
    unavailableTitle: '{name} can’t run here',
    /** A build without a user-content origin (APPS_ORIGIN): nothing sandboxed can run in it. */
    unavailable: 'Sandboxed content isn’t set up in this app yet.',
  },
  /** SecretReveal: the warning that a secret is shown once. */
  secretReveal: {
    title: 'Copy it now',
    warning: 'You won’t be able to see it again. If you lose it, make a new one.',
    /** Announced after a copy. The label is the secret's name ("API key"). */
    copied: '{label} copied',
  },
  /** SecretDialog: the one button. */
  secretDialog: {
    done: 'Done',
  },
  /** CheckboxGroup: the required note and each group's select-all button. */
  checkboxGroup: {
    required: '(required)',
    selectGroup: 'Select all {group}',
    clearGroup: 'Clear {group}',
  },
  /** ScopeItem: the badge of a permission that reaches private content. */
  scopeItem: {
    sensitive: 'Sensitive',
  },
  /** ConsentHeader: who publishes it, and whether that was checked. Names are data. */
  consentHeader: {
    publisher: 'By {publisher}',
    verified: 'Verified',
    unverified: 'Unverified publisher',
    site: 'Visit {publisher}’s site',
  },
  /** ConsentPanel: the line above the permissions. */
  consentPanel: {
    intro: '{name} will be able to:',
    scopesLabel: 'What {name} can do',
    nothing: 'Nothing beyond its own settings.',
  },
  /** ConsentDialog: its title and buttons. */
  consentDialog: {
    title: 'Allow {name}?',
    allow: 'Allow',
    cancel: 'Cancel',
  },
  /** ParamTable: its column headings and the words in its cells. */
  paramTable: {
    name: 'Name',
    location: 'In',
    type: 'Type',
    description: 'Description',
    required: 'Required',
    optional: 'Optional',
    locations: { path: 'Path', query: 'Query', header: 'Header' },
  },
  /** SchemaView: the words around field types. Values are data. */
  schemaView: {
    required: 'Required',
    oneOf: 'One of: {values}',
    each: 'Each item:',
    deeper: 'More fields below this level.',
  },
  /** EndpointDetail: its part headings and access badge. */
  endpointDetail: {
    parameters: 'Parameters',
    noParameters: 'No parameters.',
    requestBody: 'Request body',
    response: 'Response',
    examples: 'Examples',
    signedIn: 'Needs a token',
    anonymous: 'No token needed',
  },
  /** ApiReference: the index's search, list and count. */
  apiReference: {
    filters: 'Find an endpoint',
    search: 'Search endpoints',
    searchPlaceholder: 'Search by path or name',
    endpoints: 'Endpoints',
    noMatch: 'No endpoint matches your search.',
    count: { one: '1 endpoint', other: '{count} endpoints' },
  },
  /** ReferenceEntry: the details toggle. Names are data. */
  referenceEntry: {
    show: 'Show details of {name}',
    hide: 'Hide details of {name}',
  },
  /** HttpMessageView: its parts. */
  httpMessageView: {
    status: 'Status {status}',
    headers: 'Headers',
    noBody: 'No body.',
  },
  /** HttpExchange: its tabs and the outcome line. */
  httpExchange: {
    request: 'Request',
    response: 'Response',
    answered: 'Answered {status}.',
    answeredIn: 'Answered {status} in {ms} ms.',
    noAnswer: 'No answer.',
    noResponseTitle: 'Nothing came back',
    noResponse: 'The endpoint didn’t answer.',
  },
  /** PluginFrame: a build that cannot run plugins. */
  pluginFrame: {
    unavailable: 'Plugins aren’t set up in this app yet.',
  },
  /** UpdateStatus: where an app update stands, and its one next step. */
  updateStatus: {
    idle: 'You’re on version {version}.',
    checking: 'Checking for updates…',
    upToDate: 'You’re on the latest version ({version}).',
    downloading: 'Downloading version {version}…',
    progress: 'Download progress',
    ready: 'Version {version} is ready. Restart {appName} to finish updating.',
    installing: 'Installing version {version}…',
    failed: 'Couldn’t check for updates. Check your connection and try again.',
    unavailable: 'Updates aren’t set up for this version of {appName}.',
    check: 'Check for updates',
    restart: 'Restart to update',
  },
  /**
   * The library's copy behaviour (CopyButton, CopyField; CodeBlock and MessageActions say what they copied): the
   * button's word, its name for a moment after a copy or a failure, and what is announced.
   */
  copy: {
    copy: 'Copy',
    copied: 'Copied',
    failedShort: 'Couldn’t copy',
    failed: 'Couldn’t copy. Select it and copy it yourself.',
  },
  /** TokenValue: its CopyButton's name. A value is data (`--color-accent`, a hex), shown as it is. */
  tokenValue: {
    copy: 'Copy {value}',
  },
  /** ContrastBadge: the verdict in words (beside its icon); figures are formatted in the catalog's locale. */
  contrastBadge: {
    pass: 'Passes {ratio}:1, min {min}:1',
    fail: 'Fails {ratio}:1, needs {min}:1',
  },
  /** ContrastList: one pair. Role names are data. */
  contrastList: {
    pair: '{fg} on {bg}',
  },
  /** ColorSample: the contrast summary under the swatch. */
  colorSample: {
    values: '{scheme} values',
    tightest: {
      one: 'Tightest of {count} checked pair: {pair}',
      other: 'Tightest of {count} checked pairs: {pair}',
    },
    failing: {
      one: '{failing} of {count} checked pair fails. Worst: {pair}',
      other: '{failing} of {count} checked pairs fail. Worst: {pair}',
    },
    unchecked: 'No contrast pair: never under text.',
    show: {
      one: 'Show the pair',
      other: 'Show all {count} pairs',
    },
    hide: 'Hide the pairs',
    pairs: 'Contrast pairs, {scheme}',
  },
  /** ActionBar: the More menu's default name. */
  actionBar: {
    more: 'More actions',
  },
  /** MetaLine: the separator between facts (decorative). */
  metaLine: {
    separator: '·',
  },
  /** PermissionControl: what an assistant may do with a tool. */
  permission: {
    allow: 'Allow',
    ask: 'Ask',
    deny: 'Never',
  },
  /** ToolPermissionList. */
  toolPermission: {
    readOnly: 'Read-only',
    permissionFor: 'Permission for {tool}',
    groupLabel: '{group} tools',
  },
  /** MemoryList. */
  memoryList: {
    edit: 'Edit memory: {excerpt}',
    forget: 'Forget memory: {excerpt}',
    updated: 'Updated',
    source: 'From {source}',
    actions: 'Actions for this memory',
  },
  /** FileStatusList. */
  fileStatusList: {
    actions: 'Actions for {name}',
  },
  /** StepList: each step's state in words. */
  steps: {
    status: {
      pending: 'Not started',
      running: 'In progress',
      done: 'Done',
      failed: 'Failed',
      skipped: 'Skipped',
    },
  },
  /** ToggleGroupList: an item's label or help as given (data or catalog text). */
  toggleGroupList: {
    item: '{label}',
  },
  /** ColumnPanel: the name of its scrolling body. */
  columnPanel: {
    body: '{title}, content',
  },
  /** RunCard: a background run's state in words and its facts. */
  run: {
    status: {
      queued: 'Queued',
      running: 'Running',
      succeeded: 'Done',
      failed: 'Failed',
      cancelled: 'Cancelled',
    },
    created: 'Started',
    finished: 'Finished',
    step: 'Now: {step}',
  },
  /** UnreadDot: what the dot means when nothing else says it. */
  unreadDot: {
    label: 'New',
  },
  /** Help parts (packages/ui/src/Help): the search, the lists, an article's head, diagnostics, feedback and release notes. */
  help: {
    search: {
      label: 'Search help',
      placeholder: 'Ask a question or name a feature',
      results: {
        one: '{count} article',
        other: '{count} articles',
      },
      none: 'Nothing matches “{query}”. Try fewer words, or browse the topics below.',
      resultsLabel: 'Articles matching “{query}”',
    },
    categories: {
      count: {
        one: '{count} article',
        other: '{count} articles',
      },
    },
    article: {
      updated: 'Updated',
      related: 'Related articles',
    },
    diagnostics: {
      noErrors: 'No recent errors.',
      errorsTitle: 'Recent errors',
      show: 'Show exactly what is sent',
      hide: 'Hide what is sent',
      payloadLabel: 'The report as it is sent',
    },
    feedback: {
      category: 'What is it about?',
      message: 'Your message',
      messageDescription: 'What happened, or what would make it better? Leave out passwords and other secrets.',
      includeDiagnostics: 'Include diagnostics',
      includeDiagnosticsDescription: 'App version, device and recent errors. Nothing from your conversations.',
      submit: 'Send feedback',
      sending: 'Sending…',
      categoryRequired: 'Choose what it is about',
      messageRequired: 'Write a message',
      errorTitle: 'Your feedback is missing something',
    },
    changelog: {
      markAllRead: 'Mark all as read',
      empty: 'No release notes yet.',
      released: 'Released',
    },
  },
  /** Personalisation parts (packages/ui/src/Personalize): text size and the theme cards. */
  personalize: {
    textSize: {
      sample: 'The quick brown fox jumps over the lazy dog.',
      letter: 'A',
    },
    themeCard: {
      light: 'Light',
      dark: 'Dark',
    },
  },
  /** SecretKeyField: its Copy button. */
  secretKeyField: {
    copy: 'Copy key',
  },
  /** RecoveryCodeGrid and RecoveryCodeList. */
  recoveryCodes: {
    used: '{code} (used)',
    usedShort: 'used',
    description:
      'Each code signs you in once if you lose your authenticator. Keep them somewhere safe: you won’t see them again.',
    copyAll: 'Copy all',
    copied: 'Recovery codes copied',
    download: 'Download',
    regenerate: 'New codes',
    actions: 'Recovery code actions',
  },
  /** AuthenticatorSetup: the steps, and the key for apps that cannot scan. */
  authenticatorSetup: {
    steps: 'Steps',
    install:
      'Open an authenticator app on your phone (1Password, Google Authenticator, Microsoft Authenticator, Authy…).',
    scan: 'Add an account and scan this QR code.',
    qr: 'QR code for {issuer}: {account}',
    showKey: 'Can’t scan it? Enter a key',
    hideKey: 'Hide the key',
    key: 'Set-up key',
    keyHint: 'Choose “time-based” if your app asks.',
    settings: 'Settings',
    account: 'Account',
    type: 'Type',
    typeValue: 'Time-based (TOTP)',
    digits: 'Digits',
    period: 'Every',
    periodValue: {
      one: '{count} second',
      other: '{count} seconds',
    },
  },
  /** DeviceRow and SessionList: the device in words (data names: "Chrome 141", "macOS"). */
  deviceRow: {
    title: '{client} on {os}',
    unknown: 'Unknown device',
    app: {
      web: 'Web',
      desktop: 'Desktop app',
      android: 'Android app',
      ios: 'iOS app',
      other: 'Other app',
    },
    location: '{city}, {country}',
    unknownLocation: 'Location unknown',
    active: 'Active',
    activeNow: 'Active now',
    current: 'This device',
    signOut: 'Sign out',
  },
  sessionList: {
    signOutOthers: 'Sign out of all other sessions',
    actions: 'Session actions',
  },
  /** LoginEventRow and LoginEventList. */
  loginEvent: {
    result: {
      success: 'Signed in',
      failed: 'Wrong password or code',
      blocked: 'Blocked',
      'second-factor': 'Second step not finished',
    },
    method: {
      password: 'Password',
      passkey: 'Passkey',
      'email-code': 'Email code',
    },
    secondFactor: {
      totp: '{method} + authenticator code',
      'recovery-code': '{method} + recovery code',
    },
    current: 'This session',
    report: 'This wasn’t me',
    empty: 'No sign-ins yet.',
  },
  /** PasskeyRow and PasskeyList. */
  passkeyRow: {
    synced: 'Synced',
    added: 'Added',
    lastUsed: 'Last used',
    neverUsed: 'Never used',
    rename: 'Rename {name}',
    remove: 'Remove {name}',
    actions: 'Actions for {name}',
  },
  passkeyList: {
    add: 'Add a passkey',
    empty: 'No passkeys yet.',
  },
  /** ReauthDialog. */
  reauthDialog: {
    title: 'Confirm it’s you',
    description: 'For your security, confirm it’s you before you continue.',
    method: 'Confirm with',
    methods: {
      password: 'Password',
      passkey: 'Passkey',
      totp: 'Authenticator',
    },
    password: 'Your password',
    passwordRequired: 'Enter your password',
    code: 'Code from your authenticator app',
    codeIncomplete: 'Enter the 6-digit code from your app',
    passkey: 'Your device will ask you to confirm with your passkey: your fingerprint, face or screen lock.',
    confirm: 'Confirm',
    usePasskey: 'Use passkey',
    failedTitle: 'That didn’t work',
  },
  /** CaptchaSlot. */
  captchaSlot: {
    label: 'Human check',
  },
  consentCategoryRow: {
    alwaysOn: 'Always on',
  },
  consentPreferences: {
    actions: 'Your privacy choices',
    rejectAll: 'Reject all',
    acceptAll: 'Accept all',
    save: 'Save choices',
  },
  consentBanner: {
    actions: 'Your choice',
    rejectAll: 'Reject all',
    acceptAll: 'Accept all',
    customise: 'Customise',
  },
  exportRequest: {
    title: 'Export of {date}',
    status: {
      preparing: 'Preparing',
      ready: 'Ready to download',
      expired: 'Expired',
      failed: 'Failed',
    },
    expires: 'Link expires',
    expiredOn: 'Expired',
    download: 'Download',
  },
  deletionChecklist: {
    deleted: 'What is deleted',
    retained: 'What we keep, and why',
  },
  deletionConfirmForm: {
    password: 'Password',
    passwordHint: 'Enter your password to confirm it’s you.',
    passwordMissing: 'Enter your password.',
    phraseLabel: 'Type “{phrase}” to confirm',
    phraseMismatch: 'Type “{phrase}” exactly as shown.',
  },
  legalDocument: {
    details: 'Document details',
    version: 'Version {version}',
    effective: 'Effective {date}',
  },
  acceptTerms: {
    documents: 'Updated documents',
    version: 'Version {version}, effective {date}',
    read: 'Read',
    accept: 'Accept and continue',
  },
  termsAgreement: {
    links: 'Legal documents',
  },
  /** SafetyGate, BlurredContent, WithheldNotice and SafetyBanner (packages/ui/src/Moderation). */
  safety: {
    warn: {
      title: 'This reply may be inaccurate or harmful',
      description: 'It was flagged by an automatic check. Read it with care.',
    },
    blur: {
      notice: 'Hidden: this reply may be sensitive',
      description: 'It was flagged by an automatic check.',
    },
    withheld: {
      title: 'This reply was withheld',
      description: 'It may have broken the content policy, so it isn’t shown.',
    },
    reveal: 'Show anyway',
    hide: 'Hide again',
    flaggedFor: 'Flagged for',
  },
  /** BlockedNotice. */
  blocked: {
    label: 'Message from a blocked person',
    show: 'Show',
    hide: 'Hide',
  },
  /** The moderation parts (packages/ui/src/Moderation). */
  moderation: {
    detailsLabel: 'Details',
    detailsHint: 'What happened? Include anything that helps us review it.',
    detailsRequired: 'Say what is wrong',
    detailsTooLong: 'Keep it under {max} characters',
    reasonRequired: 'Choose a reason',
    reasonLabel: 'Why are you reporting this?',
    submit: 'Report',
    done: 'Done',
    unblock: 'Unblock',
    blockedAt: 'Blocked',
    reportedAt: 'Reported',
    reportStatus: {
      received: 'Received',
      reviewing: 'Under review',
      actioned: 'Action taken',
      dismissed: 'Closed',
    },
    severity: {
      low: 'Low',
      medium: 'Medium',
      high: 'High',
      critical: 'Critical',
    },
    age: {
      due: 'Due {when}',
      overdue: 'Overdue: due {when}',
      closed: 'Reported {when}',
    },
    queue: {
      case: 'Case',
      severity: 'Severity',
      reasons: 'Reasons',
      reports: 'Reports',
      status: 'Status',
      age: 'Review by',
      open: 'Open case: {title}',
      select: 'Select {title}',
      selected: {
        one: '{count} selected',
        other: '{count} selected',
      },
      bulk: 'Actions for the selected cases',
      about: 'About {name}',
    },
    case: {
      actions: 'Actions for this case',
      properties: 'Case details',
      reported: 'Reported content',
      context: 'Conversation',
      contextEmpty: 'No messages around it.',
      reports: 'Reports',
      reportsCount: {
        one: '{count} report',
        other: '{count} reports',
      },
      actionsTaken: 'Actions taken',
      actionsNone: 'No action yet.',
      history: 'Earlier about this person',
      historyNone: 'Nothing earlier.',
      reportedBadge: 'Reported',
    },
  },
  /** The reach kit (packages/ui/src/Reach): soft asks, the notification matrix, the share picker. */
  reach: {
    softAsk: {
      benefits: 'What you get',
    },
    pushSoftAsk: {
      title: 'Get notified when you’re away',
      description: 'Hear about mentions, direct messages and replies even when {appName} isn’t open.',
      benefits: {
        mentions: 'Mentions and direct messages, as they happen',
        control: 'You choose which kinds, in Notification preferences',
        off: 'Turn them off any time in Settings',
      },
      note: 'Your browser asks for permission next.',
      accept: 'Turn on notifications',
      dismiss: 'Not now',
      blocked: 'Notifications are blocked for this site. Allow them in your browser’s site settings, then try again.',
    },
    matrix: {
      kind: 'Notification',
      toggle: '{channel} for {kind}',
      saving: 'Saving',
      unavailable: 'Not available',
    },
    share: {
      preview: 'What you’re sharing',
      link: 'Link',
      files: { one: '{count} file', other: '{count} files' },
      skipped: {
        one: '{count} more file left out (too many or too large)',
        other: '{count} more files left out (too many or too large)',
      },
      destinations: 'Where to share it',
    },
  },
  /** The coding workspace (packages/ui/src/Code): editor, diffs, terminal, trees, workspace chrome, agent part cards. */
  code: {
    /** CodeEditor, CodePane, the language names. */
    editor: {
      /** Language names (the registry's built-ins; a registered language brings its own). */
      language: {
        typescript: 'TypeScript',
        tsx: 'TypeScript (JSX)',
        javascript: 'JavaScript',
        jsx: 'JavaScript (JSX)',
        json: 'JSON',
        css: 'CSS',
        html: 'HTML',
        markdown: 'Markdown',
        python: 'Python',
        rust: 'Rust',
        go: 'Go',
        plain: 'Plain text',
      },
      loading: 'Loading the editor…',
      loadFailed: 'The editor could not load.',
      retry: 'Try again',
      readOnly: 'Read-only',
      /** CodeMirror's own words (its phrases), in the catalog's language. */
      phrases: {
        find: 'Find',
        replace: 'Replace',
        next: 'Next',
        previous: 'Previous',
        all: 'All',
        matchCase: 'Match case',
        regexp: 'Regular expression',
        byWord: 'Whole word',
        replaceOne: 'Replace',
        replaceAll: 'Replace all',
        close: 'Close',
        currentMatch: 'Current match',
        onLine: 'on line',
        replacedOne: 'Replaced the match on line $',
        replacedMany: 'Replaced $ matches',
        goToLine: 'Go to line',
        go: 'Go',
        completions: 'Completions',
        diagnostics: 'Problems',
        noDiagnostics: 'No problems',
        foldedCode: 'Folded code',
        unfold: 'Unfold',
        foldLine: 'Fold',
        unfoldLine: 'Unfold',
        foldedLines: 'Folded lines',
        unfoldedLines: 'Unfolded lines',
        to: 'to',
        controlCharacter: 'Control character',
        selectionDeleted: 'Selection deleted',
      },
    },
    /** DiffView, DiffHunks, HunkActions, DiffStat. */
    diff: {
      layout: 'Diff layout',
      split: 'Side by side',
      unified: 'Unified',
      original: 'Original',
      modified: 'Changed',
      /** A hunk in a button's name ("Accept lines 12–17"). */
      hunkRange: { one: 'line {start}', other: 'lines {start}–{end}' },
      /** A hunk's heading in DiffHunks. */
      hunkHeading: { one: 'Line {start}', other: 'Lines {start}–{end}' },
      /** One side of a split diff, for assistive technology ("Original: Changes to src/math.ts"). */
      sideLabel: '{side}: {label}',
      accept: 'Accept',
      reject: 'Reject',
      decision: {
        pending: 'Waiting for review',
        accepted: 'Accepted',
        rejected: 'Rejected',
      },
      added: { one: '{count} line added', other: '{count} lines added' },
      removed: { one: '{count} removed', other: '{count} removed' },
      lineAdded: 'Added',
      lineRemoved: 'Removed',
      showMore: { one: 'Show {count} more line', other: 'Show {count} more lines' },
      showLess: 'Show fewer lines',
      noChanges: 'No changes',
      unchangedLines: '$ unchanged lines',
      revertChunk: 'Revert this change',
      /** The note a hunk's Reject opens (HunkActions' `askNote`, the phone's hunk card): told to the agent with it. */
      rejectNote: {
        label: 'Note for the agent (optional)',
        description: 'Why you reject it, or what you want instead. Enter rejects; Escape goes back.',
        cancel: 'Cancel',
      },
    },
    /** Terminal, OutputLog. */
    terminal: {
      loadFailed: 'The terminal could not start.',
      copied: 'Selection copied',
      copyFailed: 'Could not copy the selection',
      tooMuchOutput: 'Too much output to read line by line. Move into the terminal to read it.',
      output: {
        copy: 'Copy output',
        copied: 'Output copied',
        copyFailed: 'Could not copy the output',
        empty: 'No output yet',
        showAll: {
          one: 'Show all {count} line',
          other: 'Show all {count} lines',
        },
        showLast: {
          one: 'Show the last line only',
          other: 'Show the last {count} lines only',
        },
        hidden: {
          one: '{count} earlier line hidden',
          other: '{count} earlier lines hidden',
        },
      },
    },
    /** VirtualTree, FileTree, GitStatusBadge, SearchResults, ProblemsList, SeverityMark, TestResults. */
    tree: {
      /** VirtualTree: the row under a parent whose children are still loading. */
      loading: 'Loading…',
      /** GitStatusBadge: each state's letter (git's own) and its name. */
      gitLetter: {
        modified: 'M',
        added: 'A',
        deleted: 'D',
        renamed: 'R',
        copied: 'C',
        untracked: 'U',
        conflicted: '!',
      },
      git: {
        unmodified: 'Unchanged',
        modified: 'Modified',
        added: 'Added',
        deleted: 'Deleted',
        renamed: 'Renamed',
        copied: 'Copied',
        untracked: 'Untracked',
        ignored: 'Ignored',
        conflicted: 'Conflicted',
      },
      /** SeverityMark. */
      severity: {
        error: 'Error',
        warning: 'Warning',
        info: 'Info',
        hint: 'Hint',
      },
      /** FileTree. */
      file: {
        menu: 'Actions for {name}',
        renameLabel: 'New name for {name}',
        renameEmpty: 'Enter a name.',
        renameSlash: 'A name can’t contain “/”.',
        newFileLabel: 'Name of the new file in {folder}',
        newFolderLabel: 'Name of the new folder in {folder}',
        root: 'the project',
        outsideRoot: 'Links outside the project',
      },
      /** SearchResults. */
      search: {
        matches: {
          one: '{count} match',
          other: '{count} matches',
        },
        line: 'Line {line}',
        truncated: 'Only the first {count} matches are shown. Narrow the search to see the rest.',
      },
      /** ProblemsList. */
      problems: {
        count: {
          one: '{count} problem',
          other: '{count} problems',
        },
        location: 'Line {line}, column {column}',
        /** The visible, terse location (the full `location` is read instead). */
        locationShort: '[Ln {line}, Col {column}]',
      },
      /** TestResults and TestSummaryLine. */
      tests: {
        status: {
          running: 'Running',
          passed: 'Passed',
          failed: 'Failed',
          error: 'Error',
          cancelled: 'Cancelled',
          timed_out: 'Timed out',
        },
        caseStatus: {
          passed: 'Passed',
          failed: 'Failed',
          skipped: 'Skipped',
          todo: 'To do',
        },
        passed: '{count} passed',
        failed: '{count} failed',
        skipped: '{count} skipped',
        summary: 'Test summary',
        location: '{path}, line {line}',
        noFailures: 'No failures.',
      },
    },
    /** EditorTabs, PanelTabs, StatusBar, PermissionModeBadge. */
    chrome: {
      /** EditorTabs. */
      tabs: {
        unsaved: ', unsaved changes',
        closeHint: 'Press Delete to close',
        openEditors: 'Open editors',
        menuItem: '{title}',
        menuItemUnsaved: '{title} (unsaved)',
      },
      /** PanelTabs. */
      panel: {
        actions: 'Panel actions',
      },
      /** StatusBar's built-in items. */
      status: {
        branch: 'Branch: {branch}',
        noBranch: 'No branch',
        errors: { one: '{count} error', other: '{count} errors' },
        warnings: { one: '{count} warning', other: '{count} warnings' },
        problems: '{errors}, {warnings}',
        errorsIcon: 'Errors',
        warningsIcon: 'Warnings',
        cursor: 'Ln {line}, Col {column}',
        cursorSelected: 'Ln {line}, Col {column} ({selected} selected)',
        cursorDescription: 'Line {line}, column {column}',
        cursorDescriptionSelected: {
          one: 'Line {line}, column {column}, {selected} character selected',
          other: 'Line {line}, column {column}, {selected} characters selected',
        },
        language: 'Language: {language}',
        mode: 'Permission mode: {mode}',
      },
      /** PermissionModeBadge: an agent session's permission mode. */
      mode: {
        ask: 'Ask before changes',
        acceptEdits: 'Accept edits',
        plan: 'Plan only',
        auto: 'Auto (reviewed)',
        bypass: 'Bypass permissions',
      },
    },
    /** PartCard and the agent part cards, AgentPartView. */
    parts: {
      /** A card's group name: "Edit: src/math.ts". */
      cardName: '{kind}: {subject}',
      actions: 'Actions for {name}',
      kind: {
        plan: 'Plan',
        file_edit: 'Edit',
        command: 'Command',
        permission_request: 'Permission',
        test_run: 'Tests',
        question: 'Question',
        checkpoint: 'Checkpoint',
      },
      plan: {
        progress: '{done} of {total} done',
        complete: 'Done',
        list: 'Plan',
      },
      fileEdit: {
        action: { create: 'New file', modify: 'Modified', delete: 'Deleted' },
        status: {
          pending: 'Waiting for your review',
          applied: 'Applied',
          partial: 'Partly applied',
          rejected: 'Rejected',
        },
        hunks: 'Changes to {path}',
        acceptAll: 'Accept all',
        rejectAll: 'Reject all',
        review: 'Review',
      },
      command: {
        status: {
          pending: 'Waiting for permission',
          running: 'Running',
          succeeded: 'Succeeded',
          failed: 'Failed',
          cancelled: 'Stopped',
          timed_out: 'Timed out',
          denied: 'Denied',
        },
        cwd: 'In {cwd}',
        exitCode: 'Exit code {code}',
        output: 'Output of {command}',
        stop: 'Stop',
      },
      permission: {
        question: {
          edit: 'The agent wants to change files',
          execute: 'The agent wants to run a command',
          vcs: 'The agent wants to change the repository',
        },
        status: { pending: 'Needs your answer', allowed: 'Allowed', denied: 'Denied', expired: 'Expired' },
        expired: 'This request expired',
        plan: {
          question: 'The agent wants to carry out this plan',
          label: 'The plan',
          decision: { allow_once: 'Approve plan', deny: 'Keep planning' },
          answered: { allow_once: 'Plan approved', deny: 'Kept planning' },
        },
        decision: {
          allow_once: 'Allow once',
          allow_session: 'Allow for this session ({rule})',
          deny: 'Deny',
        },
        answered: {
          allow_once: 'You allowed it once',
          allow_session: 'You allowed it for this session ({rule})',
          deny: 'You denied it',
        },
        tool: 'Tool {tool}',
        cwd: 'In {cwd}',
        announce: 'The agent asks for permission: {question}',
        reason: 'Reviewer’s reason: {reason}',
      },
      testRun: {
        status: {
          running: 'Running',
          passed: 'Passed',
          failed: 'Failed',
          error: 'Could not run',
          cancelled: 'Stopped',
          timed_out: 'Timed out',
        },
        failures: 'Failing tests',
      },
      checkpoint: {
        status: { saved: 'Saved', restored: 'Restored' },
        files: { one: '{count} file', other: '{count} files' },
        created: 'Saved',
        restoredAt: 'Restored',
        fileList: 'Files in this checkpoint',
        showFiles: 'Show the files',
        hideFiles: 'Hide the files',
        restore: 'Restore',
        confirmTitle: 'Restore this checkpoint?',
        confirmDescription:
          'Its files go back to how they were when it was saved. Changes made to them since then are lost.',
        confirmLabel: 'Restore',
      },
      question: {
        status: { pending: 'Waiting for your answer', answered: 'Answered', dismissed: 'Dismissed' },
        askedBy: 'Asked by {title}',
        answer: 'Your answer: {answer}',
        choices: 'Choices',
        other: 'Or answer in your own words',
        yourAnswer: 'Your answer',
        send: 'Send answer',
        save: 'Save answer',
        sendAll: 'Send all answers',
        savedStatus: 'Answer saved',
        saved: 'Your answer: {answer}. It goes with your other answers.',
        change: 'Change',
        groupHint: 'Question {index} of {count}. Answer each one; the last answer sends them all together.',
      },
    },
  },
  /**
   * The coding workspace's frame and panels (packages/ui/src/Code, Wave 5C): WorkspaceLayout, ChatTranscript (packages/chat-ui), AgentComposer,
   * PermissionModeSelect, ChangesList, CommitBox, BranchSwitcher, SearchQueryBar.
   */
  codeWorkspace: {
    layout: {
      sidebar: 'Resize the side bar',
      assistant: 'Resize the assistant',
      panel: 'Resize the panel',
    },
    composer: {
      mode: 'Permission mode',
    },
    changes: {
      empty: 'No changes',
      renamed: 'Renamed from {path}',
    },
    commit: {
      label: 'Commit message',
      submit: 'Commit',
      files: { one: '{count} file to commit', other: '{count} files to commit' },
      nothing: 'Nothing to commit',
      needsMessage: 'Write a message to commit.',
      hooksSkipped:
        'Git hooks are skipped: a hook runs code from the repository. The project’s settings can turn them on.',
      hooksRun: 'The repository’s git hooks run on commit.',
    },
    branch: {
      label: 'Branch',
      none: 'No branch',
      create: 'New branch',
    },
    search: {
      label: 'Search in files',
      caseSensitive: 'Match case',
      regex: 'Regular expression',
      include: 'Files to include',
      includeHint: 'A pattern, like src/** (empty: every file)',
      submit: 'Search',
    },
  },
  richText: {
    /** While the editor's code loads, and while a document is read into it. */
    loading: 'Opening the editor…',
    /** The value could not be read as rich text: the source view opens instead. */
    parseFailed: 'This couldn’t be opened as rich text, so it is shown as its source.',
    toolbar: 'Formatting',
    /** Announced when Alt+F10 is pressed with no toolbar. */
    focusToolbar: 'Move to the toolbar',
    view: {
      /** Names the switch between the rich text and its source. */
      label: 'Editor view',
      rich: 'Rich text',
    },
    /** The source view's name per format. */
    format: {
      markdown: 'Markdown',
      html: 'HTML',
    },
    group: {
      text: 'Text style',
      blocks: 'Blocks',
      insert: 'Insert',
      table: 'Table',
      history: 'History',
    },
    item: {
      paragraph: 'Text',
      bold: 'Bold',
      italic: 'Italic',
      strike: 'Strikethrough',
      code: 'Inline code',
      link: 'Link',
      heading1: 'Heading 1',
      heading2: 'Heading 2',
      heading3: 'Heading 3',
      bulletList: 'Bulleted list',
      orderedList: 'Numbered list',
      taskList: 'Checklist',
      blockquote: 'Quote',
      codeBlock: 'Code block',
      table: 'Table',
      image: 'Image',
      horizontalRule: 'Divider',
      mathBlock: 'Math',
      hardBreak: 'Line break',
      addRow: 'Add a row below',
      addColumn: 'Add a column after',
      deleteRow: 'Delete the row',
      deleteColumn: 'Delete the column',
      deleteTable: 'Delete the table',
      undo: 'Undo',
      redo: 'Redo',
      cite: 'Cite a source',
    },
    /** Announced when a keyboard shortcut formats the selection ("Bold applied"). */
    applied: '{format} applied',
    removed: '{format} removed',
    slash: {
      /** Names the "/" list. */
      label: 'Blocks',
      empty: 'No block matches',
      count: { one: '{count} block', other: '{count} blocks' },
      paragraph: 'Plain text',
      heading1: 'A large section heading',
      heading2: 'A medium section heading',
      heading3: 'A small section heading',
      bulletList: 'A simple bulleted list',
      orderedList: 'A list with numbers',
      taskList: 'Items to tick off',
      blockquote: 'Set a passage apart',
      codeBlock: 'Code, kept as typed',
      table: 'Rows and columns',
      image: 'Upload a picture',
      horizontalRule: 'A line between sections',
      mathBlock: 'A TeX formula on its own line',
      cite: 'A numbered reference to a web page',
    },
    link: {
      /** Names the link popover. */
      title: 'Link',
      address: 'Link address',
      apply: 'Apply',
      open: 'Open link',
      remove: 'Remove link',
      invalid: 'Enter a web or email address',
    },
    image: {
      load: 'Load image',
      loading: 'Loading image…',
      failed: 'Couldn’t load the image',
      retry: 'Try again',
      /** Names a placeholder before the image is loaded: "Image: diagram". */
      named: 'Image: {alt}',
      unnamed: 'Image',
      uploading: 'Uploading {name}…',
      uploaded: 'Image added',
      uploadFailed: 'Couldn’t upload {name}',
      rejected: '{name} can’t be added here',
      /** The hidden file input's name (the toolbar's Image opens it). */
      pick: 'Choose an image',
    },
    task: {
      /** A checklist item's checkbox: "Done: Buy milk" / "Not done: Buy milk". */
      done: 'Done: {text}',
      notDone: 'Not done: {text}',
      empty: 'empty item',
    },
    /** On markdown kept exactly as written (raw HTML, footnotes, reference links): edit it in the source view. */
    raw: 'Markdown kept as written — edit it in the source view',
    /** On a display formula block. */
    math: 'TeX',
    /** Footnote-style citations (`documents.citations`). */
    citation: {
      /** A citation's accessible name: "Source 1: Cloud pricing, 2026". */
      name: 'Source {number}: {title}',
      /** The "Cite a source" dialog. */
      title: 'Cite a source',
      description: 'A numbered reference to the source goes in at the cursor; the sources are listed at the end.',
      sourceTitle: 'Title',
      titleRequired: 'Enter the source’s title',
      url: 'Web address',
      submit: 'Cite',
      invalidUrl: 'Enter a web address (https://…)',
      /** Announced after a citation goes in. */
      inserted: 'Source {number} cited',
      /** An exported document's list of its citations. */
      sources: 'Sources',
    },
  },
  /** TonePicker: each tone's name (say what the brand's tone looks like; rename after a rebrand that changes hues). */
  tonePicker: {
    tones: {
      accent: 'Accent',
      success: 'Green',
      warning: 'Yellow',
      danger: 'Red',
      neutral: 'Grey',
    },
  },
  /** WhenPicker: ready-made times and a date and time of one's own. */
  whenPicker: {
    presets: 'Suggested times',
    /** A ready-made time: "Tomorrow · Fri 8:00". */
    preset: '{label} · {time}',
    custom: 'Pick a date and time',
    date: 'Date',
    time: 'Time',
    incomplete: 'Enter a date and a time.',
    past: 'Pick a time in the future.',
    tooLate: 'That is too far ahead.',
  },
  /** SearchQueryField: operator chips and suggestions. */
  searchQuery: {
    filters: 'Search filters',
    /** An operator as a chip: "Sender: dana". */
    chip: '{name}: {value}',
    notChip: 'Not {name}: {value}',
    remove: 'Remove filter {filter}',
    suggestions: 'Search operators',
    noSuggestions: 'No matching operators',
    suggestionCount: {
      one: '{count} suggestion',
      other: '{count} suggestions',
    },
    issues: {
      empty_value: 'Type a value after the colon',
      invalid_value: 'Not one of its values',
      invalid_date: 'Not a date (use YYYY-MM-DD)',
      unclosed_quote: 'A quote is not closed',
    },
  },
  /** The mail kit (packages/ui/src/Mail). Names, addresses and subjects are data; these are the kit's own words. */
  mail: {
    me: 'me',
    /** Between names in a list ("Dana, Sam, me"). */
    nameSeparator: ', ',
    noSender: '(unknown sender)',
    noSubject: '(no subject)',
    /** Between a subject and its snippet on one line. */
    snippetDash: '—',
    unread: 'Unread',
    unreadCount: '{count} unread',
    draft: 'Draft',
    /** After a thread's names: how many messages it has. */
    messageCount: '({count})',
    marks: {
      starred: 'Starred',
      important: 'Important',
      attachment: 'Has attachments',
      invite: 'Has an invitation',
      muted: 'Muted',
      snoozedUntil: 'Snoozed until {time}',
      followUpAt: 'Follow up {time}',
      scheduledAt: 'Scheduled to send {time}',
    },
    label: {
      remove: 'Remove label {name}',
    },
    list: {
      errorTitle: 'Couldn’t load this mailbox',
    },
    actions: {
      archive: 'Archive',
      trash: 'Delete',
      spam: 'Report spam',
      markRead: 'Mark as read',
      markUnread: 'Mark as unread',
      star: 'Star',
      more: 'More actions',
    },
    bulk: {
      selectAll: 'Select all',
      selected: '{count} selected',
      actions: 'Actions on the selected conversations',
    },
    roles: {
      inbox: 'Inbox',
      snoozed: 'Snoozed',
      sent: 'Sent',
      scheduled: 'Scheduled',
      drafts: 'Drafts',
      archive: 'Archive',
      all: 'All mail',
      spam: 'Spam',
      trash: 'Trash',
    },
    categories: {
      label: 'Inbox categories',
      primary: 'Primary',
      updates: 'Updates',
      promotions: 'Promotions',
      social: 'Social',
      forums: 'Forums',
    },
    /** Provider names (words, never logos). */
    providers: {
      gmail: 'Google',
      microsoft: 'Microsoft',
      imap: 'IMAP',
    },
    nav: {
      /** An account in the mailbox tree: "Work · robin@acme.example". */
      account: '{label} · {email}',
      savedSearches: 'Saved searches',
      total: '{count} in total',
    },
    header: {
      from: 'From',
      to: 'To',
      cc: 'Cc',
      bcc: 'Bcc',
      replyTo: 'Reply to',
      date: 'Date',
      details: 'Message details',
      /** The recipients toggle: "to me, Sam Rivera". */
      toLine: 'to {names}',
      undisclosed: 'undisclosed recipients',
    },
    message: {
      /** An open message: "Message from Dana Whitfield". */
      label: 'Message from {name}',
      collapse: 'Collapse message',
    },
    thread: {
      back: 'Back to the list',
      labels: 'Labels',
      actions: 'Conversation actions',
      messages: 'Messages',
      earlier: {
        one: '{count} earlier message',
        other: '{count} earlier messages',
      },
    },
    attachments: {
      title: {
        one: '{count} attachment · {size}',
        other: '{count} attachments · {size}',
      },
      pending: 'Being checked for viruses',
      infected: 'Blocked: a virus was found',
    },
    invite: {
      method: {
        request: 'Invitation',
        cancel: 'Cancelled event',
        reply: 'Reply to your invitation',
        publish: 'Event',
      },
      /** A time range: "Oct 21, 10:00 – 11:00". */
      range: '{start} – {end}',
      organizer: 'Organizer: {name}',
      guests: '{count} invited',
      cancelled: 'Cancelled',
      sending: 'Sending your answer…',
      going: 'Going?',
      answers: {
        accepted: 'Yes',
        tentative: 'Maybe',
        declined: 'No',
      },
      answered: {
        accepted: 'You said yes',
        tentative: 'You said maybe',
        declined: 'You said no',
      },
      openCalendar: 'Open in calendar',
    },
    banner: {
      externalTitle: 'From outside your organisation',
      externalText: 'Be careful with links and attachments from {email}.',
      phishingTitle: 'This message may be a phishing attempt',
      phishingText: 'Don’t open links or attachments, and don’t reply with personal information.',
      report: 'Report phishing',
      trust: 'It’s safe',
      warnings: {
        auth_failed: 'The sender could not be verified.',
        lookalike_domain: 'The address imitates a domain you know.',
        display_name_spoof: 'The name shown does not belong to this address.',
        reply_to_mismatch: 'Replies would go to a different address.',
        first_time_sender: 'You have never exchanged mail with this sender.',
        link_mismatch: 'A link goes somewhere other than it says.',
        dangerous_attachment: 'An attachment could run code on your device.',
      },
      authLabel: 'Sender checks',
      /** One check's result: "SPF: fail". */
      authCheck: '{check}: {result}',
      checks: {
        spf: 'SPF',
        dkim: 'DKIM',
        dmarc: 'DMARC',
      },
      results: {
        pass: 'pass',
        fail: 'fail',
        softfail: 'soft fail',
        neutral: 'neutral',
        none: 'none',
        error: 'error',
      },
      remoteTitle: 'Pictures are hidden',
      remoteText: {
        one: '{count} remote picture was blocked to protect your privacy.',
        other: '{count} remote pictures were blocked to protect your privacy.',
      },
      trackers: {
        one: '{count} tracker stays blocked.',
        other: '{count} trackers stay blocked.',
      },
      showImages: 'Show pictures',
      alwaysShow: 'Always show from {email}',
    },
    compose: {
      to: 'To',
      cc: 'Cc',
      bcc: 'Bcc',
      addCc: 'Cc',
      addBcc: 'Bcc',
      recipientsPlaceholder: 'Name or address',
      contacts: 'Contacts',
      invalidAddress: 'not a valid address',
      subject: 'Subject',
      body: 'Message',
      bodyPlaceholder: 'Write your message…',
      files: 'Attachments',
      attach: 'Attach files',
      insertSignature: 'Insert a signature',
      insertTemplate: 'Insert a template',
      discard: 'Discard draft',
      send: 'Send',
      sendFailed: 'Couldn’t send',
      tools: 'Message tools',
      signature: 'Signature',
    },
    snooze: {
      trigger: 'Snooze',
      title: 'Snooze until…',
      confirm: 'Snooze',
      clear: 'Unsnooze',
    },
    schedule: {
      trigger: 'Schedule send',
      title: 'Schedule send',
      confirm: 'Schedule send',
      clear: 'Send now instead',
    },
    followUp: {
      trigger: 'Remind me',
      title: 'Remind me if nobody replies',
      confirm: 'Set reminder',
      clear: 'Remove reminder',
    },
    /** Ready-made times of the pickers. */
    when: {
      laterToday: 'Later today',
      tomorrow: 'Tomorrow',
      weekend: 'This weekend',
      nextWeek: 'Next week',
      tomorrowMorning: 'Tomorrow morning',
      tomorrowAfternoon: 'Tomorrow afternoon',
      mondayMorning: 'Monday morning',
      inDays: 'In {count} days',
    },
    undoSend: {
      title: 'Sending…',
      description: 'You can undo for {seconds} seconds.',
      undo: 'Undo',
    },
    search: {
      label: 'Search mail',
      placeholder: 'Search mail (from:, has:attachment, is:unread…)',
      saved: 'Saved searches',
      save: 'Save this search',
      /** What each operator filters, shown beside it in the suggestions and on its chip. */
      operators: {
        from: 'From',
        to: 'To',
        subject: 'Subject',
        has: 'Has',
        is: 'Is',
        label: 'Label',
        in: 'In',
        category: 'Category',
        after: 'After',
        before: 'Before',
      },
    },
    labels: {
      trigger: 'Labels',
      title: 'Label as',
      filter: 'Find a label',
      list: 'Labels',
      none: 'No label matches.',
      newLabel: 'New label',
      color: 'Colour',
      create: 'Create “{name}”',
    },
    rule: {
      name: 'Rule name',
      account: 'Account',
      everyAccount: 'Every account',
      when: 'When a message arrives',
      match: 'Match',
      matchAll: 'All conditions',
      matchAny: 'Any condition',
      then: 'Then',
      addCondition: 'Add a condition',
      addAction: 'Add an action',
      removeCondition: 'Remove condition {index}',
      removeAction: 'Remove action {index}',
      /** Each control of a row, for assistive technology: "Condition 2: field". */
      rowLabel: {
        condition: 'Condition {index}: {part}',
        action: 'Action {index}: {part}',
      },
      part: {
        field: 'field',
        test: 'test',
        value: 'value',
        sizeMb: 'size in MB',
        action: 'action',
        label: 'label',
        folder: 'folder',
        category: 'category',
        address: 'address',
      },
      fields: {
        from: 'From',
        to: 'To or Cc',
        subject: 'Subject',
        body: 'Message text',
        has_attachment: 'Attachments',
        size: 'Size',
      },
      operators: {
        contains: 'contains',
        not_contains: 'doesn’t contain',
        equals: 'is',
        domain: 'is on the domain',
        larger_than: 'larger than',
        smaller_than: 'smaller than',
      },
      actions: {
        add_label: 'Label',
        move: 'Move to',
        archive: 'Archive',
        mark_read: 'Mark as read',
        star: 'Star',
        mark_important: 'Mark as important',
        categorize: 'Categorise as',
        forward: 'Forward to',
        trash: 'Delete',
      },
      hasAttachment: 'Has attachments',
      noAttachment: 'Has no attachments',
      /** A condition in words: "From contains acme.example". */
      sentence: '{field} {test} {value}',
      sizeSentence: 'Size {test} {size}',
      /** An action with its value: "Label Clients". */
      actionWith: '{action} {value}',
      and: 'and',
      or: 'or',
      anyMessage: 'Any message',
      /** A rule in one line: "From contains acme → Label Clients". */
      summary: '{when} → {then}',
      stopProcessing: 'Stop processing more rules',
      stopProcessingHint: 'Later rules skip a message this one matched.',
      stops: 'Stops later rules',
      active: 'Active',
      lastMatched: 'Last matched',
      neverMatched: 'Never matched yet',
      actionsFor: 'Actions for {name}',
      moreFor: 'More actions for {name}',
    },
    account: {
      status: {
        authorizing: 'Waiting for sign-in',
        syncing: 'Syncing',
        connected: 'Connected',
        needs_reauth: 'Needs sign-in',
        error: 'Can’t connect',
      },
      lastSynced: 'Synced {time}',
      synced: 'Synced',
      shared: 'Shared',
      actionsFor: 'Actions for {name}',
      moreFor: 'More actions for {name}',
    },
    /** The Gmail-style shortcuts (mailShortcuts()): listed in the keyboard help. */
    shortcuts: {
      next: 'Next conversation',
      previous: 'Previous conversation',
      open: 'Open conversation',
      archive: 'Archive',
      trash: 'Delete',
      reply: 'Reply',
      replyAll: 'Reply all',
      forward: 'Forward',
      compose: 'New message',
      star: 'Star or unstar',
      select: 'Select conversation',
      search: 'Search mail',
      markRead: 'Mark as read',
      markUnread: 'Mark as unread',
      goInbox: 'Go to Inbox',
      goStarred: 'Go to Starred',
      goSent: 'Go to Sent',
      goDrafts: 'Go to Drafts',
      goSnoozed: 'Go to Snoozed',
    },
    /** HtmlMailFrame where the sandbox cannot run and no text part was given. */
    frame: {
      unavailable: 'This message can’t be shown here.',
    },
    composeWindow: {
      minimize: 'Minimise',
      restore: 'Restore',
      close: 'Close (the draft is kept)',
    },
    /** MailServerFields. */
    server: {
      host: 'Server',
      port: 'Port',
      security: 'Security',
      tls: 'TLS',
      starttls: 'STARTTLS',
    },
    /** ImapAccountForm. */
    imap: {
      email: 'Email address',
      senderName: 'Your name',
      senderNameHint: 'Shown to the people you write to.',
      username: 'Username',
      password: 'App password',
      appPasswordTitle: 'Use an app password',
      appPasswordText:
        'Create an app password in your provider’s security settings and paste it here. It is sent once, encrypted, to be stored on the server; it never stays on this device.',
      incoming: 'Incoming mail (IMAP)',
      outgoing: 'Outgoing mail (SMTP)',
    },
    /** MailProviderPicker and MailAuthorizeStep. */
    connect: {
      chooseProvider: 'Choose your provider',
      how: {
        gmail: 'Gmail and Google Workspace: sign in with Google',
        microsoft: 'Outlook and Microsoft 365: sign in with Microsoft',
        imap: 'Any other provider, with an app password',
      },
      unavailable: 'Not available in this app',
      finishSignIn: 'Finish signing in to {provider} in the window that opened, then come back here.',
      signedIn: 'Signed in to {provider}. Your mail is on its way.',
      failed: 'Couldn’t connect',
      reopen: 'Open the sign-in page again',
    },
    /** MailSnippetEditor. */
    snippet: {
      name: 'Name',
      subject: 'Subject',
      subjectHint: 'Replaces the message’s subject. Leave it empty to keep the subject.',
    },
  },
  /** The print parts (packages/ui/src/Export): the separator between a message's or a block's facts (decorative). */
  print: {
    separator: '·',
  },
  /** The spreadsheet parts (packages/ui/src/Spreadsheet). Cell text, sheet names and chart titles are data. */
  spreadsheet: {
    /** The grid's name: the sheet's name (data). */
    grid: '{name}',
    keys: 'Arrow keys move, Shift extends the selection, Enter or F2 edits, typing replaces the cell.',
    selectAll: 'Select all',
    columnHeader: 'Column {column}',
    rowHeader: 'Row {row}',
    filtered: 'filtered',
    editor: 'Edit {address}',
    formulaBar: {
      label: 'Formula bar',
      nameBox: 'Cell or range',
      formula: 'Contents of {address}',
      invalid: 'Not a cell or range',
    },
    tabs: {
      label: 'Sheets',
      add: 'Add sheet',
      actions: 'Sheet actions',
      rename: 'Rename sheet',
      remove: 'Delete sheet',
      newName: 'Sheet {count}',
      renameTitle: 'Rename sheet',
      nameLabel: 'Sheet name',
      save: 'Rename',
      removeTitle: 'Delete this sheet?',
      removeDescription: 'Its cells and charts are removed. Undo brings them back.',
      removeConfirm: 'Delete',
    },
    toolbar: {
      label: 'Sheet tools',
      groups: {
        history: 'History',
        text: 'Text style',
        align: 'Alignment',
        number: 'Number format',
        color: 'Colour',
        data: 'Data',
      },
      undo: 'Undo',
      redo: 'Redo',
      bold: 'Bold',
      italic: 'Italic',
      alignStart: 'Align to start',
      alignCenter: 'Centre',
      alignEnd: 'Align to end',
      wrap: 'Wrap text',
      formatNumber: 'Number',
      formatCurrency: 'Currency',
      formatPercent: 'Percent',
      formatDate: 'Date',
      fill: 'Fill colour',
      color: 'Text colour',
      clearFormat: 'Clear formatting',
      sortAscending: 'Sort A to Z',
      sortDescending: 'Sort Z to A',
      filter: 'Filter',
      chart: 'Chart from selection',
    },
    palette: {
      none: 'None',
      neutral: 'Neutral',
      accent: 'Accent',
      success: 'Success',
      warning: 'Warning',
      danger: 'Danger',
      /** A text-colour swatch's sample letter. */
      sample: 'A',
    },
    structure: {
      menu: 'Rows and columns',
      insertRowAbove: 'Insert row above',
      insertRowBelow: 'Insert row below',
      insertColumnBefore: 'Insert column before',
      insertColumnAfter: 'Insert column after',
      deleteRows: 'Delete selected rows',
      deleteColumns: 'Delete selected columns',
      freeze: 'Freeze rows and columns above and before the selection',
      unfreeze: 'Unfreeze',
    },
    filter: {
      title: 'Filter by {column}',
      description: 'Rows with a checked value show; the others hide.',
      all: 'Select all',
      blank: '(Blank)',
      value: '{value} ({count})',
      apply: 'Apply',
      showAll: 'Show all',
    },
    chart: {
      region: 'Charts',
      type: 'Chart type',
      bar: 'Bars',
      line: 'Lines',
      donut: 'Donut',
      remove: 'Remove chart',
      untitled: 'Chart of {range}',
    },
    status: {
      label: 'Selection',
      sum: 'Sum {value}',
      average: 'Average {value}',
      count: 'Count {value}',
    },
  },
  /** The finance kit (packages/ui/src/Finance): money, categories, budgets, goals, transactions, splits, column mapping. */
  finance: {
    money: {
      /** After an amount: its value in another currency (display-only). */
      converted: '≈ {amount}',
      convertedSpoken: 'about {amount}',
    },
    category: {
      none: 'Uncategorised',
    },
    budget: {
      spentOf: '{spent} of {limit}',
      left: '{amount} left',
      nearly: 'Nearly spent',
      over: '{amount} over',
    },
    goal: {
      saved: 'Saved',
      reached: 'Reached',
      by: 'By {date}',
    },
    recurring: {
      due: 'Due {date}',
    },
    transaction: {
      pending: 'Pending',
      split: 'Split',
      notes: 'Has notes',
      receipts: {
        one: '{count} receipt',
        other: '{count} receipts',
      },
    },
    table: {
      date: 'Date',
      payee: 'Payee',
      category: 'Category',
      account: 'Account',
      amount: 'Amount',
      empty: {
        title: 'No transactions',
        description: 'Transactions show here once there are some.',
      },
    },
    split: {
      category: 'Part {number} category',
      amount: 'Part {number} amount',
      note: 'Part {number} note',
      remove: 'Remove part {number}',
      add: 'Add a part',
      balanced: 'Fully assigned',
      left: '{amount} left to assign',
      over: '{amount} more than the total',
    },
    mapper: {
      none: 'Not in this file',
      column: 'Column {number}',
      columnNamed: 'Column {number}: {name}',
    },
  },
  /** 3D views (packages/ui/src/ThreeD): Scene3D, ModelViewer and their parts. */
  fileViewer: {
    loading: 'Loading the file…',
    retry: 'Try again',
    download: 'Download',
    openAsText: 'Open as text anyway',
    /** Names a picture, a video, an audio file, a model and a texture to assistive technology. */
    imageLabel: '{name}, picture',
    videoLabel: '{name}, video',
    audioLabel: '{name}, audio',
    modelLabel: '{name}, 3D model',
    textureLabel: '{name}, texture',
    /** A picture's size under the zoom control ("1,024 × 768 · 84 KB"). */
    figures: '{width} × {height} · {size}',
    zoom: {
      label: 'Picture size',
      fit: 'Fit',
      actual: '100%',
    },
    failed: {
      title: 'The file couldn’t be loaded',
      description: 'Something went wrong while reading it. Try again.',
    },
    tooLarge: {
      title: 'This file is too large to show',
      description: 'Files up to {limit} can be shown here.',
    },
    cannotPlay: {
      title: 'This device can’t play or show this file',
      description: 'Its format or codec isn’t supported here. Download it to open it in another app.',
    },
    pdf: {
      title: 'PDFs aren’t shown here',
      description: 'Download it to read it in a PDF viewer.',
    },
    other: {
      title: 'This file is not text, so it can’t be shown here.',
      description:
        'There is no preview for this kind of file. Download it, or open it as text to see its raw characters.',
    },
  },
  threeD: {
    scene: {
      /** A 3D view's description is its own (if any) followed by the keys, which its surface must say. */
      described: '{description} {keys}',
      keys: 'Drag or use the arrow keys to turn it, Shift and the arrow keys to move it, plus and minus to zoom, and Home to reset the view.',
      keysNoPan: 'Drag or use the arrow keys to turn it, plus and minus to zoom, and Home to reset the view.',
      toolbar: '3D view controls',
      view: 'View',
      resetView: 'Reset view',
      zoomIn: 'Zoom in',
      zoomOut: 'Zoom out',
      loading: 'Loading the 3D view…',
    },
    fallback: {
      unavailable: {
        title: 'This device can’t show 3D',
        description: 'The browser or the graphics card doesn’t support WebGL, which 3D views need.',
      },
      lost: {
        title: 'The 3D view is paused',
        description: 'The graphics card reset it. The view comes back on its own, or reload it now.',
      },
      failed: {
        title: 'The 3D view couldn’t start',
        description: 'Something went wrong while it started. Reload the view to try again.',
      },
      retry: 'Reload view',
    },
    model: {
      display: 'Display',
      wireframe: 'Wireframe',
      environment: 'Environment light',
      grid: 'Floor grid',
    },
    progress: {
      download: 'Downloading model…',
      prepare: 'Preparing model…',
      /** Bytes downloaded so far ("1.2 MB of 4 MB"). */
      bytes: '{loaded} of {total}',
    },
    texture: {
      /** The texture's size under the view ("2,048 × 1,024 · DDS · 4 MB"). */
      figures: '{width} × {height} · {format} · {size}',
      failed: {
        title: 'The texture couldn’t be loaded',
        description: 'Something went wrong while reading it.',
      },
      invalid: {
        title: 'This texture can’t be shown',
        description: 'The file isn’t a texture this view can read, or this graphics card can’t draw its compression.',
      },
      tooLarge: {
        title: 'This texture is too large to show',
        description: 'Previews show textures up to 16,384 pixels on a side.',
      },
    },
    stats: {
      label: 'Model details',
      triangles: 'Triangles',
      vertices: 'Vertices',
      drawCalls: 'Draw calls',
      materials: 'Materials',
      textures: 'Textures',
      size: 'File size',
    },
    notice: {
      tooLarge: {
        title: 'This model is too large to preview',
        description: 'Previews show files up to {limit}.',
      },
      tooComplex: {
        title: 'This model is too detailed to preview',
        description: 'Previews show up to {triangles} triangles in {drawCalls} parts.',
      },
      textures: {
        title: 'This model’s pictures are too large',
        description: 'Previews show textures up to {size} pixels on a side.',
      },
      external: {
        title: 'This model needs other files',
        description: 'It refers to files stored beside it. Save it as one .glb file to preview it.',
      },
      compressed: {
        title: 'This model is compressed in a way the preview can’t read',
        description: 'Export it without Draco, meshopt or KTX2 compression to preview it.',
      },
      version: {
        title: 'This model’s format isn’t supported',
        description: 'Previews show glTF 2.0 models (.glb or .gltf files).',
      },
      invalid: {
        title: 'This file isn’t a model the preview can read',
        description: 'It may be damaged, or not a glTF 2.0 file.',
      },
      empty: {
        title: 'There’s nothing in this model',
        description: 'The file holds no shapes to show.',
      },
      failed: {
        title: 'The model didn’t load',
        description: 'Check the connection and try again.',
      },
      retry: 'Try again',
    },
  },
  /** Popout (packages/ui/src/Popout): pinning a popout into a floating or docked panel. */
  popout: {
    pin: 'Pop out',
    dock: 'Dock to the side',
    float: 'Float',
    move: 'Move panel (arrow keys)',
    close: 'Close panel',
    /** Names the docked panel's scrolling body. */
    panelBody: 'Panel content',
  },
  /** Modal presets (packages/ui/src/Modal/presets.ts): the words a preset draws itself. */
  modal: {
    acknowledge: 'OK',
    accept: 'Accept',
    decline: 'Decline',
    termsDocument: 'Terms to accept',
    typedMismatch: 'Type it exactly as shown',
  },
  /** The approval cards (packages/ui/src/Approval): ActionApprovalCard and its parts, the presets, previews and editors. */
  approval: {
    /** Text that comes with a request (a custom action's label, a field's title): shown as given. */
    data: '{text}',
    cardName: '{kind}: {title}',
    actionsLabel: 'Decide on “{title}”',
    /** Each preset's kind word. */
    kind: {
      confirm: 'Approval',
      permission: 'Permission',
      review: 'Review',
      choice: 'Choice',
      steps: 'Approval',
      payment: 'Payment',
      destructive: 'Destructive action',
      plan: 'Research plan',
    },
    requester: {
      plain: 'Asked by {name}',
      model: 'Asked by {name} on {model}',
    },
    tool: 'Tool: {tool}',
    run: 'Run: {title}',
    assignee: 'For {name}',
    reason: 'Why: {reason}',
    created: 'Asked',
    dryRun: 'Dry run',
    dryRunNote: 'A dry run: nothing is executed, whatever you decide. Your decision teaches the agent.',
    risk: {
      low: 'Low risk',
      medium: 'Medium risk',
      high: 'High risk',
      critical: 'Critical risk',
      /** A level the registry does not know. */
      other: 'Risk: {risk}',
    },
    status: {
      pending: 'Needs your decision',
      approved: 'Approved',
      rejected: 'Rejected',
      expired: 'Expired',
      cancelled: 'Withdrawn',
      running: 'Running',
      done: 'Done',
      failed: 'Failed',
      submitting: 'Sending your decision…',
      error: 'Not sent',
      other: '{status}',
    },
    /** The registry's words for the known action ids. */
    action: {
      approve: 'Approve',
      reject: 'Reject',
      edit: 'Edit',
      editDone: 'Done editing',
      resetEdits: 'Undo edits',
      confirmChoice: 'Confirm',
      next: 'Next',
      back: 'Back',
      cancel: 'Cancel',
      retry: 'Try again',
    },
    /** An approve button with an "always" scope. */
    scope: {
      tool: 'Always allow {tool}',
      session: 'Allow for this run',
      conversation: 'Allow in this conversation',
    },
    decided: {
      approved: 'Approved by {name}',
      approvedEdited: 'Approved with edits by {name}',
      rejected: 'Rejected by {name}',
      policy: 'Approved by a trust policy',
      grant: 'Approved by an earlier “always allow”',
      expiredRejected: 'Expired: nobody decided, so it was rejected',
      expiredApproved: 'Expired: nobody decided, so it was approved (low risk)',
      cancelled: 'The requester withdrew it',
      scope: {
        once: 'This time only',
        tool: 'Always, for this tool',
        session: 'For this run',
        conversation: 'In this conversation',
      },
      comment: '“{comment}”',
      someone: 'someone',
    },
    timer: {
      expiresIn: 'Expires in {time}',
      onExpiry: {
        reject: 'Rejected if nobody decides',
        approve: 'Approved if nobody decides',
      },
      expired: 'Expired',
      announce: '“{title}” expires in a minute',
      hours: '{hours} h {minutes} min',
      minutes: '{minutes}:{seconds}',
    },
    comment: {
      label: 'Comment',
      labelRequired: 'Why? (required)',
      description: 'The requester sees it.',
      required: 'Add a comment: the requester needs to know why.',
    },
    fields: {
      label: 'Edit before approving',
      edited: 'Edited',
      problem: {
        not_editable: 'This can’t be changed',
        read_only: 'This can’t be changed',
        required: 'Required',
        type: 'Not the right kind of value',
        enum: 'Pick one of the options',
        minimum: 'Too small',
        maximum: 'Too large',
        max_length: 'Too long',
      },
      fix: 'Fix the highlighted fields first.',
      yes: 'Yes',
      no: 'No',
    },
    confirm: {
      typedLabel: 'Type {phrase} to confirm',
      typedDefault: 'confirm',
      typedMismatch: 'Type it exactly as shown',
      hold: 'Press and hold',
      holdHint: 'Press and hold to approve, or confirm below.',
      holdQuestion: 'Approve “{title}”?',
      confirm: 'Yes, approve',
    },
    error: {
      title: 'Your decision wasn’t sent',
      generic: 'Something went wrong. Try again.',
    },
    result: {
      running: 'Running…',
      done: 'Done',
      failed: 'Failed',
      output: 'Result',
    },
    announce: {
      pending: '{requester} asks for your approval: {title}',
      decided: '{title}: {status}',
    },
    steps: {
      label: 'Step {n} of {total}: {name}',
      review: 'Review',
      adjust: 'Adjust',
      decide: 'Decide',
    },
    choice: {
      label: 'What should happen?',
    },
    preview: {
      label: 'What it will do',
      fallback: 'Shown as data (no preview for “{kind}”).',
      empty: 'No details',
      diff: 'Changes to {path}',
      command: {
        label: 'Command',
        cwd: 'In {cwd}',
      },
      email: {
        to: 'To',
        cc: 'Cc',
        subject: 'Subject',
        body: 'Message',
      },
      calendar: {
        when: 'When',
        where: 'Where',
        attendees: 'Attendees',
        range: '{start} – {end}',
      },
      http: {
        request: 'Request',
        headers: 'Headers',
        body: 'Body',
      },
      payment: {
        payee: 'To',
        total: 'Total',
        method: 'Paid with',
        lines: 'Items',
      },
      file: {
        operation: {
          create: 'Create',
          write: 'Overwrite',
          move: 'Move',
          copy: 'Copy',
          delete: 'Delete',
        },
        files: {
          one: '{count} item',
          other: '{count} items',
        },
        summary: '{operation} · {files}',
        destination: 'To {path}',
        size: 'Size: {size}',
      },
      plan: {
        steps: 'Steps',
        questions: 'Questions',
        estimate: 'Estimate: {estimate}',
      },
      selfDeploy: {
        heading: 'Update {target}',
        builds: '{from} → {to}',
        commits: 'Commits',
        moreCommits: {
          one: 'and {count} more commit',
          other: 'and {count} more commits',
        },
        migrations: 'Database changes',
        noMigrations: 'No database changes.',
        migrationReversible: '{name}: can be undone',
        migrationNot: '{name}: cannot be undone ({reasons})',
        reversible: 'Reversible: a rollback puts the old version back on the same data.',
        notReversible:
          'Cannot be undone automatically. Before anything changes, the app stops and its data is copied to {snapshot}. A rollback before the new version is confirmed healthy restores that copy. Everything written after the copy is lost then (at most the update’s own minutes). Project files are not in the copy.',
        what: 'What happens',
        build: 'Builds on {host} ({caps}), at the lowest priority.',
        buildHere: 'Builds first, at the lowest priority.',
        restart:
          'Then the app restarts: every running turn pauses at its next step and continues after the update. If the new version is not healthy within {minutes} minutes, the old one comes back.',
        code: 'You will be asked for the deploy runner’s authenticator code.',
      },
    },
    plan: {
      stepsLabel: 'Plan',
      step: 'Step {n}',
      addStep: 'Add a step',
      newStep: 'New step',
      removeStep: 'Remove step {n}',
      moveUp: 'Move step {n} up',
      moveDown: 'Move step {n} down',
      answer: 'Your answer',
      start: 'Start',
      empty: 'A plan needs at least one step.',
    },
    sources: {
      kind: 'Research',
      read: {
        one: '{count} source read',
        other: '{count} sources read',
      },
      readOf: '{read} of {planned} sources read',
      list: 'Sources',
      stop: 'Stop',
      status: {
        queued: 'Queued',
        reading: 'Reading',
        read: 'Read',
        skipped: 'Skipped',
      },
      run: {
        running: 'Researching',
        done: 'Finished',
        cancelled: 'Stopped',
        failed: 'Failed',
      },
    },
    batch: {
      label: 'Selected requests',
      selected: {
        one: '{count} selected',
        other: '{count} selected',
      },
      approve: {
        one: 'Approve {count} low-risk',
        other: 'Approve {count} low-risk',
      },
      noneApprovable: 'Only low-risk requests can be approved together',
      someLeftOut: 'Requests above low risk are left out: decide those one by one.',
      reject: 'Reject',
      clear: 'Clear selection',
    },
    queue: {
      select: 'Select “{title}”',
      age: 'Asked',
    },
    trust: {
      level: 'Trust level',
      levels: {
        autonomous: {
          label: 'Autonomous',
          description: 'Runs without asking (caps and quiet hours still apply).',
        },
        ask_risky: {
          label: 'Ask for risky actions',
          description: 'Runs low-risk actions; asks before anything riskier.',
        },
        ask_all: {
          label: 'Ask for everything',
          description: 'Asks before every action.',
        },
        dry_run: {
          label: 'Dry run',
          description: 'Never executes: proposes what it would do, and you review it.',
        },
      },
      overrides: 'Per-tool overrides',
      overridesEmpty: 'No overrides: every tool follows the level above.',
      tool: 'Tool',
      toolLevel: 'Level for {tool}',
      addOverride: 'Add an override',
      removeOverride: 'Remove the override for {tool}',
      newTool: 'tool.name',
      spendCap: 'Spend cap',
      spendCapOn: 'Ask above a spend',
      spendAmount: 'Ask above',
      currency: 'Currency',
      rateCap: 'Rate cap',
      rateCapOn: 'Ask after a number of actions',
      rateCount: 'Actions',
      ratePer: 'Per minutes',
      quietHours: 'Quiet hours',
      quietHoursOn: 'Ask for everything during quiet hours',
      quietStart: 'From',
      quietEnd: 'Until',
      timeZone: 'Time zone',
      readOnly: 'Only an admin can change the organisation’s policies.',
    },
    routing: {
      escalate: 'Escalate when nobody decides',
      escalateAfter: 'After (minutes)',
      escalateTo: 'Escalate to',
      delegate: 'Hand new requests to someone while I’m away',
      delegateTo: 'Hand to',
      delegateUntil: 'Until',
      expiry: 'Requests expire after (minutes)',
      expiryDescription: 'An expired request is rejected, unless it is low risk and says otherwise.',
      oneTap: 'Approve low-risk requests in one tap',
      oneTapDescription: 'From a notification or the phone’s quick review. Riskier requests always open first.',
      role: '{name} (role)',
    },
  },
  // @gen:ui-copy (new library components' blocks go above this line)
} as const;
