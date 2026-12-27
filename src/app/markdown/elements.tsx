/**
 * Renderers for every tag in the markdown allowlist (src/workers/markdown/schema.ts). Each renders an
 * allowed content element or a UI-library component and reads only the props its tag may carry, so
 * whatever else reaches it is dropped. Interactive and design-bearing parts are always UI-library
 * components (links → Link, headings → Heading, code → CodeBlock, tables → Table, hr → Divider,
 * footnote anchors → Button/IconButton, task checkboxes → Icon + VisuallyHidden).
 *
 * Headings are shifted down two levels (h1 → h3 … capped at h6): the page owns h1 and the conversation
 * h2-level structure, so a model's "# Title" never competes with them.
 */
import { use, useState, type ReactNode } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { t } from '../../copy/index.ts';
import {
  Button,
  CodeBlock,
  Divider,
  Heading,
  Icon,
  IconButton,
  Link,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  VisuallyHidden,
} from '@cuckcode/ui';
import { CitationChip } from '@cuckcode/chat-ui';
import { MarkdownCitationsContext, MarkdownMentionsContext, useBlockUiState } from './context.ts';
import { cx, flagProp, focusAnchor, fragmentId, listRole, numberProp, stringProp, type HastProps } from './props.ts';
import { RemoteImage } from './RemoteImage.tsx';
import styles from './markdown.module.css';

export function Paragraph({ children }: HastProps) {
  return <p className={styles['paragraph']}>{children}</p>;
}

export function Strong({ children }: HastProps) {
  return <strong>{children}</strong>;
}

export function Emphasis({ children }: HastProps) {
  return <em>{children}</em>;
}

export function Deleted({ children }: HastProps) {
  return <del>{children}</del>;
}

export function Superscript(props: HastProps) {
  const cite = numberProp(props, 'data-cite');
  if (cite !== undefined) return <CitationMarker index={cite}>{props.children}</CitationMarker>;
  return <sup className={styles['sup']}>{props.children}</sup>;
}

/** A citation marker "[n]": the reply's n-th source as a CitationChip, or the marker's text when there is none. */
function CitationMarker({ index, children }: { readonly index: number; readonly children?: ReactNode }) {
  const sources = use(MarkdownCitationsContext);
  const source = sources[index - 1];
  return source === undefined ? <>{children}</> : <CitationChip index={index} source={source} />;
}

export function LineBreak() {
  return <br />;
}

export function Blockquote({ children }: HastProps) {
  return <blockquote className={styles['blockquote']}>{children}</blockquote>;
}

export function InlineCode({ children }: HastProps) {
  return <code className={styles['inline-code']}>{children}</code>;
}

/**
 * A span: a highlight run (the class is a `syn-*` scope, styled by the generated syntax.css, already filtered), or
 * a mention the worker marked ("@handle").
 */
export function SyntaxSpan(props: HastProps) {
  const mention = stringProp(props, 'data-mention');
  if (mention !== undefined) return <Mention handle={mention}>{props.children}</Mention>;
  return <span className={stringProp(props, 'className')}>{props.children}</span>;
}

/** "@handle": highlighted when it names a participant of the conversation, the plain text otherwise. */
function Mention({ handle, children }: { readonly handle: string; readonly children?: ReactNode }) {
  const handles = use(MarkdownMentionsContext);
  return handles?.has(handle) === true ? <span className={styles['mention']}>{children}</span> : <>{children}</>;
}

export function UnorderedList(props: HastProps) {
  const taskList = flagProp(props, 'data-task-list');
  return (
    <ul role={listRole(taskList)} className={cx(styles['list'], taskList && styles['task-list'])}>
      {props.children}
    </ul>
  );
}

export function OrderedList(props: HastProps) {
  const start = numberProp(props, 'start');
  const taskList = flagProp(props, 'data-task-list');
  return (
    <ol start={start} role={listRole(taskList)} className={cx(styles['list'], taskList && styles['task-list'])}>
      {props.children}
    </ol>
  );
}

/** List item; footnote items carry an id and are programmatic focus targets for in-row navigation. */
export function ListItem(props: HastProps) {
  const id = stringProp(props, 'id');
  return (
    <li
      id={id}
      tabIndex={id === undefined ? undefined : -1}
      className={cx(styles['list-item'], flagProp(props, 'data-task-item') && styles['task-item'])}
    >
      {props.children}
    </li>
  );
}

/** GFM task checkbox: a mark plus its state for assistive technology (never an interactive control). */
export function TaskMarker(props: HastProps) {
  const checked = flagProp(props, 'checked');
  return (
    <span className={styles['task-marker']}>
      {checked ? <Icon name="check" size="sm" /> : <span className={styles['task-box']} aria-hidden="true" />}
      <VisuallyHidden>{checked ? t('markdown.task.done') : t('markdown.task.open')}</VisuallyHidden>
    </span>
  );
}

function ShiftedHeading({ level, children }: { readonly level: number; readonly children?: ReactNode }) {
  const shifted = Math.min(6, Math.max(3, level + 2)) as 3 | 4 | 5 | 6;
  return <Heading level={shifted}>{children}</Heading>;
}

export function Heading1({ children }: HastProps) {
  return <ShiftedHeading level={1}>{children}</ShiftedHeading>;
}

/** h2 doubles as the footnote section label (visually hidden, referenced by the footnote calls). */
export function Heading2(props: HastProps) {
  if (flagProp(props, 'data-footnote-label')) {
    const id = stringProp(props, 'id');
    return (
      <VisuallyHidden as="div" {...(id === undefined ? {} : { id })}>
        {props.children}
      </VisuallyHidden>
    );
  }
  return <ShiftedHeading level={2}>{props.children}</ShiftedHeading>;
}

export function Heading3({ children }: HastProps) {
  return <ShiftedHeading level={3}>{children}</ShiftedHeading>;
}

export function Heading4({ children }: HastProps) {
  return <ShiftedHeading level={4}>{children}</ShiftedHeading>;
}

export function Heading5({ children }: HastProps) {
  return <ShiftedHeading level={5}>{children}</ShiftedHeading>;
}

export function Heading6({ children }: HastProps) {
  return <ShiftedHeading level={6}>{children}</ShiftedHeading>;
}

export function Rule() {
  return <Divider />;
}

export function TableView({ children }: HastProps) {
  return <Table label={t('markdown.table')}>{children}</Table>;
}

export function TableHeadView({ children }: HastProps) {
  return <TableHead>{children}</TableHead>;
}

export function TableBodyView({ children }: HastProps) {
  return <TableBody>{children}</TableBody>;
}

export function TableRowView({ children }: HastProps) {
  return <TableRow>{children}</TableRow>;
}

const CELL_ALIGN = { left: 'start', center: 'center', right: 'end' } as const;

function cellAlign(props: HastProps): { readonly align?: 'start' | 'center' | 'end' } {
  const align = stringProp(props, 'align');
  return align === 'left' || align === 'center' || align === 'right' ? { align: CELL_ALIGN[align] } : {};
}

export function HeaderCell(props: HastProps) {
  return (
    <TableCell header {...cellAlign(props)}>
      {props.children}
    </TableCell>
  );
}

export function DataCell(props: HastProps) {
  return <TableCell {...cellAlign(props)}>{props.children}</TableCell>;
}

/** A footnote call: moves focus to the footnote inside the same message (no navigation, no URL change). */
function FootnoteReference(props: HastProps) {
  const id = stringProp(props, 'id');
  const describedBy = stringProp(props, 'aria-describedby');
  const target = fragmentId(stringProp(props, 'href'));
  return (
    <Button
      variant="ghost"
      size="sm"
      {...(id === undefined ? {} : { id })}
      {...(describedBy === undefined ? {} : { 'aria-describedby': describedBy })}
      onClick={() => {
        focusAnchor(target);
      }}
    >
      {t('markdown.footnoteRef', { n: stringProp(props, 'data-footnote-number') ?? '' })}
    </Button>
  );
}

/** Back from a footnote to the call that referenced it (the registry's `footnoteBack` icon). */
function FootnoteBackReference(props: HastProps) {
  const target = fragmentId(stringProp(props, 'href'));
  return (
    <IconButton
      icon="footnoteBack"
      label={t('markdown.footnoteBackLabel', { n: stringProp(props, 'data-footnote-number') ?? '' })}
      variant="ghost"
      size="sm"
      onClick={() => {
        focusAnchor(target);
      }}
    />
  );
}

/** Links: footnote anchors stay in the row; everything else is an external link (http/https/mailto only). */
export function Anchor(props: HastProps) {
  if (flagProp(props, 'data-footnote-ref')) return <FootnoteReference {...props} />;
  if (flagProp(props, 'data-footnote-backref')) return <FootnoteBackReference {...props} />;
  const href = stringProp(props, 'href');
  if (href === undefined) return <>{props.children}</>;
  return (
    <Link to={href} external>
      {props.children}
    </Link>
  );
}

export function FootnoteSection({ children }: HastProps) {
  return <section className={styles['footnotes']}>{children}</section>;
}

export interface MarkdownCodeProps {
  readonly language: string | undefined;
  readonly code: string;
  /** UI-state slot ("Show more" steps survive virtualization when a MarkdownUiState is provided). */
  readonly stateKey: string;
  readonly children?: ReactNode;
}

/** CodeBlock with its expansion persisted per block. Used for nested fences and for code groups. */
export function MarkdownCode({ language, code, stateKey, children }: MarkdownCodeProps) {
  const [stored, store] = useBlockUiState(stateKey);
  const [steps, setSteps] = useState(stored ?? 0);
  // A Mermaid fence is labelled as a diagram (CAPABILITIES.chat.diagrams); drawing it is not built (docs/backlog.md).
  const label = CAPABILITIES.chat.diagrams && language === 'mermaid' ? t('markdown.diagram') : language;
  return (
    <CodeBlock
      {...(label === undefined ? {} : { language: label })}
      code={code}
      expandedSteps={steps}
      onExpandedStepsChange={(next) => {
        setSteps(next);
        store?.(next);
      }}
    >
      {children}
    </CodeBlock>
  );
}

/** A fenced code block nested in a list or quote (top-level fences are code groups, see MarkdownBlocks). */
export function Preformatted(props: HastProps) {
  const index = numberProp(props, 'data-code-index') ?? 0;
  return (
    <MarkdownCode
      language={stringProp(props, 'data-language')}
      code={stringProp(props, 'data-code') ?? ''}
      stateKey={`code:${String(index)}`}
    >
      {props.children}
    </MarkdownCode>
  );
}

export function Image(props: HastProps) {
  const src = stringProp(props, 'src');
  const alt = stringProp(props, 'alt') ?? '';
  if (src === undefined) return <>{alt}</>;
  return <RemoteImage src={src} alt={alt} index={numberProp(props, 'data-image-index') ?? 0} />;
}
