/**
 * Shared memory's copy (the screens in src/app/memory: My memories, a project's notes, Settings › AI memory). A service
 * catalog, loaded at start-up, because the notes list shows inside tabs that load their own catalogs (Agents, Settings).
 */
export const memory = {
  notes: {
    errorTitle: 'Couldn’t load the notes',
    filters: 'Filter notes',
    search: 'Search',
    searchPlaceholder: 'Search the notes',
    kind: 'Kind',
    anyKind: 'Any kind',
    anchor: 'Applies to',
    anyAnchor: 'Anywhere',
    actions: 'Note actions',
    updated: 'Updated',
    actionFailed: 'That change wasn’t saved',
    confidence: '{percent}% sure',
    edit: 'Edit note: {excerpt}',
    forget: 'Forget note: {excerpt}',
    publish: 'Publish note: {excerpt}',
    reject: 'Reject note: {excerpt}',
    pin: 'Pin note (always keep in mind): {excerpt}',
    unpin: 'Unpin note: {excerpt}',
    pinned: 'Pinned',
    pinsOver: {
      title: 'Some pinned notes don’t fit',
      description:
        '{over} of your {pinned} pinned notes are over the space every turn keeps for pins, so they are not kept in mind until you unpin or shorten others. The oldest pins come first.',
    },
    profile: {
      title: 'What the assistant knows about this machine',
      none: 'Nothing written yet. Notes saved about this machine are summarised here.',
    },
    history: 'History of note: {excerpt}',
    historyTitle: 'History of this note',
    noHistory: { title: 'No changes yet', description: 'Edits, corrections and merges of this note appear here.' },
    tabs: { notes: 'Notes', pinned: 'Pinned', review: 'Waiting for review', history: 'Replaced' },
    region: { mine: 'My memories', project: 'Project memories', machine: 'Machine memories', all: 'All memories' },
    list: { notes: 'Notes', pinned: 'Pinned notes', review: 'Notes waiting for review', history: 'Replaced notes' },
    empty: {
      pinned: {
        title: 'Nothing pinned',
        description:
          'Pin a note to have the assistant keep it in mind in every conversation and session, without waiting for it to come up.',
      },
      notes: {
        title: 'No notes yet',
        description:
          'As you work, useful facts, preferences and procedures are kept here. You can edit or forget any of them.',
      },
      review: {
        title: 'Nothing is waiting',
        description: 'Notes the assistant is not sure about wait here for you to publish or reject.',
      },
      history: { title: 'Nothing replaced', description: 'When a note is corrected, the old one is kept here.' },
    },
    kinds: { fact: 'Fact', preference: 'Preference', procedure: 'Procedure', tool: 'Tool' },
    anchors: { person: 'Person', project: 'Project', organization: 'App-wide', machine: 'Machine' },
    sources: {
      person: 'Said by a person',
      'tool-result': 'From a tool result',
      file: 'From a file',
      'web-page': 'From a web page',
      model: 'Summarised by the assistant',
    },
    changes: {
      create: 'Created',
      edit: 'Edited',
      recategorize: 'Moved',
      supersede: 'Replaced by a newer note',
      merge: 'Merged with a duplicate',
      publish: 'Published',
      forget: 'Forgotten',
      pin: 'Pinned',
      unpin: 'Unpinned',
    },
    actors: { person: 'A person', ai: 'The assistant', system: 'The system' },
    add: 'Add a note',
    done: {
      create: 'Note added',
      edit: 'Note saved',
      forget: 'Note forgotten',
      publish: 'Note published',
      reject: 'Note rejected',
      pin: 'Note pinned',
      unpin: 'Note unpinned',
    },
  },
  settings: { title: 'AI memory' },
  forgetConfirm: {
    title: 'Forget this?',
    description: 'It won’t be used again. This can’t be undone.',
    confirm: 'Forget',
  },
  dialog: {
    addTitle: 'Add a note',
    add: 'Add',
    title: 'Edit note',
    textLabel: 'What to remember',
    textRequired: 'Write what to remember',
    save: 'Save',
  },
} as const;
