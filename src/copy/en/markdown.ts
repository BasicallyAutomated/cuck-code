/** Copy owned by slice S3 (markdown rendering). Add keys here only. */
export const markdown = {
  /** Footnote section label (sent to the markdown worker in the handshake; announced, visually hidden). */
  footnoteLabel: 'Footnotes',
  /** `{n}` is substituted inside the worker per footnote, and by the back-reference button's label. */
  footnoteBackLabel: 'Back to reference {n}',
  /** Visible text (and accessible name) of a footnote reference; described by the section label. */
  footnoteRef: '{n}',
  /** Accessible name of a rendered table's scrollable region. */
  table: 'Table',
  /** The label of a diagram's code block (a Mermaid fence, shown as its source). */
  diagram: 'Diagram',
  task: {
    /** Read before a checked task item's text. */
    done: 'Completed:',
    /** Read before an unchecked task item's text. */
    open: 'Not completed:',
  },
  image: {
    /** Remote images are never fetched automatically. */
    load: 'Load image',
    loading: 'Loading image',
    failed: 'The image could not be loaded.',
    retry: 'Try again',
    /** Where a not-yet-loaded image would come from. */
    source: 'Image from {host}',
    /** Accessible name of an image whose markdown gave no description. */
    untitled: 'Image without description',
  },
} as const;
