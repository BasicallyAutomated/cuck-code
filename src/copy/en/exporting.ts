/**
 * Export copy (src/app/export; capability `export`): the Export… action, the ExportDialog, the print view, and the
 * words written into exported files (headings, labels), which are copy like any other text the app produces.
 */
export const exporting = {
  /** The menu item and button that open the ExportDialog. */
  action: 'Export…',
  dialog: {
    conversationTitle: 'Export conversation',
    documentTitle: 'Export document',
    description: 'The file is made on this device from what you can see.',
    format: 'Format',
    include: 'Include',
    loading: 'Preparing your export…',
  },
  /** The formats (ExportFormatPicker options): what each file holds, and its extension. */
  formats: {
    markdown: {
      label: 'Markdown',
      description: 'Readable text with its formatting, for notes and other apps (.md).',
    },
    json: {
      label: 'JSON',
      description: 'Every field as the app stores it, for scripts and backups (.json).',
    },
    html: {
      label: 'Web page',
      description: 'A page that opens in any browser (.html).',
    },
    pdf: {
      label: 'PDF',
      description: 'Opens a print view. Choose Save as PDF as the printer.',
    },
  },
  /** What a conversation's Markdown and PDF can include. */
  options: {
    metadata: { label: 'Dates and details', description: 'When each message was sent, and the model that replied.' },
    attachments: { label: 'Attachments', description: 'Each file as a link.' },
    citations: { label: 'Sources', description: 'The sources a reply cites.' },
    toolCalls: { label: 'Tool calls', description: 'The tools a reply used, with what went in and came out.' },
    thinking: { label: 'Thinking', description: 'The model’s reasoning before it replied.' },
  },
  /** The dialog's action for the chosen format. */
  actions: {
    download: 'Download',
    copy: 'Copy',
    print: 'Open print view',
  },
  announce: {
    downloaded: 'Export downloaded',
    copied: 'Export copied',
    failed: 'Couldn’t export. {reason}',
    loadFailed: 'Couldn’t load what you’re exporting. {reason}',
  },
  /** Words written into the exported files. */
  file: {
    untitled: 'Untitled',
    author: {
      user: 'You',
      assistant: 'Assistant',
      system: 'Notice',
    },
    exported: 'Exported {date}',
    messages: {
      one: '{count} message',
      other: '{count} messages',
    },
    model: 'Model: {model}',
    edited: 'Edited',
    deleted: 'This message was deleted.',
    failed: 'This reply didn’t finish.',
    thinking: 'Thinking',
    toolCall: 'Tool call: {name}',
    toolInput: 'Input',
    toolResult: 'Result',
    toolFailed: 'Failed',
    sources: 'Sources',
    attachments: 'Attachments',
    document: 'Document: {title} (version {version})',
    app: 'App: {title} (version {version})',
    images: 'Generated pictures: {prompt}',
    call: 'Call',
    /** An approval request in the message (`approval_request`): its title and where it stands. */
    approval: 'Approval: {title} ({status})',
    /** A research run's progress (`research_progress`). */
    research: 'Research: {title} ({count} sources)',
    /** The print view's block of a message's documents, apps, pictures and calls. */
    references: 'Also in this message',
  },
  /** The print view (`/print/<kind>/<id>`). */
  print: {
    region: 'Print view of “{title}”',
    back: 'Back',
    save: 'Save as PDF',
    hint: 'To keep a PDF, choose Save as PDF as the printer.',
    eyebrow: {
      conversation: 'Conversation',
      document: 'Document',
    },
    loading: 'Loading the print view…',
    error: 'Couldn’t load the print view',
    pageTitle: '{title} – {appName}',
  },
} as const;
