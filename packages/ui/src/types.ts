/**
 * UI library contract — the frozen public prop types of packages/ui/src. Features code against these; slice S1
 * implements them. Rules enforced by lint + a type test:
 *  - No `className`, `style` or `render` on public props: features cannot restyle library components.
 *  - All text props are `CopyText` (from the copy catalog), never string literals.
 *  - Sizes/spacing/tones are token names, never raw values.
 */
import type {
  ComponentType,
  FocusEvent,
  HTMLAttributes,
  KeyboardEvent,
  MouseEvent,
  PointerEvent,
  ReactElement,
  ReactNode,
  Ref,
  RefObject,
  TouchEvent,
  UIEvent,
} from 'react';
import type {
  AgentPart,
  AgentPartAction,
  AgentPartType,
  ApiErrorBody,
  AppBlock,
  AppBlockType,
  AppButtonBlock,
  AppCardBlock,
  AppChartBlock,
  AppCollection,
  AppDataRecord,
  AppDocument,
  AppField,
  AppFieldValue,
  AppFormBlock,
  AppGridBlock,
  AppHeadingBlock,
  AppImageBlock,
  AppInputBlock,
  AppIssue,
  AppKind,
  AppListBlock,
  AppModelBlock,
  AppPartAction,
  AppPropEntry,
  AppStatBlock,
  AppTableBlock,
  AppTabsBlock,
  AppTextBlock,
  AppVariable,
  ApprovalActionDef,
  ApprovalData,
  ApprovalEffect,
  ApprovalFieldSchema,
  ApprovalRequest,
  ApprovalScope,
  ApprovalStatus,
  Attachment,
  CheckpointPart,
  CodeCompletionItem,
  CodeDiagnostic,
  CodeDiagnosticSeverity,
  CodeEntryKind,
  CodePosition,
  CodeSearchMatch,
  CommandPart,
  BlockAppDocument,
  DashboardWidget,
  DiffHunk,
  FileEditHunk,
  FileEditPart,
  GitFileState,
  HunkDecision,
  MessageVersions,
  PermissionMode,
  PermissionRequestPart,
  PlanPart,
  PlanTodo,
  ReactionSummary,
  SearchOperatorTable,
  TestFailureSummary,
  TestRunPart,
  TestRunStatus,
  TestSuite,
  TestSummary,
  SheetPaletteColor,
  ThreadSummary,
  TrustLevel,
} from './contract/app-contract.generated.ts';
import type { CommandInvocation } from './commands/types.ts';
import type { CopyText } from './strings/copy-text.ts';
import type { CodeEditorCollab } from './Code/CodeEditor/collab-types.ts';
import type { IconName } from './Icon/names.ts';
import type { IconSize, SpaceStep, TypeScaleStep } from './contract/app-contract.generated.ts';
import type { AnyExtension as TiptapAnyExtension, Editor as TiptapEditor } from '@tiptap/core';
import type { RichTextBlockName, RichTextDocJson, RichTextMarkName } from './lib/rich-text.ts';
import type { MarkdownSerializeOptions } from './RichText/format/markdown.ts';
import type { ModelLimits, ModelRefusal } from './lib/gltf/prepare.ts';

export type { ModelLimits, ModelRefusal } from './lib/gltf/prepare.ts';

export type { IconName } from './Icon/names.ts';
export type { RichTextBlockName, RichTextDocJson, RichTextMarkName, RichTextNodeJson } from './lib/rich-text.ts';
export type { CopyText } from './strings/copy-text.ts';
/** The Code API shapes the coding workspace's props take (src/api/contract/code.ts, agent-parts.ts). */
export type {
  AgentPart,
  AgentPartAction,
  AgentPartType,
  CheckpointPart,
  CodeCompletionItem,
  CodeDiagnostic,
  CodeDiagnosticSeverity,
  CodeEntryKind,
  CodePosition,
  CodeSearchMatch,
  CommandPart,
  DiffHunk,
  FileEditHunk,
  FileEditPart,
  GitFileState,
  HunkDecision,
  PermissionMode,
  PermissionRequestPart,
  PlanPart,
  PlanTodo,
  TestFailureSummary,
  TestRunPart,
  TestRunStatus,
  TestSuite,
  TestSummary,
} from './contract/app-contract.generated.ts';

export type ControlSize = 'sm' | 'md' | 'lg';
export type Tone = 'neutral' | 'accent' | 'danger' | 'success' | 'warning';
export type TextTone = 'default' | 'muted' | 'subtle' | 'accent' | 'danger' | 'success' | 'warning';
export type FontWeightName = 'regular' | 'medium' | 'semibold' | 'bold';
export type Align = 'start' | 'center' | 'end' | 'stretch' | 'baseline';
export type Justify = 'start' | 'center' | 'end' | 'between';

/** Async data for StateView. `empty` is derived by StateView via `isEmpty`. */
export type AsyncState<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly error: ApiErrorBody; readonly retry?: () => void }
  | { readonly status: 'success'; readonly data: T };

/* ───────────────────────────── actions ───────────────────────────── */

interface PressableEvents {
  readonly onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
  readonly onFocus?: (event: FocusEvent<HTMLButtonElement>) => void;
  readonly onBlur?: (event: FocusEvent<HTMLButtonElement>) => void;
}

interface AriaRelations {
  readonly 'aria-describedby'?: string;
  readonly 'aria-controls'?: string;
  readonly 'aria-expanded'?: boolean;
  readonly 'aria-haspopup'?: 'menu' | 'dialog' | 'listbox' | true;
  readonly 'aria-keyshortcuts'?: string;
  readonly 'aria-current'?: 'page' | 'true';
}

export interface ButtonProps extends PressableEvents, AriaRelations {
  readonly children: CopyText;
  readonly variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  readonly size?: ControlSize;
  readonly icon?: IconName;
  readonly iconPosition?: 'start' | 'end';
  readonly loading?: boolean;
  readonly disabled?: boolean;
  readonly type?: 'button' | 'submit';
  readonly fullWidth?: boolean;
  /** A full touch target (44 px) whatever the pointer: a view only phones show (the phone's cards). */
  readonly touch?: boolean;
  /** Where the icon and label sit in a button wider than they are (`fullWidth`): centred (default) or at the start. */
  readonly align?: 'center' | 'start';
  readonly id?: string;
  /** The id of the form a submit button belongs to when it sits outside it (a dialog footer's submit). */
  readonly form?: string;
  readonly ref?: Ref<HTMLButtonElement>;
}

export interface IconButtonProps extends PressableEvents, AriaRelations {
  readonly icon: IconName;
  /** A full touch target (44 px) whatever the pointer: a view only phones show. */
  readonly touch?: boolean;
  /** Accessible name (and tooltip text unless `tooltip={false}`). */
  readonly label: CopyText;
  readonly variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  readonly size?: ControlSize;
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  readonly tooltip?: boolean;
  /**
   * A count on the icon's top end corner (a CountBadge, "99+" above 99). The name stays `label`; the count is the
   * button's description ("3 unread"). Nothing is drawn for 0 or less.
   */
  readonly badge?: number;
  readonly id?: string;
  readonly ref?: Ref<HTMLButtonElement>;
}

/** One persistent send/stop button (stable element across the swap → focus never drops). */
export interface ComposerActionProps {
  readonly mode: 'send' | 'stop';
  readonly sendLabel: CopyText;
  readonly stopLabel: CopyText;
  readonly onSend: () => void;
  readonly onStop: () => void;
  readonly disabled?: boolean;
  readonly sendShortcut?: string;
  readonly stopShortcut?: string;
  readonly ref?: Ref<HTMLButtonElement>;
}

/**
 * ComposerSendSlot — the composer's send slot: the one Send ↔ Stop ComposerAction and, while a reply runs in a chat
 * that takes messages mid-turn, a secondary "Send now" before Stop (its tooltip: it lands between the agent's steps).
 *
 * Use when: the end of any chat composer's line (the Chat tab's and the Code tab's alike).
 * Don't use when: a form's submit button (use Button).
 */
export interface ComposerSendSlotProps {
  /** A reply runs: the action is Stop. */
  readonly running: boolean;
  /** While it runs a message can still be sent (a steer): "Send now" shows beside Stop. Default false. */
  readonly midTurn?: boolean;
  /** There is something to send now (words typed, files uploaded, the chat ready). */
  readonly canSend: boolean;
  readonly onSend: () => void;
  readonly onStop: () => void;
  /** The idle Send's name (the chat's words: "Send message", "Send edited message"). */
  readonly sendLabel: CopyText;
  readonly stopLabel: CopyText;
  /** Enter sends here (its key is announced on the Send buttons). Default true. */
  readonly enterSends?: boolean;
  /** The ComposerAction's element (focus return). */
  readonly actionRef?: Ref<HTMLButtonElement>;
  /** The mid-turn Send's name instead of "Send now" (an edit sent while a reply runs: "Send edited message"). */
  readonly midTurnLabel?: CopyText;
}

export interface LinkProps {
  /** In-app path from `paths.*` (src/app/routes.ts) — or an external URL with `external`. */
  readonly to: string;
  readonly children: ReactNode;
  readonly external?: boolean;
  readonly 'aria-current'?: 'page';
  /**
   * The link opens a record of the page on screen (`?person=<id>`): its intent goes here, keyed by the record,
   * instead of to UiProvider's `linkIntent` (which prefetches other pages). In-app links only.
   */
  readonly openIntent?: OpenIntent | undefined;
}

/**
 * A nav-placed control that ACTS instead of navigating (opens the account dialog): it looks like a NavItem in the
 * same placement, but is a button, so it is never `aria-current`. `media` replaces the icon (an Avatar).
 */
export interface NavActionProps extends PressableEvents, AriaRelations {
  /** Visible label, and the accessible name unless `accessibleLabel` is set. */
  readonly label: CopyText;
  readonly accessibleLabel?: CopyText;
  readonly placement: 'rail' | 'tabs' | 'drawer';
  readonly icon?: IconName;
  readonly media?: ReactNode;
  /**
   * The control stands for where the user is: `aria-current="true"` and the current-destination look (the
   * compact "More" tab while the current page is one of the destinations it lists).
   */
  readonly current?: boolean;
  /** A count on the glyph, as on a NavItem (described as "3 unread", never part of the name). */
  readonly badge?: number;
  readonly ref?: Ref<HTMLButtonElement>;
}

export interface NavItemProps {
  readonly to: string;
  readonly icon: IconName;
  readonly label: CopyText;
  readonly current: boolean;
  readonly placement: 'rail' | 'tabs' | 'drawer';
  readonly badge?: number;
}

/** One step of a breadcrumb trail. The last item is the current page and is never a link. */
export interface BreadcrumbItem {
  readonly id: string;
  /** Data or copy (a document's name, a section title). */
  readonly label: string;
  /** In-app path from `paths.*`; ignored on the last (current) item. */
  readonly to?: string;
}

/**
 * Breadcrumbs — where the current page sits in a hierarchy: a named `nav` holding an ordered list of links,
 * the last item (the current page) marked `aria-current="page"`. On compact layouts a trail longer than three
 * items collapses its middle into a "…" menu that lists the hidden steps.
 *
 * Use when: a page lives deep in a hierarchy (a folder in Files, a document in a collection) and the user
 * needs to step back up it.
 * Don't use when: the app's flat tabs already say where the user is (the nav marks the current tab), or for
 * steps of a task (Stepper).
 */
export interface BreadcrumbsProps {
  readonly items: readonly BreadcrumbItem[];
  /** Name of the navigation landmark; defaults to the catalog's "Breadcrumb". */
  readonly label?: CopyText;
}

/**
 * Pagination — moves through a paged collection: a named `nav` of page buttons with ellipses for skipped
 * ranges (`pages`), or a compact Previous / "Page 3 of 12" / Next row (`compact`). The current page is
 * `aria-current="page"` and shown in the semibold weight on a tint, never by colour alone.
 *
 * Use when: a collection is split into numbered pages the user may jump between (search results, a table
 * from a paged endpoint).
 * Don't use when: the list loads more as it scrolls (VirtualList with `onEndReached` and PageEdge), or for the
 * steps of a task (Stepper).
 */
export interface PaginationProps {
  /** The current page, 1-based. */
  readonly page: number;
  readonly pageCount: number;
  readonly onPageChange: (page: number) => void;
  /** `pages` (default): numbered pages with ellipses. `compact`: Previous and Next around "Page n of m". */
  readonly variant?: 'pages' | 'compact';
  /** Pages shown on each side of the current one before an ellipsis (default 1). */
  readonly siblings?: number;
  /** Name of the navigation landmark; defaults to the catalog's "Pagination". */
  readonly label?: CopyText;
}

/** One button of a Toolbar: icon-only, named by `label` (also its tooltip). `pressed` makes it a toggle. */
export interface ToolbarItemSpec {
  readonly id: string;
  readonly label: CopyText;
  readonly icon: IconName;
  readonly onClick: () => void;
  /** A toggle's state (bold on/off); omit for a plain action. */
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  /** Its keyboard shortcut, e.g. 'Mod+B' (exposed as `aria-keyshortcuts`). */
  readonly shortcut?: string;
}

/** A named group of related toolbar buttons; groups are divided by separators. */
export interface ToolbarGroupSpec {
  readonly id: string;
  readonly label: CopyText;
  readonly items: readonly ToolbarItemSpec[];
}

/**
 * Toolbar — a row of icon buttons acting on one surface (APG toolbar on Base UI Toolbar): one tab stop, arrow
 * keys move between buttons across groups, Home/End jump to the ends; groups are separated by a rule.
 *
 * Use when: several related commands act on one thing in view (the Documents editor's formatting buttons, an
 * image's tools).
 * Don't use when: there are one or two actions (IconButton / Button), the actions belong to one item in a list
 * (Menu or ContextMenu), or the choice is one of several modes (SegmentedControl).
 */
export interface ToolbarProps {
  /** Names the toolbar ("Formatting"). */
  readonly label: CopyText;
  readonly groups: readonly ToolbarGroupSpec[];
  readonly orientation?: 'horizontal' | 'vertical';
  /** Escape inside it (an editor's toolbar hands focus back to its text). */
  readonly onEscape?: () => void;
  /** Its root (an editor's Alt+F10 focuses the button the roving focus is on). */
  readonly ref?: Ref<HTMLDivElement>;
  /** A horizontal toolbar too wide for its room: `wrap` onto more lines (default), or `scroll` sideways in one. */
  readonly overflow?: 'wrap' | 'scroll';
}

/**
 * PushToTalkButton — a large round microphone button held down to talk: pressing starts, releasing ends (the
 * pointer, or Space/Enter held while it has focus). `active` shows it held (aria-pressed) and swaps its name to
 * `activeLabel`.
 *
 * Use when: the user talks in turns they control (voice mode's push-to-talk).
 * Don't use when: a press starts and a second press stops (an IconButton with `pressed`, VoiceRecorder).
 */
export interface PushToTalkButtonProps {
  /** Its name while released ("Hold to talk"). */
  readonly label: CopyText;
  /** Its name while held ("Release to send"); default `label`. */
  readonly activeLabel?: CopyText;
  readonly active: boolean;
  readonly onPressStart: () => void;
  /** `cancelled`: the press was lost (the pointer left the window), not released on purpose. */
  readonly onPressEnd: (cancelled: boolean) => void;
  readonly disabled?: boolean;
  /** A level 0…1 read every frame while held: a ring that grows with the voice. */
  readonly level?: () => number;
}

/** One control of a call (or any media session): a round button, a toggle with `pressed`. */
export interface CallControlSpec {
  readonly id: string;
  readonly icon: IconName;
  readonly label: CopyText;
  readonly onPress: () => void;
  /** A toggle's state (mute, camera, screen share): drawn pressed and read as pressed. */
  readonly pressed?: boolean;
  /** `danger`: the leave / hang-up control. */
  readonly tone?: 'default' | 'danger';
  readonly disabled?: boolean;
}

/**
 * CallControls — a call's controls as one toolbar of round buttons (one tab stop, arrows move), built from a list
 * so a team adds or removes a control without new UI: mute, camera, share screen, more, then leave in the danger
 * tone.
 *
 * Use when: the controls of a call or a live media session (CallStage, CallDock).
 * Don't use when: formatting or tool commands (Toolbar), or actions on a card (ActionBar).
 */
export interface CallControlsProps {
  readonly label: CopyText;
  readonly controls: readonly CallControlSpec[];
  readonly size?: 'sm' | 'md';
}

/** What every ActionSpec has: its words (or an icon-only button's name and tooltip), look and state. */
export interface ActionSpecBase {
  readonly id: string;
  /** The button's words, or an icon-only button's name (and tooltip). */
  readonly label: CopyText;
  readonly icon?: IconName;
  /** Default `secondary` (`ghost` for icon-only buttons). One `primary` per view at most. */
  readonly variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  /** Draw it as an IconButton (`icon` required); `label` stays its name. */
  readonly iconOnly?: boolean;
  readonly disabled?: boolean;
  readonly loading?: boolean;
  /** Id of what describes it ("Open" described by the card's title). */
  readonly describedBy?: string;
}

/** An action that does something: a Button (an IconButton with `iconOnly`). */
export interface ButtonActionSpec extends ActionSpecBase {
  readonly onSelect: () => void;
  readonly to?: never;
  /** To move focus to the button (after what it opened closes). */
  readonly ref?: Ref<HTMLButtonElement>;
}

/** An action that goes somewhere in the app: a Link (`to` from `paths.*`). */
export interface LinkActionSpec extends ActionSpecBase {
  readonly to: string;
  readonly onSelect?: never;
}

/** One action of an ActionBar (or of a card's actions), given as data: a button or a link. */
export type ActionSpec = ButtonActionSpec | LinkActionSpec;

/**
 * ActionBar — a row of actions on one thing: Buttons (or IconButtons for `iconOnly` actions), then an optional More
 * menu for the rest. A group named by `label`; the buttons wrap onto a second line when there is no room; `fill`
 * stacks them full width (a card's call to action).
 *
 * Use when: a card, row, notice or panel offers its actions (Edit, Delete, Open, Upgrade) and some may move into
 * More.
 * Don't use when: one action alone (a Button), a toolbar of formatting toggles with roving focus (Toolbar), or the
 * actions under a chat message (MessageActions).
 */
export interface ActionBarProps {
  /**
   * Names the group ("Actions for Research assistant"): a `role="group"`. Leave it out only where the bar is the
   * foot of something already named (a card's heading names its call to action).
   */
  readonly label?: CopyText;
  readonly actions: readonly ActionSpec[];
  /** Items of a trailing More menu. */
  readonly overflow?: readonly MenuItemSpec[];
  /** The More menu's name (default "More actions"). */
  readonly overflowLabel?: CopyText;
  /** Where the buttons sit in a wider row (default `start`; `center` under a centred column: a landing screen). */
  readonly align?: 'start' | 'center' | 'end';
  /** Each button takes the full width, stacked: a card's call to action (no More menu). */
  readonly fill?: boolean;
  /** Default `sm`. */
  readonly size?: 'sm' | 'md';
  /** Each action a full touch target whatever the pointer (Button's `touch`). */
  readonly touch?: boolean;
}

/**
 * CopyButton — a small icon button that copies a value (a token name, an id, a link) through the platform's
 * clipboard (the UiProvider host's `copyText`), then shows a tick and announces "Copied" (or the failure) once.
 *
 * Use when: one short value on screen should be copyable as it is shown (TokenValue uses it beside every value).
 * Don't use when: a value to hand on with its label (CopyField), a code block (CodeBlock has its own Copy), or a
 * message (MessageActions).
 */
export interface CopyButtonProps {
  /** The exact text put on the clipboard. */
  readonly value: string;
  /** Accessible name and tooltip, saying what is copied ("Copy --cc-color-accent"). */
  readonly label: CopyText;
  readonly size?: ControlSize;
}

/**
 * HelpButton — the "?" of a page header: an icon-only button that opens help (the help center, or the article about
 * the page on screen). With `unread` it wears an UnreadDot, and its words describe the button ("What's new has
 * updates"), so the news is heard as well as seen.
 *
 * Use when: the help entry point of a header or a toolbar.
 * Don't use when: a link to one article in content (HelpArticleList, Link), or any other icon-only action (IconButton).
 */
export interface HelpButtonProps extends PressableEvents, AriaRelations {
  /** The accessible name and tooltip ("Help", "Help with Chat"). */
  readonly label: CopyText;
  /** Shows the dot; these words describe the button while it shows. */
  readonly unread?: CopyText;
  readonly size?: ControlSize;
  readonly ref?: Ref<HTMLButtonElement>;
}

/** One link of a LegalLinks line: a page (`to`, from `paths.*`) or an action (`onSelect`: opens a dialog). */
export type LegalLinkSpec =
  | { readonly id: string; readonly label: CopyText; readonly to: string; readonly onSelect?: never }
  | { readonly id: string; readonly label: CopyText; readonly onSelect: () => void; readonly to?: never };

/**
 * LegalLinks — the small print's links in one quiet line (Terms · Privacy · Privacy choices): a named navigation
 * list, dot-separated, wrapping on narrow screens. A link opens a page; an action (Privacy choices) opens a dialog
 * and looks the same.
 *
 * Use when: the legal links at the foot of a page, a form or a dialog.
 * Don't use when: navigation between app pages (NavItem, Tabs), or a single inline link (Link).
 */
export interface LegalLinksProps {
  /** Names the navigation ("Legal"). */
  readonly label: CopyText;
  readonly links: readonly LegalLinkSpec[];
  /** Default `start`. */
  readonly align?: 'start' | 'center';
}

/**
 * ApprovalBatchBar — the actions on several selected approval requests: how many are selected, Approve (only the
 * low-risk ones: it says how many, and why the rest are left out), Reject (one comment for all) and Clear.
 *
 * Use when: a queue of approval requests with selection (the approvals center).
 * Don't use when: one request (its card's buttons), any other bulk selection (a DataTable's bulk actions).
 */
export interface ApprovalBatchBarProps {
  /** How many are selected. */
  readonly selected: number;
  /** Of those, how many may be approved together (low risk). */
  readonly approvable: number;
  /** Absent: no bulk Approve (`approvals.bulkApprove` off). */
  readonly onApprove?: () => void;
  readonly onReject: () => void;
  readonly onClear: () => void;
  /** A batch is being sent. */
  readonly busy?: boolean;
}

// @gen:props:actions

/* ───────────────────────────── content ───────────────────────────── */

export interface IconProps {
  readonly name: IconName;
  readonly size?: IconSize;
  /** Omit for decorative icons (aria-hidden); set for meaningful standalone icons. */
  readonly label?: CopyText;
}

/**
 * Wordmark — the product's name as the brand sets it: 'Cuck' in the text ink and 'CODE' in the red thread, the
 * display face at its heaviest weight. `lg` is a large appearance (the welcome screen, About, the intro): the mark
 * stands in for the O of the second word where the brand's `wordmark.eyeO` allows, else stands before the words.
 * `md` is the small lockup: plain letters (the eye only under `eyeO: 'always'`), the mark before them on `withMark`.
 *
 * Use when: the product's name is shown as a brand moment (a hero, About, a splash).
 * Don't use when: the name inside a sentence or a title (copy's `{appName}`), or the mark alone (BrandMark).
 */
export interface WordmarkProps {
  /** md (default): a small lockup; lg: a large appearance. */
  readonly size?: 'md' | 'lg';
  /** `md` only: the mark before the words. */
  readonly withMark?: boolean;
  /** Decorative when adjacent text already names the app. */
  readonly decorative?: boolean;
}

export interface BrandMarkProps {
  /** sm, md (default), lg; `fill`: the size of its container (the intro's splash sizes it to the window). */
  readonly size?: ControlSize | 'fill';
  /** Decorative when adjacent text already names the app. */
  readonly decorative?: boolean;
  /**
   * `brand` (default): the logo art as the brand drew it, in its light or dark variant. `accent`: the logo's shape
   * in one ink, the accent token (the small signature beside the latest reply). `ink`: the same shape in the
   * muted ink (the quiet signature beside every other reply: one accent moment per view).
   */
  readonly ink?: 'brand' | 'accent' | 'ink';
  /**
   * `brand` ink only: always the light or the dark art, whatever the theme (inside a SchemeScope, which the theme
   * cannot see). Omitted: the variant for the resolved theme. The one-ink marks follow a SchemeScope by themselves.
   */
  readonly scheme?: 'light' | 'dark';
}

export interface TextProps {
  readonly children: ReactNode;
  readonly as?: 'p' | 'span' | 'div' | 'strong' | 'em' | 'small' | 'time' | 'label';
  readonly size?: TypeScaleStep;
  readonly weight?: FontWeightName;
  readonly tone?: TextTone;
  readonly mono?: boolean;
  /** true = single line with ellipsis; a number = line clamp. */
  readonly truncate?: boolean | number;
  /**
   * Plain preformatted text (a licence notice, a log): keeps its line breaks and runs of spaces, and still wraps
   * lines too long for the container. Ignored with `truncate`, which is one line or a clamp by definition.
   */
  readonly preserveLines?: boolean;
  readonly align?: 'start' | 'center' | 'end';
  readonly id?: string;
  readonly dateTime?: string;
  readonly htmlFor?: string;
}

export interface HeadingProps {
  readonly level: 1 | 2 | 3 | 4 | 5 | 6;
  readonly children: ReactNode;
  readonly size?: TypeScaleStep;
  /** Defaults to semibold; a large display title (a welcome) may be lighter. */
  readonly weight?: FontWeightName;
  /**
   * One line with an ellipsis (a title bar with no room for a second line). The whole text stays in the heading
   * (screen readers read it all); use only where the same text is shown in full elsewhere.
   */
  readonly truncate?: boolean;
  readonly id?: string;
  /** -1 makes the heading a programmatic focus target (RouteFocus). */
  readonly tabIndex?: -1;
  readonly ref?: Ref<HTMLHeadingElement>;
}

export interface BadgeProps {
  readonly children: CopyText | number;
  readonly tone?: Tone;
}

export interface AvatarProps {
  readonly label: CopyText;
  readonly icon?: IconName;
  readonly initials?: string;
  /**
   * A picture (a blob: or same-origin URL, e.g. from `ApiClient.fetchImage`), cropped to the circle. While it loads,
   * or if it fails, the initials (or icon) show instead.
   */
  readonly src?: string;
  readonly tone?: Tone;
  readonly size?: ControlSize;
  /**
   * The person's presence: a PresenceDot at the picture's bottom end, with its own shape per state. The avatar's
   * name then says it too ("Ada Lovelace, away").
   */
  readonly presence?: Presence;
}

/**
 * A round control showing an Avatar (the signed-in user's picture in a title bar): its accessible name is `label`
 * (say what it opens, e.g. "Profile and settings"), and the picture inside is decorative.
 */
export interface AvatarButtonProps extends PressableEvents, AriaRelations {
  readonly label: CopyText;
  readonly avatar: Omit<AvatarProps, 'label' | 'size' | 'presence'>;
  readonly size?: ControlSize;
  /**
   * While there is news behind the menu this opens: an UnreadDot on the picture's corner whose words become the button's
   * description (the HelpButton's pattern, for a layout where the "?" lives inside the account menu).
   */
  readonly unread?: CopyText;
  readonly id?: string;
  readonly ref?: Ref<HTMLButtonElement>;
}

export interface KbdProps {
  /** Platform-neutral chord, e.g. 'Mod+Shift+K'; rendered with ⌘/Ctrl glyphs from the catalog. */
  readonly chord: string;
  /**
   * `keycap` (default): each key in a small bordered cap. `plain`: the key names in the surrounding text's own
   * size and ink, for a quiet hint inside a sentence ("Enter to send").
   */
  readonly variant?: 'keycap' | 'plain';
}

export interface SpinnerProps {
  readonly size?: ControlSize;
  /** Announced name; omit when an enclosing region already has aria-busy + a label. */
  readonly label?: CopyText;
}

export interface SwellIndicatorProps {
  /**
   * Text shown beside the watcher and read in its place (e.g. "Working…"). Omit for the bare, decorative watcher
   * and name the state another way (VisuallyHidden, an aria-busy region). Never a live region.
   */
  readonly label?: CopyText;
  /** The small mark for dense rows (a still-streaming conversation in the sidebar). */
  readonly compact?: boolean;
}

export interface SkeletonProps {
  readonly shape?: 'text' | 'block' | 'circle';
  readonly lines?: number;
  readonly size?: ControlSize;
}

/** A status in words with a toned dot before it ("Running", "Failed"). The words carry it; the dot only echoes it. */
export interface StatusIndicatorProps {
  readonly children: ReactNode;
  readonly tone?: Tone;
}

export interface DescriptionItem {
  readonly id: string;
  readonly term: ReactNode;
  readonly details: ReactNode;
}

/**
 * DescriptionList — term → details pairs (a <dl>). `stacked` puts each term over its details in a responsive grid,
 * `columns` side by side in two aligned columns, `properties` is a record's fields: the term in a column beside its
 * value while both fit (above it in a narrow panel), every row a touch target tall so inline controls line up.
 *
 * Use when: facts about one thing (a file's details, an event, a task's status, assignee and due date — the details
 * may be the control that edits the value; give the control the same label with `hideLabel`).
 * Don't use when: a form to fill in and submit (Form), facts in a line (MetaLine), many records (DataTable).
 */
export interface DescriptionListProps {
  readonly items: readonly DescriptionItem[];
  readonly layout?: 'stacked' | 'columns' | 'properties';
  /** Names the list ("Task properties"). */
  readonly label?: CopyText;
}

/** A toggle revealing a panel below it (the library's stand-in for <details>). */
export interface DisclosureProps {
  /** Its toggle is a full touch target whatever the pointer (a phone-only view). */
  readonly touch?: boolean;
  readonly showLabel: CopyText;
  readonly hideLabel: CopyText;
  readonly children: ReactNode;
  readonly defaultOpen?: boolean;
  /**
   * Mount the panel's content only once it is first opened (then keep it): for long, rarely opened content repeated
   * many times on a page (every colour's contrast pairs). Default false: the content is in the DOM, hidden.
   */
  readonly lazy?: boolean;
  /**
   * Controlled: whether it is open (with `onOpenChange`), for state kept outside it (a virtualized row that unmounts
   * and comes back). Absent: it keeps its own, starting from `defaultOpen`.
   */
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
}

export interface DividerProps {
  readonly orientation?: 'horizontal' | 'vertical';
}

export interface VisuallyHiddenProps {
  readonly children: ReactNode;
  readonly as?: 'span' | 'div' | 'h1' | 'h2' | 'label';
  readonly id?: string;
}

export interface CodeBlockProps {
  /** Its controls (copy, show more) are full touch targets whatever the pointer (a phone-only view). */
  readonly touch?: boolean;
  /** Language label (e.g. 'typescript'); shown and used for the region's accessible name. */
  readonly language?: string;
  /** Raw code for copy-to-clipboard (copied synchronously in the click handler). */
  readonly code: string;
  /** Highlighted content (`syn-*` spans) from the markdown adapter. */
  readonly children: ReactNode;
  /** Lines shown before "Show more" (stepwise expansion, capped). */
  readonly collapsedLines?: number;
  /** Persisted expansion state across virtualization unmounts (RowUiStore). */
  readonly expandedSteps?: number;
  readonly onExpandedStepsChange?: (steps: number) => void;
}

export interface TableProps {
  readonly children: ReactNode;
  /** Accessible name for the scrollable table region. */
  readonly label?: CopyText;
}
export interface TableSectionProps {
  readonly children: ReactNode;
}
export interface TableCellProps {
  readonly children?: ReactNode;
  readonly header?: boolean;
  readonly align?: 'start' | 'center' | 'end';
}

/** One line of a ProfileCard's details: a decorative icon and its text (data or copy). */
export interface ProfileMetaRow {
  readonly id: string;
  readonly icon?: IconName;
  readonly content: ReactNode;
}

/**
 * ProfileCard — a person at a glance: avatar, name (a heading), an optional subtitle, a presence slot, detail
 * rows and an actions slot. Content only: put it in a HoverCard, a Popover, a Sheet or a page.
 *
 * Use when: showing who someone is where their name appears (a hover on a message author, a member list's
 * detail panel, the people directory).
 * Don't use when: you need only the picture (Avatar) or a name and status in a row (Avatar beside Text and
 * StatusIndicator).
 */
export interface ProfileCardProps {
  /** The person's name (data). */
  readonly name: string;
  /** Picture, initials or icon; the card names it by `name`. */
  readonly avatar?: Omit<AvatarProps, 'label' | 'size'>;
  /** A short line under the name: their role, handle or team (data or copy). */
  readonly subtitle?: ReactNode;
  /** Presence or status, e.g. a StatusIndicator ("Online"). */
  readonly presence?: ReactNode;
  readonly meta?: readonly ProfileMetaRow[];
  /** Buttons at the card's foot ("Message", "View profile"). */
  readonly actions?: ReactNode;
  /** Level of the name heading (default 3). */
  readonly headingLevel?: 2 | 3 | 4;
}

/** One node of a Tree. A node with `children` (even empty) is a parent that expands and collapses. */
export interface TreeNode {
  readonly id: string;
  /** Data or copy (a folder's name); typeahead matches its start. */
  readonly label: string;
  readonly icon?: IconName;
  readonly children?: readonly TreeNode[];
  readonly disabled?: boolean;
  /**
   * A count at the row's end (a CountBadge, `neutral` unless `emphasis`), describing the item: unread mail in a
   * mailbox, files in a folder. Nothing is drawn for 0.
   */
  readonly count?: number;
  /** The count in words for assistive technology (default the catalog's "{count} unread"). */
  readonly countLabel?: CopyText;
  /** A coloured dot before the label (a label's or an account's colour): decoration, the label names it. */
  readonly tone?: Tone;
  /** The label in the semibold weight (a mailbox with unread mail): never colour alone. */
  readonly emphasis?: boolean;
}

/**
 * Tree — a hierarchical list with one tab stop (APG tree view, single selection): Up/Down move, Right expands
 * or enters a parent, Left collapses or goes to the parent, Home/End, `*` expands the siblings, typing jumps to
 * the next item starting with those letters, Enter or Space selects.
 *
 * Use when: the content is a real hierarchy the user browses and picks from (folders in Files, a document's
 * outline, nested channels).
 * Don't use when: the list is flat (VirtualList), it is site navigation (NavItem or Breadcrumbs), or the
 * nesting is one level of show/hide (Disclosure).
 */
export interface TreeProps {
  /** Names the tree ("Folders"). */
  readonly label: CopyText;
  readonly nodes: readonly TreeNode[];
  readonly selectedId?: string | null;
  /** Called when a node is selected (Enter, Space or a click). */
  readonly onSelect?: (node: TreeNode) => void;
  /** Controlled expansion; omit to let the tree keep its own (seeded by `defaultExpandedIds`). */
  readonly expandedIds?: readonly string[];
  readonly defaultExpandedIds?: readonly string[];
  readonly onExpandedChange?: (expandedIds: readonly string[]) => void;
}

/* ───────────────────────────── chat kit: assistant parts (packages/chat-ui/src) ───────────────────────────── */

/** Where a streamed part of a reply is: still arriving, finished, or cut short (the user stopped the reply). */
export type ChatPartStatus = 'streaming' | 'complete' | 'stopped';

/**
 * ThinkingBlock — the model's reasoning (a `thinking` MessagePart), collapsed under a one-line summary. While it
 * streams the summary says "Thinking…" (the reply's own mark beside it is the eye that watches), with the newest line
 * of reasoning under it; once done it says how long it took ("Thought for 12 seconds"). The summary is the toggle (Base UI Collapsible:
 * `aria-expanded`); the panel shows whatever the app rendered, so markdown, code, math and diagrams all work.
 *
 * Use when: showing a reply's reasoning above its answer.
 * Don't use when: hiding ordinary content behind a toggle (use Disclosure) or showing a tool run (use ToolCallCard).
 */
export interface ThinkingBlockProps {
  readonly status: ChatPartStatus;
  /** How long it thought (`durationMs` of the `thinking` part); the summary says it once complete. */
  readonly durationMs?: number;
  /** While streaming: the newest line of the reasoning as plain text, shown on one line under the summary. */
  readonly latestLine?: string;
  /**
   * While streaming: how long it has been thinking so far, said in the summary ("Thinking… 0:12") so a long think
   * reads as working, never as stuck. The app ticks it; omitted, the summary is "Thinking…".
   */
  readonly elapsedMs?: number;
  /** The reasoning, rendered by the app (the markdown worker's output). */
  readonly children: ReactNode;
  readonly defaultOpen?: boolean;
  /** Controlled open state: persist it across virtualization unmounts (like CodeBlock's expansion). */
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
}

export type ToolCallStatus = 'running' | 'done' | 'error';

/**
 * ToolCallCard — one tool the model called (a `tool_call` part and its `tool_result`): the tool's name, its status
 * in an icon and words (running, done, failed), how long it took, and, behind the card's header toggle, the
 * arguments and the result in CodeBlocks (JSON is pretty-printed for reading; Copy copies that text). `children`
 * replaces the result block with a rendered view (a table, an image, markdown).
 *
 * Use when: a reply shows the tools it used.
 * Don't use when: showing code the user asked for (use CodeBlock) or reasoning (use ThinkingBlock).
 */
export interface ToolCallCardProps {
  /** The tool's name as the model called it (`tool_call` `name`): data, shown as code. */
  readonly name: string;
  readonly status: ToolCallStatus;
  /** JSON-encoded arguments (`tool_call` `input`). */
  readonly input: string;
  /** What the tool answered (`tool_result` `output`), text or JSON text; absent while it runs. */
  readonly output?: string;
  /** How long the call took, in milliseconds. */
  readonly durationMs?: number;
  /** A rendered result shown instead of the raw `output` block. */
  readonly children?: ReactNode;
  readonly defaultOpen?: boolean;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
}

/**
 * A source a reply cites: the `citation` MessagePart's fields, plus an optional favicon already resolved through
 * the media proxy (a blob: or same-origin URL). Without one, the domain's initial stands in.
 */
export interface CitationSource {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly snippet?: string;
  readonly iconSrc?: string;
}

/**
 * CitationChip — an inline, numbered citation marker ("1") in a reply's text. It is a link to the source (opened
 * through the platform's external-link policy); hovering or focusing it shows a preview card with the title,
 * domain and snippet (Base UI PreviewCard). Its accessible name says "Source 1: <title>".
 *
 * Use when: marking which source backs a sentence, next to a SourceList.
 * Don't use when: linking ordinary text (use Link external) or counting things (use Badge).
 */
export interface CitationChipProps {
  /** 1-based number of the source in the reply's SourceList. */
  readonly index: number;
  readonly source: CitationSource;
}

/**
 * SourceList — the sources under a reply, numbered to match its CitationChips: a favicon (or the domain's
 * initial), the title as an external Link and the domain.
 *
 * Use when: listing the sources a reply relied on.
 * Don't use when: listing navigation or arbitrary links (use Stack with Link) or files (use AttachmentTile).
 */
export interface SourceListProps {
  readonly sources: readonly CitationSource[];
  /** The list's name; defaults to "Sources". */
  readonly label?: CopyText;
  /** Open on first render (default collapsed to its one-line strip). */
  readonly defaultOpen?: boolean;
}

/** What a chip or tile shows about a file: the contract `Attachment`'s name, type, size and (images) pixel size. */
export type AttachmentFile = Pick<Attachment, 'name' | 'mimeType' | 'sizeBytes' | 'width' | 'height'>;

/**
 * AttachmentChip — one file in the composer (or a sent message): a thumbnail for images or an icon by file kind,
 * the name, its kind and size, and a Remove button. While uploading, a progress bar and the percentage replace
 * the size; a failure shows why (with Retry when `onRetry` is set).
 *
 * Use when: showing files attached to a draft, before or while they upload.
 * Don't use when: showing files inside a sent message (use AttachmentTile).
 */
export interface AttachmentChipProps {
  readonly file: AttachmentFile;
  /** An image preview already resolved (blob: or same-origin URL, e.g. a local object URL or the media proxy). */
  readonly previewSrc?: string;
  /** Upload progress from 0 to 1, while uploading. */
  readonly progress?: number;
  /** The upload failed: catalog text saying why (e.g. by error code). */
  readonly error?: CopyText;
  readonly onRemove?: () => void;
  readonly onRetry?: () => void;
}

/** One file inside an AttachmentTile. */
export interface AttachmentItem {
  readonly id: string;
  readonly file: AttachmentFile;
  /** Images: a resolved preview (blob: or same-origin URL); until then a placeholder shows. */
  readonly previewSrc?: string;
}

/**
 * AttachmentTile — the files inside a message: images in a grid of up to four (the fourth says "+N" when there are
 * more), other files as cards with their kind and size. With `onOpen` each image and card is a button.
 *
 * Use when: showing what a sent message carries.
 * Don't use when: editing a draft's files (use AttachmentChip) or showing a single figure in content (markdown).
 */
export interface AttachmentTileProps {
  readonly attachments: readonly AttachmentItem[];
  /** Open one file (a lightbox for images, a download or preview for files). */
  readonly onOpen?: (id: string) => void;
}

/**
 * BranchNavigator — "‹ 2 / 3 ›": steps between the versions of a message (edits and regenerations, the contract's
 * `MessageVersions`). The counter is read as "Version 2 of 3", and the new position is announced after a step.
 * The buttons stay focusable at either end (aria-disabled), so focus never drops.
 *
 * Use when: a message has sibling versions.
 * Don't use when: paging through a list (use PageEdge) or switching views (use Tabs or SegmentedControl).
 */
export interface BranchNavigatorProps {
  readonly versions: MessageVersions;
  /** The new 0-based index. */
  readonly onChange: (index: number) => void;
}

export type FeedbackValue = 'up' | 'down';

/** One follow-up reason offered after a thumbs-down. */
export interface FeedbackReason {
  readonly id: string;
  readonly label: CopyText;
}

/**
 * FeedbackButtons — thumbs up and down on a reply: a toggle group (Base UI ToggleGroup: arrow keys move between
 * them, each is `aria-pressed`; pressing the pressed one clears it). After a thumbs-down, a "Tell us why" menu
 * offers reasons (single choice) when `onReasonChange` is set.
 *
 * Use when: asking how good a reply was.
 * Don't use when: choosing between options (use SegmentedControl) or reacting with emoji.
 */
export interface FeedbackButtonsProps {
  readonly value: FeedbackValue | null;
  readonly onChange: (value: FeedbackValue | null) => void;
  /** The reasons offered after a thumbs-down; the library's defaults when omitted. */
  readonly reasons?: readonly FeedbackReason[];
  /** The chosen reason's id. */
  readonly reason?: string | null;
  /** Set to offer reasons after a thumbs-down. */
  readonly onReasonChange?: (id: string) => void;
}

/** A short label on a model ("Fast", "Beta"): the app maps the model's flags to catalog text. */
export interface ModelBadge {
  readonly label: CopyText;
  readonly tone?: Tone;
}

/** One model in a ModelPicker. Names and descriptions are server data. */
export interface ModelOption {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly badges?: readonly ModelBadge[];
  /** Set when the model can't be chosen: why (catalog text). The option is still read, never selected. */
  readonly disabledReason?: CopyText;
}

/**
 * ModelPicker — choose the model for a conversation: a select (Base UI Select: listbox with arrow keys, typeahead,
 * Escape) whose trigger shows the chosen model's name, and whose options show a name, a short description, badges
 * and, for unavailable models, the reason. `placement="composer"` is a small quiet chip that fits a
 * ComposerField's actions; `header` suits a title bar.
 *
 * Use when: switching which model answers.
 * Don't use when: picking a plain value in a form (use Select) or acting on something (use Menu).
 */
export interface ModelPickerProps {
  /** Accessible name of the picker ("Model"). */
  readonly label: CopyText;
  readonly value: string;
  readonly models: readonly ModelOption[];
  readonly onChange: (id: string) => void;
  readonly placement?: 'composer' | 'header';
  readonly disabled?: boolean;
}

/**
 * MessageActions — the row of actions under a message: Copy (through the platform clipboard, with a check and an
 * announcement), Regenerate, Edit, FeedbackButtons and a More menu for extra items. On the compact layout (and
 * with `overflow="menu"`) Regenerate and Edit move into the More menu, so the row stays one short line. It is a
 * named group; each control is its own tab stop.
 *
 * Use when: offering per-message actions in a chat timeline.
 * Don't use when: a toolbar acts on a selection or document (use Inline with IconButtons, or a Menu).
 */
export interface MessageActionsProps {
  /** The group's name; defaults to "Message actions". */
  readonly label?: CopyText;
  /** The message's plain text: shows Copy. */
  readonly copyText?: string;
  readonly onRegenerate?: () => void;
  readonly onEdit?: () => void;
  readonly feedback?: FeedbackButtonsProps;
  /** Extra actions at the end of the More menu (delete, share…). */
  readonly moreItems?: readonly MenuItemSpec[];
  /** `auto` (default): Regenerate and Edit move into More on the compact layout. `menu`: always. `inline`: never. */
  readonly overflow?: 'auto' | 'menu' | 'inline';
}

/** Whether a person is reachable now. Each state has its own SHAPE as well as colour (never colour alone). */
export type Presence = 'online' | 'away' | 'busy' | 'offline';

/**
 * PresenceDot — a person's presence as a small mark with its own shape per state (a filled disc for online, a
 * crescent for away, a disc with a bar for busy, a hollow ring for offline) and a spoken label ("Away").
 *
 * Use when: presence stands on its own, next to a name in a list row or a profile header.
 * Don't use when: it belongs to a picture (use `Avatar presence`, which names it with the person), or the state
 * is a task's rather than a person's (use `StatusIndicator`).
 */
export interface PresenceDotProps {
  readonly presence: Presence;
  readonly size?: 'sm' | 'md';
}

/** One person in an AvatarGroup: the Avatar fields, with a stable id. */
export interface AvatarGroupPerson extends Omit<AvatarProps, 'size' | 'presence'> {
  readonly id: string;
}

/**
 * AvatarGroup — a short row of overlapping avatars, then "+N" for the people beyond `max`. One image to assistive
 * technology, named by the people it shows ("Ada, Grace and 3 others"; with `label`, "Editors: Ada…").
 *
 * Use when: a compact "who is here" for a conversation, a document's editors or a channel's members.
 * Don't use when: each person is something the user acts on (list them, each with its own control), or there
 * is one person (use `Avatar`).
 */
export interface AvatarGroupProps {
  readonly people: readonly AvatarGroupPerson[];
  /** Avatars drawn before the "+N" overflow (default 4). */
  readonly max?: number;
  readonly size?: ControlSize;
  /** What the group is ("Editors"): the accessible name then reads "Editors: Ada, Grace and 3 others". */
  readonly label?: CopyText;
}

/**
 * CountBadge — an unread or pending count as a small accent pill, capped at "99+". The digits are drawn for sighted
 * users; assistive technology reads a worded description with the real count ("120 unread").
 *
 * Use when: a count of new or unread things standing on its own, beside a row's title.
 * Don't use when: the count belongs to a control (give `NavItem`, `NavAction` or `IconButton` a `badge`, which
 * describes the control by it), or the chip is a status word (use `Badge`).
 */
export interface CountBadgeProps {
  /** Nothing is drawn for 0 or less. */
  readonly count: number;
  /** Highest count drawn as digits; above it the badge reads "{max}+" (default 99). */
  readonly max?: number;
  /** What the count is, for assistive technology; defaults to the catalog's "{count} unread". */
  readonly description?: CopyText;
  /** `accent` (default): the accent pill. `neutral`: a quiet tint, for counts that are not news (totals). */
  readonly tone?: 'accent' | 'neutral';
}

/** One event on a Timeline: the ActivityList item, plus an optional icon in its node. */
export interface TimelineEvent extends ActivityItemData {
  /** Drawn inside a larger node instead of the dot (the event's kind: a deploy, a message, an alert). */
  readonly icon?: IconName;
}

/**
 * Timeline — events in order down a connector line: the time at the start, a toned node, then the title and an
 * optional detail. It extends ActivityList (the same item data, plus an icon): ActivityList stays the compact,
 * newest-first feed inside a dashboard Tile; Timeline is the full history of one thing, in the order given.
 *
 * Use when: the history of one object (a deploy, an order, a ticket) on a page or in a panel.
 * Don't use when: a short recent-activity feed in a dashboard tile (use `ActivityList`), or a conversation.
 */
export interface TimelineProps {
  readonly items: readonly TimelineEvent[];
  /** Names the list for assistive technology ("Deploy history"). */
  readonly label?: CopyText;
  /** How each time is written: `time` (2:38 PM, one day's events), `date`, or `dateTime` (default). */
  readonly timeFormat?: 'time' | 'date' | 'dateTime';
}

export type SortDirection = 'ascending' | 'descending';

export interface DataTableSort {
  readonly columnId: string;
  readonly direction: SortDirection;
}

/** One DataTable column: its header, how a row's cell renders and, to make it sortable, the value it sorts by. */
export interface DataTableColumn<T> {
  readonly id: string;
  readonly header: CopyText;
  readonly cell: (row: T) => ReactNode;
  /** Makes the column sortable: numbers sort numerically, strings in the catalog locale's order. */
  readonly sortValue?: (row: T) => number | string;
  readonly align?: 'start' | 'center' | 'end';
  /** The cell names its row (a `th scope="row"`): usually the first text column. */
  readonly rowHeader?: boolean;
}

/** Row selection: a checkbox per row and a select-all checkbox in the header. */
export interface DataTableSelection<T> {
  readonly selectedIds: ReadonlySet<string>;
  readonly onChange: (selectedIds: ReadonlySet<string>) => void;
  /** The row checkbox's name ("Select Ada Lovelace"). */
  readonly rowLabel: (row: T) => CopyText;
}

/**
 * DataTable — a Table with behaviour: sortable columns (header buttons, `aria-sort`), optional row selection with
 * select-all, a header that stays in view while the body scrolls (`maxHeight`), an empty state and skeleton
 * rows while loading.
 *
 * Use when: records the user compares, sorts or picks several of (members, files, invoices).
 * Don't use when: a static table of figures or markdown content (use `Table`), or a long single-select list
 * (use `VirtualList`).
 */
export interface DataTableProps<T> {
  /** Names the table and its scrolling region. */
  readonly label: CopyText;
  readonly columns: readonly DataTableColumn<T>[];
  readonly rows: readonly T[];
  readonly getRowId: (row: T) => string;
  /** Controlled sort. Omit it and the table keeps its own, starting at `defaultSort`. */
  readonly sort?: DataTableSort | null;
  readonly defaultSort?: DataTableSort;
  readonly onSortChange?: (sort: DataTableSort) => void;
  readonly selection?: DataTableSelection<T>;
  /** Skeleton rows instead of `rows` (the table is `aria-busy`). */
  readonly loading?: boolean;
  /** Shown in the body when there are no rows. */
  readonly empty?: EmptyStateProps;
  /** Caps the height (in rows of `--cc-layout-min-row`): the body scrolls under a sticky header. */
  readonly maxHeight?: 'sm' | 'md' | 'lg';
}

/** One notification in a NotificationList. Title and body are data (server text), rendered as-is. */
export interface NotificationItemData {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  /** When it happened (ISO 8601): shown as a short date and time in the catalog's locale, in a <time>. */
  readonly at: string;
  /** Unread rows read "Unread" to screen readers, carry a dot and a heavier title, and offer "Mark as read". */
  readonly unread: boolean;
  /** What it is about (a mention, a reply…), drawn at the row's start. */
  readonly icon?: IconName;
}

/**
 * NotificationList — the notification center's list, newest first: per row an icon, the title, a two-line excerpt
 * of the body and the time. Unread rows are marked by a dot, a heavier title and the word "Unread" for screen
 * readers (never by colour alone) and get a "Mark as read" button. With `onOpen` each row is a button that opens
 * what it is about.
 *
 * Use when: listing a user's notifications (a popover, a sheet or a page), with read state and per-item actions.
 * Don't use when: a feed of past events with no read state (ActivityList, Timeline), or messages in a conversation
 * (the chat kit).
 */
export interface NotificationListProps {
  /** Names the list ("Notifications"). */
  readonly label: CopyText;
  readonly items: readonly NotificationItemData[];
  /** The user activated a row: open what it is about (and mark it read). Omit for rows that are not buttons. */
  readonly onOpen?: (id: string) => void;
  /** The user pressed an unread row's "Mark as read". Omit to show no such button. */
  readonly onMarkRead?: (id: string) => void;
}

/**
 * FileTile — one file or folder in a file browser: a preview (an image's resolved picture, or the icon for its
 * kind), the name, and a details line (its kind and size, then `detail`). The whole tile opens it: the name is
 * the control, and its hit area covers the tile; `actions` sit above that, at the end. `tile` is a card for a
 * grid; `row` is one line for a list.
 *
 * Use when: browsing stored files and folders (Files, a document picker, a project's assets).
 * Don't use when: files on a draft or in a message (AttachmentChip, AttachmentTile), or records to sort and
 * compare in columns (DataTable).
 */
export interface FileTileProps {
  /** The file's or folder's name (data). */
  readonly name: string;
  readonly kind: 'folder' | 'file';
  /** Files: picks the icon and the kind word ("PDF"). */
  readonly mimeType?: string;
  /** Files: shown after the kind ("2.4 MB"). */
  readonly sizeBytes?: number;
  /** The rest of the details line (when it changed, how many items a folder holds): data or copy. */
  readonly detail?: string;
  /** Images: a resolved preview (blob: or same-origin URL); the kind's icon shows until it loads. */
  readonly previewSrc?: string;
  /** `tile` (default): a card with a large preview, for grids. `row`: one line, for lists. */
  readonly layout?: 'tile' | 'row';
  /** Opens it (a folder, a preview, the details). The control is named by `name`, described by the details. */
  readonly onOpen: () => void;
  /** Reports that the user may be about to open it (pointer resting, focus, a touch or a press), keyed by the item. */
  readonly openIntent?: OpenIntent | undefined;
  /** Controls at the end, above the open control: usually a Menu of the item's actions. */
  readonly actions?: ReactNode;
}

/** A local date and wall-clock time, `YYYY-MM-DDTHH:mm` (24-hour), with no time zone: where a schedule view puts it. */
export type IsoDateTime = string;

/**
 * One event in a schedule view (TimeGrid, MonthGrid, AgendaList). Times are LOCAL wall-clock values: the caller
 * converts its instants to the user's time zone first, so the views never shift a day and screenshots are stable.
 */
export interface ScheduleEvent {
  readonly id: string;
  /** Data: rendered as given. */
  readonly title: string;
  /** Timed: the local start (`YYYY-MM-DDTHH:mm`). All-day: the first day (`YYYY-MM-DD`). */
  readonly start: IsoDateTime;
  /** Timed: the local end, after `start`. All-day: the day AFTER the last day (exclusive, as in iCalendar). */
  readonly end: IsoDateTime;
  readonly allDay?: boolean;
  /** Decoration only (a tinted fill and an edge stripe); never the only way to tell events apart. */
  readonly tone?: Tone;
  /** A quieter line under the title: a place, a room (data). */
  readonly detail?: string;
}

/** What the schedule views share: the events, their details popover and "now". */
interface ScheduleViewBase {
  /** The events to place; any order. Events outside the shown days are ignored. */
  readonly events: readonly ScheduleEvent[];
  /**
   * The content of the popover an event opens (details and actions). `close` closes it, e.g. before an action
   * opens a dialog. Without it, events are shown but are not buttons.
   */
  readonly renderEventDetails?: (event: ScheduleEvent, close: () => void) => ReactNode;
  /** "Now" (`YYYY-MM-DDTHH:mm`): marks today and draws the current-time line. Default: the clock, each minute. */
  readonly now?: IsoDateTime;
}

/** An empty stretch of a TimeGrid the user picked: its local start and end. */
export interface TimeSlot {
  readonly start: IsoDateTime;
  readonly end: IsoDateTime;
}

/**
 * TimeGrid — the day and week time grid of a calendar: one column per day, hour rows, an all-day lane on top and a
 * current-time line in today's column. Overlapping events sit side by side; events of a day or longer, and all-day
 * ones, go in the lane; a timed event across midnight shows in both days. Each event is a button named with its
 * time range (Intl) that opens `renderEventDetails` in a popover. With `onSlotSelect` the empty slots are an APG
 * grid (one tab stop: arrows by slot and day, mirrored in right-to-left text; Home/End to the row's ends;
 * Page Up/Down by four hours; Enter or Space picks the slot). The hours scroll inside the grid.
 *
 * Use when: a day or a week of timed events (a calendar's Day and Week views, a booking day).
 * Don't use when: a whole month (MonthGrid); a list of upcoming events (AgendaList); picking one date
 * (Calendar, DatePicker).
 */
export interface TimeGridProps extends ScheduleViewBase {
  /** Names the grid and its events region ("Week of October 12"). */
  readonly label: CopyText;
  /** The columns, in order (one day for a Day view, seven for a Week view). */
  readonly days: readonly IsoDate[];
  /** Makes empty slots pressable (create an event there). Omit for a read-only grid. */
  readonly onSlotSelect?: (slot: TimeSlot) => void;
  /** Read after a slot's time, saying what picking it does ("Press Enter to add an event"). */
  readonly slotHint?: CopyText;
  /** Minutes per slot row: 60 (default) or 30. */
  readonly slotMinutes?: 30 | 60;
  /** The hour shown at the top at first; default 8, or an hour before now when today is shown and later. */
  readonly scrollToHour?: number;
}

/**
 * MonthGrid — a calendar month as six weeks of day cells, each with its first events as chips and "+N more". The
 * week starts on the locale's first day; days outside the month are muted; today is marked. The days are an APG grid
 * with one tab stop (arrows by day and week, mirrored in right-to-left text; Home/End to the week's ends). A day's
 * name says its date and how many events it has; Enter or Space on it calls `onDaySelect` (open that day). A
 * pointer can also open an event's popover straight from its chip.
 *
 * Calendar is a date PICKER (one button per day, no content, a selected value), so a month of events is this
 * component instead; both share the month and week logic in `packages/ui/src/lib/dates.ts`.
 *
 * Use when: a month of events at a glance (a calendar's Month view).
 * Don't use when: picking a date (Calendar, DatePicker); timed detail (TimeGrid); a list (AgendaList).
 */
export interface MonthGridProps extends ScheduleViewBase {
  /** Names the grid ("October 2026"). */
  readonly label: CopyText;
  /** Any date in the month to show. */
  readonly month: IsoDate;
  /** The day that holds the tab stop at first; default today when it is in the month, else the 1st. */
  readonly focusDate?: IsoDate;
  /** A day was picked (Enter, Space, or a click on its number). */
  readonly onDaySelect?: (date: IsoDate) => void;
  /** Chips per day before "+N more"; default 3. */
  readonly maxEventsPerDay?: number;
}

/**
 * AgendaList — upcoming events as a list grouped by day: a heading per day (its date, and "Today"), then one row per
 * event with its time range (or "All day"), title and detail. Days without events are left out; an all-day event of
 * several days is listed on each of them. Each row opens `renderEventDetails` in a popover.
 *
 * Use when: a calendar's Agenda view, a phone's list of what is next, "this week" in a side panel.
 * Don't use when: the events' positions in the day matter (TimeGrid) or a month at a glance (MonthGrid).
 */
export interface AgendaListProps extends ScheduleViewBase {
  /** Names the list. */
  readonly label: CopyText;
  /** The days to list, in order. */
  readonly days: readonly IsoDate[];
  /** Level of the day headings: 2 under a page h1 (default), 3 inside a section. */
  readonly headingLevel?: 2 | 3;
}

/**
 * WeekStrip — a row of days (weekday and date) to pick one from, scrolling sideways when it does not fit. Days with
 * events show a dot and say so; today is marked. One tab stop; arrows move between days (Base UI ToggleGroup) and
 * the picked day is pressed.
 *
 * Use when: switching the day of a phone's Day or Agenda view within a week.
 * Don't use when: picking any date (DatePicker, Calendar); switching views (SegmentedControl).
 */
export interface WeekStripProps {
  /** Names the group ("Days of this week"). */
  readonly label: CopyText;
  /** The days, in order (usually one week). */
  readonly days: readonly IsoDate[];
  readonly value: IsoDate;
  readonly onChange: (date: IsoDate) => void;
  /** Days that have events. */
  readonly markedDates?: readonly IsoDate[];
  /** Default: the user's current date. Pass it for stable screenshots and tests. */
  readonly today?: IsoDate;
}

/** One column of a KanbanBoard (a status, a stage). */
export interface KanbanColumnSpec {
  readonly id: string;
  readonly title: CopyText;
  /** Controls at the column header's end (an "Add task" IconButton). */
  readonly actions?: ReactNode;
  /** Shown in an empty column (default: the catalog's "Nothing here"). */
  readonly emptyLabel?: CopyText;
}

/** What a KanbanBoard needs of an item: its id, its column, and a name for announcements (data). */
export interface KanbanItem {
  readonly id: string;
  readonly columnId: string;
  readonly label: string;
}

/** A finished move: where the item went, with its new neighbours (null at a column's ends). */
export interface KanbanMove {
  readonly itemId: string;
  readonly fromColumnId: string;
  readonly toColumnId: string;
  /** 0-based position in the target column, the item itself excluded from the count before it. */
  readonly toIndex: number;
  /** The item now just above it, and just below it. */
  readonly afterId: string | null;
  readonly beforeId: string | null;
}

/**
 * KanbanBoard — items in columns that the user moves by pointer or keyboard, following the WAI-ARIA APG guidance
 * for drag and drop without a native equivalent: each card is a button (`aria-roledescription` "card") with its
 * instructions as its description; Space picks it up, the arrow keys move it (Up/Down within a column, Left/Right
 * across columns), Space or Enter drops it, Escape puts it back, and every step is announced (column, position of
 * total). Unpicked, the arrow keys move focus between cards (one tab stop for the whole board), Enter opens a card.
 * A mouse or pen drags a card (the board reflows live); every card also has a context menu (right click, long press,
 * Shift+F10) with "Move to <column>", the single-pointer alternative to dragging (WCAG 2.5.7). Columns scroll
 * sideways on narrow screens. It renders every item it is given: page large boards (Load more) or filter them.
 *
 * Use when: work items in stages that people move along (tasks by status, deals by stage).
 * Don't use when: a plain list or table of records (DataTable), an ordered list without columns (VirtualList), or
 * items that only one stage ever holds.
 */
export interface KanbanBoardProps<T extends KanbanItem> {
  /** Names the board ("Website relaunch board"). */
  readonly label: CopyText;
  readonly columns: readonly KanbanColumnSpec[];
  /** Every item, in order within its column. */
  readonly items: readonly T[];
  /** A card's content: non-interactive (a TaskCard); the board draws the card frame and owns its focus. */
  readonly renderCard: (item: T) => ReactNode;
  /** A finished move. Omit it for a read-only board (no picking up, no dragging, no move menu). */
  readonly onMove?: (move: KanbanMove) => void;
  /** Enter or a click on a card. */
  readonly onOpen?: (item: T) => void;
}

/** A worded chip (a Badge) given as data. */
export interface BadgeSpec {
  readonly id: string;
  readonly label: CopyText;
  readonly tone?: Tone;
}

/** Who holds or did something — a person or an agent — drawn as an Avatar. */
export interface AvatarSpec {
  /** The accessible name ("Assigned to Sam Rivera"). */
  readonly label: CopyText;
  readonly initials?: string;
  /** Instead of initials (an agent's glyph). */
  readonly icon?: IconName;
  /** A resolved picture URL. */
  readonly src?: string;
}

/** Live work shown on a card: a thin bar and its words; `value` 0–1, or null while unknown. */
export interface ProgressSpec {
  readonly label: CopyText;
  readonly value: number | null;
}

/**
 * TaskCard — one work item at a glance: its key and title, worded badges (status, priority), a row of small facts
 * (due date, comments, files), who holds it, and live progress when someone (an agent) is working on it. Content only:
 * a KanbanBoard or a list row supplies the frame, focus and action. `layout="row"` lays it out in one line for lists.
 *
 * Use when: a task, ticket or other work item in a board or a list.
 * Don't use when: a project or a container of items (ProjectCard), a person (ProfileCard), a file (FileTile).
 */
export interface TaskCardProps {
  /** The item's short key ("WEB-12"), set in mono before the title. */
  readonly itemKey?: string;
  /** Data. */
  readonly title: string;
  readonly badges?: readonly BadgeSpec[];
  readonly meta?: readonly MetaItem[];
  readonly assignee?: AvatarSpec | null;
  readonly progress?: ProgressSpec | null;
  /** `card` (default: stacked, for a board) or `row` (one line, for a list). */
  readonly layout?: 'card' | 'row';
}

/** One comment of a CommentThread (CommentItem's props as data, with an id and the rendered body). */
export interface CommentData extends Omit<CommentItemProps, 'children'> {
  readonly id: string;
  /** The body, rendered (markdown through the app's renderer, or plain text). */
  readonly body: ReactNode;
}

/**
 * CommentThread — a discussion, oldest first: each comment a CommentItem, the composer (a CommentComposer) after the
 * last one, and an empty line when there are none. A named list.
 *
 * Use when: comments on a task, a document, a record; a review history.
 * Don't use when: a chat conversation (the chat kit's MessageFrame and the timeline), an activity log (ActivityFeed).
 */
export interface CommentThreadProps {
  /** Names the list ("Comments"). */
  readonly label: CopyText;
  readonly comments: readonly CommentData[];
  /** Under the comments: a CommentComposer. */
  readonly composer?: ReactNode;
  /** Shown when there are no comments (default: the catalog's "No comments yet"). */
  readonly emptyLabel?: CopyText;
}

/**
 * CommentItem — one comment: the author's avatar and name, when (a <time>), an optional worded badge for what kind
 * of comment it is ("Result", "Changes requested"), the body and its files (AttachmentTile). `highlight` sets it on a
 * tinted surface (an agent's result, a decision).
 *
 * Use when: one comment of a CommentThread, or a quoted comment on its own.
 * Don't use when: a chat message (MessageFrame), an event in a history (ActivityFeedItem, Timeline).
 */
export interface CommentItemProps {
  /** Data. */
  readonly authorName: string;
  readonly avatar: AvatarSpec;
  /** ISO-8601. */
  readonly at: string;
  readonly badge?: BadgeSpec;
  readonly highlight?: boolean;
  readonly children: ReactNode;
  readonly attachments?: readonly AttachmentItem[];
  readonly onOpenAttachment?: (id: string) => void;
}

/** One event of an ActivityFeed: ActivityFeedItem's props as data, with an id. */
export interface ActivityFeedEntry extends ActivityFeedItemProps {
  readonly id: string;
}

/**
 * ActivityFeed — what people and agents did, newest first: each entry an ActivityFeedItem (who, what, when). A named
 * list; long feeds page with a footer (Load more) the caller passes.
 *
 * Use when: a project's or a task's activity, a team's recent changes.
 * Don't use when: a compact feed in a dashboard tile (ActivityList), the history of one object with a connector line
 * (Timeline), comments people write (CommentThread).
 */
export interface ActivityFeedProps {
  readonly label: CopyText;
  readonly entries: readonly ActivityFeedEntry[];
  /** After the entries: a CollectionFooter or a "Load more" button. */
  readonly footer?: ReactNode;
}

/**
 * ActivityFeedItem — one event: the actor's avatar (with an optional kind icon on it), a sentence saying what
 * happened, an optional detail line, and when (a <time>, the catalog locale's short date and time).
 *
 * Use when: one entry of an ActivityFeed.
 * Don't use when: a comment (CommentItem), a notification with read state (NotificationList).
 */
export interface ActivityFeedItemProps {
  readonly actor: AvatarSpec;
  /** What happened, as a sentence (copy with the data in it). */
  readonly summary: ReactNode;
  readonly detail?: ReactNode;
  /** ISO-8601. */
  readonly at: string;
  /** The event's kind, drawn small on the avatar (a status change, a review). */
  readonly icon?: IconName;
}

/** What a MemberTable needs of a member (data). */
export interface MemberRow {
  readonly id: string;
  readonly name: string;
  /** The line under the name: an email, or "You" (absent: the name alone). */
  readonly email?: string;
  readonly avatarSrc?: string;
  readonly roleId: string;
  readonly roleName: string;
  /** ISO-8601. */
  readonly joinedAt?: string;
  readonly lastActiveAt?: string | null;
}

/** MemberTable's built-in columns. */
export type MemberColumn = 'member' | 'role' | 'joined' | 'lastActive';

/**
 * MemberTable — the people of a team or an organisation in a sortable DataTable: each with picture, name and email
 * (PersonCell), role, joined and last active; the role an inline Select where the caller allows a change; a More
 * menu per row for the rest. Which built-in columns show is `columns`; `extraColumns` add the caller's own.
 *
 * Use when: managing members and their roles (an admin console, a project's members).
 * Don't use when: browsing a directory of people (a list with PersonCell, or the People tab's table), picking people
 * (Combobox `multiple`).
 */
export interface MemberTableProps<T extends MemberRow> {
  readonly label: CopyText;
  readonly members: readonly T[];
  /** Built-in columns, in order (default: all of them). */
  readonly columns?: readonly MemberColumn[];
  readonly extraColumns?: readonly DataTableColumn<T>[];
  /** Makes the role cell a Select for the members `canChange` allows. */
  readonly roles?: {
    readonly options: readonly SelectOption<string>[];
    readonly onChange: (member: T, roleId: string) => void;
    readonly canChange?: (member: T) => boolean;
  };
  /** A More menu per row ("Remove from organisation"); an empty list draws no menu. */
  readonly rowActions?: (member: T) => readonly MenuItemSpec[];
  readonly empty?: EmptyStateProps;
  readonly loading?: boolean;
}

/**
 * PersonCell — a person (or an agent) in one compact unit: a small avatar, the name, and an optional second line
 * (an email, a role), truncating in narrow cells.
 *
 * Use when: the first cell of a member row, an assignee in a list, a person in a picker's result.
 * Don't use when: a person as the subject of a card or sheet (ProfileCard), several people at once (AvatarGroup).
 */
export interface PersonCellProps {
  /** Data. */
  readonly name: string;
  /** Data (an email) or copy (a role). */
  readonly secondary?: string;
  readonly avatar: Omit<AvatarSpec, 'label'>;
  readonly presence?: Presence;
}

/** One permission of a PermissionMatrix (a row): its name and, optionally, what it does and what it needs. */
export interface PermissionSpec {
  readonly id: string;
  readonly label: CopyText;
  /** What it allows, in a sentence (PermissionLabel). */
  readonly description?: CopyText;
  /** Ids of the permissions it needs: drawn as "Needs …" with their labels (PermissionLabel). */
  readonly requires?: readonly string[];
}

/** A group of permissions in a PermissionMatrix (its rows). */
export interface PermissionGroupSpec {
  readonly id: string;
  readonly label: CopyText;
  readonly permissions: readonly PermissionSpec[];
}

/** A role in a PermissionMatrix (its columns): its name (data) and what it may do. */
export interface PermissionRoleSpec {
  readonly id: string;
  readonly name: string;
  readonly granted: readonly string[];
}

/**
 * PermissionMatrix — what each role may do: a table with a row per permission (grouped under headed rows; each row
 * header a PermissionLabel with the permission's description and needs) and a column per role; each cell a check
 * and the words "Allowed" / "Not allowed" for assistive technology, or a checkbox for the roles `isEditable` allows
 * when `onToggle` is set. Editable cells form a grid for the keyboard: Tab enters it, the arrows move between cells,
 * Home / End go to the row's first / last, Space toggles. Scrolls sideways when the roles outgrow the width.
 *
 * Use when: showing or editing role-based access (an admin console's Roles; one role's editor is a matrix with one
 * editable column).
 * Don't use when: one member's role (MemberTable's role Select), a list of on/off settings (SettingRow + Switch).
 */
export interface PermissionMatrixProps {
  readonly label: CopyText;
  readonly roles: readonly PermissionRoleSpec[];
  readonly groups: readonly PermissionGroupSpec[];
  readonly onToggle?: (roleId: string, permissionId: string, granted: boolean) => void;
  /** Which roles' cells are checkboxes when `onToggle` is set (default: none, i.e. read-only). */
  readonly isEditable?: (roleId: string) => boolean;
  /** Editable cells that may not change now (a guard: the last role that administers access); drawn disabled. */
  readonly isLocked?: (roleId: string, permissionId: string) => boolean;
  /** Show each permission's description and needs (default true; the compact overview turns it off). */
  readonly details?: boolean;
}

/** One row of an InviteList: an address (or an organisation's name), its details, status and facts. */
export interface InviteRow {
  readonly id: string;
  /** Data (an email, an organisation's name). */
  readonly title: string;
  readonly detail?: CopyText;
  readonly status?: BadgeSpec;
  readonly meta?: readonly MetaItem[];
}

/**
 * InviteList — pending invitations, one row each with its title, details, a status badge, small facts and its own
 * actions (an ActionBar from `actions`): Resend / Revoke on the inviting side, Accept / Decline on the invited side.
 *
 * Use when: invitations sent or received, join requests, any short list of pending items with per-row actions.
 * Don't use when: many records to sort (DataTable), notifications with read state (NotificationList).
 */
export interface InviteListProps<T extends InviteRow> {
  readonly label: CopyText;
  readonly invites: readonly T[];
  readonly actions?: (invite: T) => readonly ActionSpec[];
  /** Shown instead of the list when there are none. */
  readonly empty?: EmptyStateProps;
}

/** What an AuditLogView needs of an event (data, with the action already in words). */
export interface AuditRow {
  readonly id: string;
  /** ISO-8601. */
  readonly at: string;
  readonly actorName: string;
  readonly action: CopyText;
  readonly target: string;
  readonly targetKind?: CopyText;
  readonly ipAddress?: string | null;
}

/** AuditLogView's built-in columns. */
export type AuditColumn = 'time' | 'actor' | 'action' | 'target' | 'ip';

/**
 * One export format: an AuditLogView's Export menu entry, an ExportFormatPicker or ExportDialog option. `id` is the
 * caller's (csv, markdown, json, pdf…).
 */
export interface ExportFormatSpec<F extends string = string> {
  readonly id: F;
  readonly label: CopyText;
  /** What the file holds and its extension ("Readable text with formatting (.md)"); pickers show it. */
  readonly description?: CopyText;
}

/**
 * AuditLogView — a log of who did what: a FilterBar over a DataTable (time, actor, action, target, address; which
 * show is `columns`), an Export menu of formats, and a footer slot for paging. Rows arrive newest first.
 *
 * Use when: an audit or security log, any append-only event log people filter and export.
 * Don't use when: a feed of recent activity for a team (ActivityFeed), notifications (NotificationList).
 */
export interface AuditLogViewProps<T extends AuditRow> {
  readonly label: CopyText;
  readonly rows: readonly T[];
  readonly filters?: readonly FilterSpec[];
  readonly onClearFilters?: () => void;
  readonly columns?: readonly AuditColumn[];
  readonly extraColumns?: readonly DataTableColumn<T>[];
  readonly exportFormats?: readonly ExportFormatSpec[];
  readonly onExport?: (formatId: string) => void;
  readonly exporting?: boolean;
  /** After the table: a CollectionFooter (Load more). */
  readonly footer?: ReactNode;
  readonly loading?: boolean;
  readonly empty?: EmptyStateProps;
}

/**
 * ProjectCard — a project (or any container of work) at a glance: its name as the link to it, its key, a short
 * description, worded badges (archived), small facts, a progress bar ("12 of 20 tasks done") and its people.
 *
 * Use when: projects, boards, spaces in a grid or list.
 * Don't use when: one work item (TaskCard), a stored file or folder (FileTile), a dashboard figure (Tile, Stat).
 */
export interface ProjectCardProps {
  /** In-app path from `paths.*`: the name links there. */
  readonly to: string;
  /** Data. */
  readonly name: string;
  readonly itemKey?: string;
  readonly description?: string;
  readonly badges?: readonly BadgeSpec[];
  readonly meta?: readonly MetaItem[];
  readonly progress?: {
    readonly label: CopyText;
    readonly value: number;
    readonly max: number;
    readonly valueText?: CopyText;
  };
  readonly people?: { readonly label: CopyText; readonly people: readonly AvatarGroupPerson[] };
  readonly as?: 'div' | 'li';
  /** The name's heading level (default 2). */
  readonly headingLevel?: 2 | 3;
}

/** An amount of money: integer minor units (cents) of an ISO 4217 currency (the contract's `Money`). */
export interface MoneyValue {
  readonly amountMinor: number;
  readonly currency: string;
}

/**
 * PriceTag — a price as pricing pages show it: the amount large (Intl currency in the catalog's locale), then
 * "per month" / "per year" small; `null` reads "Free".
 *
 * Use when: a plan's or a product's price.
 * Don't use when: an amount in a table or a sentence (format it with `formatMoney()`).
 */
export interface PriceTagProps {
  readonly value: MoneyValue | null;
  /** Adds "per month" / "per year". */
  readonly per?: 'month' | 'year';
  /** A note under the price ("Billed yearly"). */
  readonly note?: CopyText;
  readonly size?: 'md' | 'lg';
}

/** One item of a `FeatureList` that it may lack (`included: false` shows it as missing). */
export interface FeatureListItem {
  readonly text: ReactNode;
  readonly included: boolean;
}

/**
 * FeatureList — a list of what something includes, each item behind a check (a dash, and "Not included", for an
 * item it lacks).
 *
 * Use when: a plan's highlights, what an upgrade unlocks, a feature comparison in a card.
 * Don't use when: a plain bulleted list in content (markdown), or a list of actions (use `Menu`).
 */
export interface FeatureListProps {
  /** Copy or data (a plan's highlights from the server), in order. */
  readonly items: readonly (string | FeatureListItem)[];
  /** Names the list for assistive technology ("Plus includes"). */
  readonly label: CopyText;
}

/** A plan as the pricing components show it (lines up with the contract's `Plan`). */
export interface PricingPlan {
  readonly id: string;
  /** Data. */
  readonly name: string;
  readonly description: string;
  /** `null`: free. A price per interval; `null` for an interval the plan is not sold in. */
  readonly price: { readonly month: MoneyValue | null; readonly year: MoneyValue | null } | null;
  readonly highlights: readonly string[];
  readonly recommended?: boolean;
}

/**
 * PlanCard — one plan: a CardHeader (name, a "Current plan" or "Recommended" badge, the description), its PriceTag
 * for the chosen interval, its highlights (FeatureList) and an ActionBar. The recommended plan is drawn with the
 * accent edge.
 *
 * Use when: a plan in a pricing table or an upgrade prompt.
 * Don't use when: the user's own subscription (use `SubscriptionSummary`).
 */
export interface PlanCardProps {
  readonly plan: PricingPlan;
  readonly interval: 'month' | 'year';
  readonly current?: boolean;
  /** Its call to action ("Upgrade", "Switch"). */
  readonly actions?: readonly ActionSpec[];
  readonly headingLevel?: 2 | 3 | 4;
}

/**
 * PricingTable — plans side by side: an optional Monthly / Yearly switch, then one PlanCard per plan in a grid
 * (stacked on phones). Each plan's actions come from `actionsFor`, so the page decides what choosing does.
 *
 * Use when: the user compares and picks a plan (the plans dialog, a pricing page).
 * Don't use when: one plan on its own (use `PlanCard`).
 */
export interface PricingTableProps {
  readonly plans: readonly PricingPlan[];
  readonly interval: 'month' | 'year';
  /** Shows the Monthly / Yearly switch; omit it for monthly prices only. */
  readonly onIntervalChange?: (interval: 'month' | 'year') => void;
  readonly currentPlanId?: string;
  readonly actionsFor: (plan: PricingPlan) => readonly ActionSpec[];
  /** Names the plans list. */
  readonly label: CopyText;
  readonly headingLevel?: 2 | 3 | 4;
}

/** How much of a limit is used: `ok`, `warning` (from the warning share, default 80 %), `reached`. */
export type UsageLevel = 'ok' | 'warning' | 'reached';

/**
 * UsageBar — the bar of a usage meter: the used share of a limit, filled in the level's colour (accent, warning,
 * danger), exposed as a `meter` with its value text.
 *
 * Use when: inside a usage display of your own (UsageMeter and LimitNotice compose it).
 * Don't use when: progress of a task (use `ProgressBar`) or a target to reach (use `Meter`).
 */
export interface UsageBarProps {
  readonly label: CopyText;
  readonly used: number;
  /** `null`: unlimited (the bar stays empty). */
  readonly limit: number | null;
  /** Read instead of the percentage ("312 of 1,000 messages"). */
  readonly valueText?: CopyText;
  /** Overrides the level computed from `used` and `limit` (`usageLevel()`). */
  readonly level?: UsageLevel;
}

/** How a usage figure is written: a count ("1,234") or a size in bytes ("3.4 GB"). */
export type UsageFormat = 'count' | 'bytes';

/**
 * UsageMeter — one usage figure: its name and "312 of 1,000" on one line, the UsageBar, and a caption (when it
 * resets). A warning or a reached limit is said in words too, never by colour alone.
 *
 * Use when: how much of a plan's allowance is used (messages, storage, seats).
 * Don't use when: a headline figure (use `Stat`) or a task's progress (use `ProgressBar`).
 */
export interface UsageMeterProps {
  readonly label: CopyText;
  readonly used: number;
  readonly limit: number | null;
  readonly format?: UsageFormat;
  /** A line under the bar ("Resets on Oct 28"). */
  readonly caption?: CopyText;
  /** The share of the limit that warns (default 0.8). */
  readonly warnAt?: number;
  /**
   * `false` for a capacity rather than an allowance (seats: a full team is not a problem): no warning or
   * "Limit reached", the bar in the ok colour. Default true.
   */
  readonly showLevel?: boolean;
}

/** One meter of a `UsageMeterList` (`UsageMeterProps` with an id). */
export interface UsageMeterItem extends UsageMeterProps {
  readonly id: string;
}

/**
 * UsageMeterList — several UsageMeters as one named list (a plan's messages, tokens, storage and seats), one
 * column on phones and two beside each other where there is room.
 *
 * Use when: a plan's usage overview (settings, an account page).
 * Don't use when: one meter (use `UsageMeter`).
 */
export interface UsageMeterListProps {
  readonly label: CopyText;
  readonly meters: readonly UsageMeterItem[];
}

/** One invoice row (lines up with the contract's `Invoice`). */
export interface InvoiceItem {
  readonly id: string;
  /** Data (the provider's invoice number). */
  readonly number: string;
  /** ISO-8601; shown as a medium date in the catalog's locale. */
  readonly issuedAt: string;
  readonly total: MoneyValue;
  readonly status: 'paid' | 'open' | 'void' | 'uncollectible';
}

/**
 * InvoiceList — a table of invoices, newest first: date, number, amount (Intl currency) and status (a Badge in
 * words), with a View action per row when `onOpen` is given (the provider's hosted invoice).
 *
 * Use when: a billing history.
 * Don't use when: other records (use `DataTable` with your own columns).
 */
export interface InvoiceListProps {
  readonly label: CopyText;
  readonly invoices: readonly InvoiceItem[];
  /** Adds a View button per row. */
  readonly onOpen?: (invoice: InvoiceItem) => void;
  /** Which invoices have a page to open (default: all). */
  readonly canOpen?: (invoice: InvoiceItem) => boolean;
}

/** A stored payment method (the contract's `PaymentMethod`): never a card number, only what the provider shows. */
export interface PaymentMethodValue {
  /** The provider's name for the brand (`visa`): shown through the library's brand names, else as given. */
  readonly brand: string;
  readonly last4: string;
  readonly expMonth: number | null;
  readonly expYear: number | null;
}

/**
 * PaymentMethodCard — the payment method on file: a CardHeader ("Payment method"), the brand and last four digits,
 * the expiry, and an ActionBar (Update: the provider's portal); "No payment method" when there is none.
 *
 * Use when: billing settings, a checkout summary.
 * Don't use when: collecting card details — never in the app: the payment provider's hosted pages do that.
 */
export interface PaymentMethodCardProps {
  readonly method: PaymentMethodValue | null;
  readonly actions?: readonly ActionSpec[];
  readonly headingLevel?: 2 | 3 | 4;
}

/**
 * SubscriptionSummary — the user's plan at a glance: a CardHeader with the plan's name and its status Badge
 * ("Active", "Trial", "Payment due", "Canceled"), the PriceTag, a caption (renewal or a scheduled change), and an
 * ActionBar.
 *
 * Use when: the top of billing settings or an account page.
 * Don't use when: comparing plans (use `PricingTable`).
 */
export interface SubscriptionSummaryProps {
  /** Data. */
  readonly planName: string;
  readonly status: 'active' | 'trialing' | 'past_due' | 'canceled';
  readonly price: MoneyValue | null;
  readonly interval: 'month' | 'year' | null;
  /** "Renews on Oct 28", "Changes to Free on Oct 28": copy. */
  readonly caption?: CopyText;
  readonly actions?: readonly ActionSpec[];
  readonly headingLevel?: 2 | 3 | 4;
}

/** A flag's state as the override panel shows it. Names and descriptions are developer data. */
export interface FlagState {
  readonly name: string;
  readonly description: string;
  readonly defaultValue: boolean;
  /** What the server said; `null`: no answer (offline, or the flag is unknown to it). */
  readonly remoteValue: boolean | null;
  /** A local override; `null`: none. */
  readonly override: boolean | null;
  /** The value in effect. */
  readonly value: boolean;
}

/**
 * FlagOverrideRow — one feature flag: its name (mono), description, the default and server values as Badges, and
 * a Default / On / Off control for a local override.
 *
 * Use when: inside a flags panel (FlagOverridesPanel composes it).
 * Don't use when: a user-facing setting (use `Switch` in a `SettingRow`).
 */
export interface FlagOverrideRowProps {
  readonly flag: FlagState;
  readonly onOverride: (name: string, value: boolean | null) => void;
}

/**
 * FlagOverridesPanel — every feature flag as a FlagOverrideRow in one list, with Reset overrides. Data in,
 * callbacks out: the app's flag store does the work (src/app/flags).
 *
 * Use when: a developer surface that overrides remote flags (the Lab's Platform view).
 * Don't use when: user settings (use `SettingsSection` with `Switch` rows).
 */
export interface FlagOverridesPanelProps {
  readonly label: CopyText;
  readonly flags: readonly FlagState[];
  readonly onOverride: (name: string, value: boolean | null) => void;
  readonly onReset: () => void;
}

/**
 * AppView — an app (the contract's AppDocument), live: a block app's blocks rendered through the block registry
 * (APP_BLOCKS, or a team's own `registry`) over its collections and variables; a code app's frame from the `code`
 * slot. It owns the variables (what `input` blocks set and expressions read); records and record actions come from
 * the caller (the hosting API, or `useAppPreviewData()` in a builder). Text in the document is data, shown as-is.
 * Every data-bound block renders its own four states (loading, error with Retry, empty, populated).
 *
 * Use when: showing an app anywhere — its page, beside a conversation, the builder's preview.
 * Don't use when: editing an app (AppBuilder, which previews through AppView); a list of apps (AppTile).
 */
export interface AppViewProps {
  readonly document: AppDocument;
  /** Names the app's region (usually its title). */
  readonly label: CopyText;
  /** Each collection's records (a collection not in it is loading). */
  readonly records: Readonly<Record<string, AsyncState<readonly AppDataRecord[]>>>;
  /** Adds a record (forms, `addRecord` buttons). Absent: a read-only app (its forms and buttons are disabled). */
  readonly onAddRecord?: AppRecordAdd;
  /** Deletes a record. Absent: no Delete actions (people who cannot edit the app). */
  readonly onDeleteRecord?: AppRecordDelete;
  /** Deletes every record of a collection (`clearCollection` buttons ask first). Absent: those buttons are disabled. */
  readonly onClearCollection?: AppCollectionClear;
  /** Resolved image sources by the `image` blocks' URLs (blob: URLs through the media proxy); missing = loading. */
  readonly images?: Readonly<Record<string, string>>;
  /** Fetches `model` blocks' files (the model proxy). Absent: model blocks show that 3D cannot be shown here. */
  readonly loadModel?: AppModelLoader;
  /** What a code app shows (AppCodeFrame, when the build runs code apps). Absent: a notice that it cannot run here. */
  readonly code?: ReactNode;
  /** The block registry (default APP_BLOCKS): how each block type renders. */
  readonly registry?: AppBlockRegistry;
  /** The level of the app's section headings (default 2: under the page's h1). */
  readonly headingLevel?: 2 | 3;
}

/** The result of an app action the caller performs: done, or why not (catalog text, shown by the block). */
export type AppActionResult = { readonly ok: true } | { readonly ok: false; readonly message: CopyText };

export type AppRecordAdd = (
  collectionId: string,
  values: Readonly<Record<string, AppFieldValue>>,
) => Promise<AppActionResult>;
export type AppRecordDelete = (collectionId: string, recordId: string) => Promise<AppActionResult>;
export type AppCollectionClear = (collectionId: string) => Promise<AppActionResult>;

/** A variable's current value: a number, a choice's option id, a toggle's state. */
export type AppVariableValue = number | string | boolean;

/**
 * What blocks read and do while an app runs (AppView provides it; a custom block reads it with `useAppRuntime()`).
 * Records and actions come from AppView's props; variables are AppView's own state.
 */
export interface AppRuntime {
  readonly document: BlockAppDocument;
  readonly collection: (collectionId: string) => AppCollection | undefined;
  readonly records: (collectionId: string) => AsyncState<readonly AppDataRecord[]>;
  readonly variable: (variableId: string) => AppVariable | undefined;
  readonly value: (variableId: string) => AppVariableValue | undefined;
  readonly setValue: (variableId: string, value: AppVariableValue) => void;
  readonly resetValues: () => void;
  /** An expression's number over the current variables (0 for one that does not parse). */
  readonly evaluate: (expression: string) => number;
  readonly addRecord: AppRecordAdd | null;
  readonly deleteRecord: AppRecordDelete | null;
  readonly clearCollection: AppCollectionClear | null;
  /** An image block's resolved source, or null while it loads. */
  readonly image: (url: string) => string | null;
  /** Fetches a model block's file; null where models are not loaded (AppView without `loadModel`). */
  readonly loadModel: AppModelLoader | null;
  readonly headingLevel: 2 | 3;
  readonly registry: AppBlockRegistry;
}

/** What every block component takes: its block. Everything else comes from the runtime. */
export interface AppBlockProps<B extends AppBlock = AppBlock> {
  readonly block: B;
}

/** How one block type renders and shows in the builder: its component, icon, name and a fresh default. */
export interface AppBlockDefinition<B extends AppBlock = AppBlock> {
  readonly component: ComponentType<AppBlockProps<B>>;
  readonly icon: IconName;
  /** Its name in the builder ("Table"); a function, so it reads the catalog when called. */
  readonly label: () => CopyText;
  /** A new block of this type for the builder, wired to the document's first collection or variable if it needs one. */
  readonly create: (id: string, document: BlockAppDocument) => B;
  /** Not offered by the builder's Add block (a type the build switched off: `withoutAppBlocks`). */
  readonly hidden?: boolean;
}

/** The block registry: one definition per block type (a missing type is a compile error). */
export type AppBlockRegistry = {
  readonly [T in AppBlockType]: AppBlockDefinition<Extract<AppBlock, { readonly type: T }>>;
};

/**
 * AppBlockList — a list of app blocks in a column, each through the runtime's registry: what AppView renders at the
 * top and what layout blocks (grid, tabs, card) render inside. Must be inside an AppView.
 *
 * Use when: a custom container block renders its children.
 * Don't use when: outside an AppView (it needs the runtime).
 */
export interface AppBlockListProps {
  readonly blocks: readonly AppBlock[];
}

/**
 * AppHeadingBlock — an app's `heading` block: a section heading at the runtime's level (level 3 one below).
 *
 * Use when: rendering a `heading` block (the registry does).
 * Don't use when: a heading of the page itself (Heading).
 */
export type AppHeadingBlockProps = AppBlockProps<AppHeadingBlock>;

/**
 * AppTextBlock — an app's `text` block: plain paragraphs (split at blank lines), regular or muted.
 *
 * Use when: rendering a `text` block (the registry does).
 * Don't use when: catalog copy (Text) or markdown (the markdown renderer).
 */
export type AppTextBlockProps = AppBlockProps<AppTextBlock>;

/**
 * AppImageBlock — an app's `image` block: a Figure whose source the runtime resolved (through the media proxy).
 *
 * Use when: rendering an `image` block (the registry does).
 * Don't use when: any other picture (Figure).
 */
export type AppImageBlockProps = AppBlockProps<AppImageBlock>;

/**
 * AppFormBlock — an app's `form` block: one AppFieldControl per field, validated on submit (required fields,
 * numbers), a submit that adds a record to the collection, then an announcement and a fresh form; a refusal shows
 * above the fields.
 *
 * Use when: rendering a `form` block (the registry does).
 * Don't use when: a form of the app itself (Form with the library's fields).
 */
export type AppFormBlockProps = AppBlockProps<AppFormBlock>;

/**
 * AppInputBlock — an app's `input` block: the control of one variable (AppFieldControl), live: what it sets, the
 * stats and buttons read at once.
 *
 * Use when: rendering an `input` block (the registry does).
 * Don't use when: a form that saves a record (AppFormBlock).
 */
export type AppInputBlockProps = AppBlockProps<AppInputBlock>;

/**
 * AppTableBlock — an app's `table` block: a collection's records in a sortable DataTable, its four states, a Delete
 * action per row when the runtime allows it.
 *
 * Use when: rendering a `table` block (the registry does).
 * Don't use when: records of the app itself (DataTable).
 */
export type AppTableBlockProps = AppBlockProps<AppTableBlock>;

/**
 * AppListBlock — an app's `list` block: a collection's records as a RowList of ListRows (a main and a second line), its four
 * states, a Delete action per item when the runtime allows it.
 *
 * Use when: rendering a `list` block (the registry does).
 * Don't use when: records of the app itself (RowList, VirtualList).
 */
export type AppListBlockProps = AppBlockProps<AppListBlock>;

/**
 * AppChartBlock — an app's `chart` block: a collection's records grouped by a field and counted or measured, as a
 * bar, line or donut chart on a Tile named by its title (the chart's data table too), with its four states.
 *
 * Use when: rendering a `chart` block (the registry does).
 * Don't use when: server-composed figures (Widget) or the app's own charts (BarChart, LineChart, DonutChart).
 */
export type AppChartBlockProps = AppBlockProps<AppChartBlock>;

/**
 * AppStatBlock — an app's `stat` block: one figure on a Tile, an aggregate of a collection (with its loading and
 * error states) or an expression over the variables (live).
 *
 * Use when: rendering a `stat` block (the registry does).
 * Don't use when: a headline figure of the app itself (Stat on a Tile).
 */
export type AppStatBlockProps = AppBlockProps<AppStatBlock>;

/**
 * AppButtonBlock — an app's `button` block: one action — add a record from expressions, clear a collection (asks
 * first), set a variable, reset the variables — with its loading state and a refusal shown under it.
 *
 * Use when: rendering a `button` block (the registry does).
 * Don't use when: an action of the app itself (Button).
 */
export type AppButtonBlockProps = AppBlockProps<AppButtonBlock>;

/**
 * AppTabsBlock — an app's `tabs` block: Tabs whose panels are block lists.
 *
 * Use when: rendering a `tabs` block (the registry does).
 * Don't use when: the app's own panels (Tabs).
 */
export type AppTabsBlockProps = AppBlockProps<AppTabsBlock>;

/**
 * AppCardBlock — an app's `card` block: a Card with an optional heading around a block list.
 *
 * Use when: rendering a `card` block (the registry does).
 * Don't use when: the app's own grouping (Card).
 */
export type AppCardBlockProps = AppBlockProps<AppCardBlock>;

/**
 * AppModelBlock — an app's `model` block: a ModelViewer of the block's glTF file, loaded through the runtime's
 * `loadModel` (AppView's, over the model proxy); without a loader, a notice that 3D models cannot be shown here.
 *
 * Use when: rendering a `model` block (the registry does; a build without 3D hides the type: `withoutAppBlocks`).
 * Don't use when: a model outside an app (ModelViewer).
 */
export type AppModelBlockProps = AppBlockProps<AppModelBlock>;

/** Fetches a model block's file by its URL (the model proxy: `ApiClient.fetchModel`); stops on `signal`. */
export type AppModelLoader = (url: string, signal: AbortSignal) => Promise<Blob>;

/**
 * AppFieldControl — the control for one app field or variable, picked by its type: a TextField (text), NumberField
 * (number, with the variable's limits and format), DatePicker (date), Checkbox (boolean), Switch (toggle) or Select
 * (choice). The label is the field's (data).
 *
 * Use when: a form or an input of an app (AppFormBlock, AppInputBlock, a custom block).
 * Don't use when: the app's own forms (the library's fields directly).
 */
export type AppFieldControlProps =
  | {
      readonly kind: 'field';
      readonly field: AppField;
      readonly value: AppFieldValue;
      readonly onChange: (value: AppFieldValue) => void;
      readonly error?: CopyText;
      readonly id?: string;
      readonly disabled?: boolean;
    }
  | {
      readonly kind: 'variable';
      readonly variable: AppVariable;
      readonly value: AppVariableValue;
      readonly onChange: (value: AppVariableValue) => void;
      readonly id?: string;
      readonly disabled?: boolean;
    };

/**
 * AppPropertiesPanel — the properties of one block, derived from its spec (APP_BLOCK_SPECS): one AppPropertyField per
 * property except its children, the tabs' labels, and each property's validation issue as its field's error.
 *
 * Use when: the builder's properties column; any editor of an app block.
 * Don't use when: editing the whole document (AppJsonEditor) or its data model (AppDataPanel).
 */
export interface AppPropertiesPanelProps {
  readonly block: AppBlock;
  readonly document: BlockAppDocument;
  /** Replaces the block (one undo step). */
  readonly onChange: (block: AppBlock) => void;
  /** The document's issues; the panel shows those under this block's path. */
  readonly issues?: readonly AppIssue[];
  /** The block's path in the document (`blocks[2].children[0]`), to match the issues. */
  readonly path: string;
}

/**
 * AppPropertyField — the editor of one block property, by its spec kind: text (TextField or TextArea), a choice
 * (Select), on/off (Switch), a collection, field, fields or variable of the document (Select, Checkboxes), and the
 * structured ones (a measure, a stat's value, a button's action, a number format).
 *
 * Use when: an editor of app block properties (AppPropertiesPanel composes them).
 * Don't use when: a form of the app itself.
 */
export interface AppPropertyFieldProps {
  /** The property's name in the block. */
  readonly name: string;
  readonly entry: AppPropEntry;
  readonly value: unknown;
  readonly onChange: (value: unknown) => void;
  /** The whole block (field properties read its collection). */
  readonly block: AppBlock;
  readonly document: BlockAppDocument;
  readonly error?: CopyText;
}

/**
 * AppBlockPicker — "Add block": a Menu of the registry's block types (icon and name); choosing one calls `onPick`.
 *
 * Use when: adding a block to an app (the builder's toolbar, an empty app).
 * Don't use when: choosing anything else (Menu, Select).
 */
export interface AppBlockPickerProps {
  readonly onPick: (type: AppBlockType) => void;
  readonly registry?: AppBlockRegistry;
  /** The menu button's label (default "Add block"). */
  readonly label?: CopyText;
  readonly variant?: 'ghost' | 'secondary';
}

/**
 * AppTile — one app in a gallery: an ItemCard with the app's kind icon, its title linking to its page, its
 * description, a meta line (owner, last change: the caller's words) and badges (code app, shared by link), and a
 * Menu of actions.
 *
 * Use when: a list or grid of apps (the Apps tab).
 * Don't use when: an app a chat reply made (AppCard); the app itself (AppView).
 */
export interface AppTileProps {
  /** The app's title (data); empty shows "Untitled app". */
  readonly title: string;
  readonly description?: string;
  readonly kind: AppKind;
  /** The app's page (an in-app path). */
  readonly to: string;
  /** Under the title: who and when ("Sam Rivera · Updated 2 days ago"), catalog text. */
  readonly meta?: CopyText;
  /** Published with a share link. */
  readonly shared?: boolean;
  /** Its actions (Edit, Share, Delete…), in a Menu at the card's end. */
  readonly actions?: readonly MenuItemSpec[];
  readonly as?: 'div' | 'li';
  readonly headingLevel?: 2 | 3;
}

/**
 * AppGridBlock — an app's `grid` block: its children side by side in 1 to 4 equal columns on expanded layouts, two at
 * most on medium, one on compact.
 *
 * Use when: rendering a `grid` block (the registry does).
 * Don't use when: the app's own layout (Grid, Inline).
 */
export type AppGridBlockProps = AppBlockProps<AppGridBlock>;

/**
 * AppBuilder — the app editor: a toolbar (Undo, Redo, Add block), the outline (AppOutline), the selected block's
 * properties (AppPropertiesPanel), the data model (AppDataPanel) and the live preview (AppView over preview data,
 * `useAppPreviewData`) or the JSON (AppJsonEditor). Side by side on expanded layouts, tabs elsewhere. Controlled
 * through `history` (`useAppHistory`), so the caller saves and every edit is one undo step.
 *
 * Use when: making or changing an app.
 * Don't use when: using an app (AppView).
 */
export interface AppBuilderProps {
  readonly history: AppHistory;
  /** Names the builder ("Editing Habit tracker"). */
  readonly label: CopyText;
  readonly registry?: AppBlockRegistry;
  /** Resolved image sources for the preview (as AppView's). */
  readonly images?: Readonly<Record<string, string>>;
  /** Fetches model blocks' files for the preview (as AppView's). */
  readonly loadModel?: AppModelLoader;
  /** What a code app previews (its AppCodeFrame), when the build runs code apps. */
  readonly codePreview?: ReactNode;
}

/** Undo and redo over a document (`useAppHistory`): every `set` is one step. */
export interface AppHistory {
  readonly document: AppDocument;
  readonly set: (document: AppDocument) => void;
  readonly undo: () => void;
  readonly redo: () => void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Starts over from `document` (after a save, a reload): no steps back or forward. */
  readonly reset: (document: AppDocument) => void;
}

/** Records kept in memory for an app nobody saves (`useAppPreviewData`): spread into AppView. */
export interface AppPreviewData {
  readonly records: Readonly<Record<string, AsyncState<readonly AppDataRecord[]>>>;
  readonly onAddRecord: AppRecordAdd;
  readonly onDeleteRecord: AppRecordDelete;
  readonly onClearCollection: AppCollectionClear;
}

/**
 * AppOutline — an app's blocks as a Tree (layout blocks are parents; a tabs block's tabs are its children), with the
 * selected block's Move up, Move down, Duplicate and Delete in a Toolbar under it.
 *
 * Use when: the builder's outline column.
 * Don't use when: a hierarchy that is not an app (Tree).
 */
export interface AppOutlineProps {
  readonly document: BlockAppDocument;
  readonly selectedId: string | null;
  readonly onSelect: (blockId: string) => void;
  readonly onMove: (blockId: string, direction: -1 | 1) => void;
  readonly onDuplicate: (blockId: string) => void;
  readonly onDelete: (blockId: string) => void;
  readonly registry?: AppBlockRegistry;
}

/**
 * AppJsonEditor — the document as JSON: edit it, then Apply; text that is not JSON, or not a valid app, is refused
 * with the reason (AppIssueList) and the document stays as it was.
 *
 * Use when: the builder's JSON view; pasting or inspecting a whole app.
 * Don't use when: editing one block (AppPropertiesPanel).
 */
export interface AppJsonEditorProps {
  readonly document: AppDocument;
  /** A valid document from the text (one undo step). */
  readonly onApply: (document: AppDocument) => void;
}

/**
 * AppIssueList — a document's validation issues: a danger callout listing each issue's place and message; an issue
 * of a block is a button that selects it.
 *
 * Use when: showing what makes an app invalid (the builder, a JSON import).
 * Don't use when: a form's errors (ErrorSummary).
 */
export interface AppIssueListProps {
  readonly issues: readonly AppIssue[];
  /** Selects the block an issue is about. Absent: plain text. */
  readonly onSelectBlock?: (blockId: string) => void;
  /** The document (finds an issue's block by its path). */
  readonly document?: AppDocument;
  readonly headingLevel?: 2 | 3 | 4;
}

/**
 * ItemCard — one thing as a card, composed of the card parts: a Card (`raised`, or `outline` for a quiet record),
 * a CardHeader (icon, eyebrow, title — a link or an open button —, badges, subtitle, status), a description, a
 * MetaLine of facts, the status's progress (StatusLine), extra content, and an ActionBar from data (buttons, links,
 * a More menu). `layout="inline"` puts the header and the actions on one row that wraps (a compact record);
 * `stacked` (default) stacks them, the actions at the foot (cards in a row line up).
 *
 * Use when: a thing the user made or manages, in a grid, a list or a reply: a connector, an assistant, an app, a run,
 * a project, a generated image.
 * Don't use when: a file in a browser (FileTile), a picture in a gallery (MediaTile), a dashboard figure (Tile,
 * Stat), a dense list (ListRow in a RowList), a document a reply wrote (DocumentCard).
 */
export interface ItemCardProps {
  /** Data or copy; may be a Link (then no `onOpen`). */
  readonly title: ReactNode;
  readonly titleId?: string;
  /** Default 3; `null`: the title is text (a card inside a message). */
  readonly headingLevel?: 2 | 3 | 4 | null;
  readonly icon?: IconName;
  /** Who it is about or who does it, instead of the icon. */
  readonly avatar?: AvatarSpec;
  readonly eyebrow?: ReactNode;
  readonly badges?: ReactNode;
  /** A line under the title (free content: an error in its tone, "Generating…"). */
  readonly subtitle?: ReactNode;
  /** A word in the header; with `progress` also a StatusLine under the facts. */
  readonly status?: StatusSpec;
  /** One to three lines on what it is (data); clamped to three. */
  readonly description?: ReactNode;
  readonly meta?: readonly MetaItem[];
  /** How the facts are set apart (MetaLine's `separator`, default `dot`): `none` for icon-led facts (as ListRow). */
  readonly metaSeparator?: MetaLineProps['separator'];
  readonly onOpen?: () => void;
  readonly openLabel?: CopyText;
  /** At the head's end (people, a switch). */
  readonly trailing?: ReactNode;
  readonly actions?: readonly ActionSpec[];
  readonly overflow?: readonly MenuItemSpec[];
  /** Names the ActionBar ("Actions for Linear"); give one in a list of cards, where actions repeat. */
  readonly actionsLabel?: CopyText;
  /** The More menu's name (default "More actions"). */
  readonly overflowLabel?: CopyText;
  /** More body, between the facts and the actions. */
  readonly children?: ReactNode;
  /** Default `stacked`. */
  readonly layout?: 'stacked' | 'inline';
  /** Default `raised`. */
  readonly variant?: 'raised' | 'outline';
  /** Names the card as a group ("Created app Habit tracker"). */
  readonly label?: CopyText;
  /** Names the card as a group by its title (a result in a reply: the prompt it answered). */
  readonly labelledByTitle?: boolean;
  readonly busy?: boolean;
  /** `li` inside a list (a Grid `as="ul"`). Default `div`. */
  readonly as?: 'div' | 'li' | 'article';
}

/**
 * VersionList — the versions of a thing, newest first: "Version 3", who made it and when, a summary, "Restored from
 * version 1", the current one marked, and Restore on the others (the caller asks first).
 *
 * Use when: a history to roll back (an app's versions; a document's).
 * Don't use when: an activity feed (ActivityList, Timeline).
 */
export interface VersionListProps {
  readonly label: CopyText;
  readonly versions: readonly VersionListItem[];
  /** The version in use (no Restore on it). */
  readonly current: number;
  /** Restores a version. Absent: a read-only list. */
  readonly onRestore?: (version: number) => void;
  /** The version being restored (its button is loading). */
  readonly restoring?: number | null;
}

/** One version in a VersionList. */
export interface VersionListItem {
  readonly version: number;
  readonly createdAt: IsoDateTime;
  /** Who made it: the person or the assistant. */
  readonly author: 'user' | 'assistant';
  /** Data: what changed (may be empty). */
  readonly summary?: string;
  readonly restoredFrom?: number;
}

/**
 * Figure — a picture with its alternative text and an optional caption; a Skeleton of its shape while its source
 * resolves (`src` null). The source must already be safe to show: a blob: URL from the media proxy or a
 * same-origin path.
 *
 * Use when: a picture in content (an app's image block, an illustration of a record).
 * Don't use when: a person (Avatar), a gallery to page through (Lightbox), a file (AttachmentTile).
 */
export interface FigureProps {
  /** null while it resolves. */
  readonly src: string | null;
  /** What it shows (data or copy); empty for a decorative picture. */
  readonly alt: string;
  readonly caption?: ReactNode;
}

/** What the code-app bridge's proxy fetch answers a frame: status, type and text only. */
export interface AppBridgeFetchResult {
  readonly status: number;
  readonly contentType: string;
  readonly body: string;
}

/**
 * What a code app's bridge does for it, supplied by the app (src/app/apps/code-bridge.ts: the apps API). AppCodeFrame
 * calls these only for requests that passed validation and the app's declared permissions. A rejection reaches the
 * frame as the code `failed`, never its message.
 */
export interface AppBridgeHandlers {
  /** The app's own storage: a value, or null when the key has none. */
  readonly storageGet: (key: string) => Promise<string | null>;
  readonly storageSet: (key: string, value: string) => Promise<void>;
  readonly storageRemove: (key: string) => Promise<void>;
  readonly storageKeys: () => Promise<readonly string[]>;
  /** One question to the assistant (permission `ai`): its answer, as text. */
  readonly ask: (prompt: string) => Promise<string>;
  /** A GET through the backend's proxy, to one of the app's declared https origins (`fetchOrigins`). */
  readonly fetchUrl: (url: string) => Promise<AppBridgeFetchResult>;
}

/** Why a code app stopped: its runtime never came up, or its document navigated away from itself. */
export type AppCodeFrameFailure = 'timeout' | 'navigated';

/**
 * AppCodeFrame — runs a code app (capability `apps.code`): the app's own HTML and scripts in a sandboxed frame
 * (`sandbox="allow-scripts"` only: an opaque origin with no access to the app's DOM, storage, cookies or tokens, no
 * top navigation, popups or form posts), under a strict CSP with no network, talking to the app only through a
 * permission-checked message bridge (`window.app` in the frame: own storage, ask the assistant, fetch through the
 * proxy allowlist). Every message is validated; a request the app did not declare a permission for never reaches
 * `handlers`. The frame grows with its content (up to a cap); while it starts there is a spinner, and if it never
 * starts (or leaves its document) a short notice with Try again.
 *
 * Two modes: `runtimeUrl` set (production) loads the user-content origin's runtime page (APPS_ORIGIN) and sends it
 * the app's HTML; without it (dev server, tests) the document is the frame's `srcdoc`. A `srcdoc` document inherits
 * the embedding page's CSP, so under the app's own enforced CSP (`script-src 'self'`) its inline scripts cannot run:
 * production builds need the user-content origin, and without one a build shows a short "can't run here" notice
 * instead of a frame.
 *
 * Use when: an app's `code` document is shown (the Apps viewer, the chat's app panel), with the capability on.
 * Don't use when: a block app (AppView renders those with library components), or any content the app itself
 * trusts (render it with library components; never put the app's own pages in a frame).
 */
export interface AppCodeFrameProps {
  readonly document: import('./contract/app-contract.generated.ts').CodeAppDocument;
  /** Names the frame (the app's name). */
  readonly title: CopyText;
  readonly handlers: AppBridgeHandlers;
  /** The user-content origin's runtime page (APPS_ORIGIN + APPS_RUNTIME_PATH); null or absent: a `srcdoc` frame. */
  readonly runtimeUrl?: string | null;
  /** Called once when the app stops (it then shows its notice). */
  readonly onError?: (reason: AppCodeFrameFailure) => void;
}

/**
 * AppDataPanel — an app's data model: its collections (each with its fields: name, type, required, a choice's
 * options) and its variables (number, choice, toggle), to add, rename and remove. Removing one that blocks use leaves
 * issues the builder lists.
 *
 * Use when: the builder's Data view.
 * Don't use when: the records themselves (the app's own forms and tables).
 */
export interface AppDataPanelProps {
  readonly document: BlockAppDocument;
  /** The changed document (one undo step per change). */
  readonly onChange: (document: BlockAppDocument) => void;
}

/** What one permission lets something do, in words. */
export interface ScopeSpec {
  readonly id: string;
  /** "Read your conversations". */
  readonly title: CopyText;
  readonly description?: CopyText;
  /** Default `permission`. */
  readonly icon?: IconName;
  /** It reaches private content or acts for the person: a warning icon tone and a "Sensitive" badge. */
  readonly sensitive?: boolean;
  /** Its machine name, small and monospace after the words (`messages:read`). */
  readonly code?: string;
}

/**
 * ScopeItem — one permission in words: an icon, what it allows, why it matters, its machine name, and a "Sensitive"
 * badge when it reaches private content. A list item of ScopeList.
 *
 * Use when: composing your own list of permissions; usually through ScopeList.
 * Don't use when: a choice (CheckboxGroup), a tool's allow/ask/never (PermissionControl).
 */
export interface ScopeItemProps {
  readonly scope: ScopeSpec;
  /** Default `li` (inside ScopeList). */
  readonly as?: 'li' | 'div';
}

/** A titled run of permissions ("It can see", "It can do"). */
export interface ScopeGroup {
  readonly id: string;
  readonly title?: CopyText;
  readonly scopes: readonly ScopeSpec[];
}

/**
 * ScopeList — what something may read or do, grouped (a consent screen's body, a key's or a plugin's details): each
 * group a sub-heading over its ScopeItems; a line when there is nothing.
 *
 * Use when: showing granted or requested permissions, read-only.
 * Don't use when: choosing them (CheckboxGroup), per-tool permissions (ToolPermissionList).
 */
export interface ScopeListProps {
  /** Names the list. */
  readonly label: CopyText;
  readonly groups: readonly ScopeGroup[];
  /** Shown when no group has a scope. */
  readonly empty?: CopyText;
  /** The groups' sub-heading level. Default 3. */
  readonly headingLevel?: 3 | 4;
}

/** Who is asking, on a consent screen. Strings are data (the directory's). */
export interface ConsentSubject {
  readonly name: string;
  readonly publisher: string;
  /** The platform checked the publisher: a "Verified" badge; otherwise an "Unverified publisher" note. */
  readonly verified: boolean;
  readonly icon: IconName;
  /** The publisher's site (https), as an external link. */
  readonly url?: string | null;
  /** What it is ("Integration", "Plugin"), above the name. */
  readonly kind?: CopyText;
}

/**
 * ConsentHeader — the head of a consent screen: the thing's icon, what it is, its name, who publishes it and whether
 * the platform verified them, and their site.
 *
 * Use when: the top of ConsentPanel, or a details sheet about an integration or plugin.
 * Don't use when: a card in a list (ItemCard), a person (ProfileCard).
 */
export interface ConsentHeaderProps {
  readonly subject: ConsentSubject;
  /** Default 2. */
  readonly headingLevel?: 2 | 3;
}

/** An HTTP method, as the API reference shows it. */
export type HttpVerb = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * MethodBadge — an HTTP method in a small monospace badge: the word carries it, the tone echoes it (reads quiet,
 * creates accent, changes warning, deletes danger).
 *
 * Use when: before an endpoint's path (EndpointRow, EndpointDetail, a request preview).
 * Don't use when: a status (StatusIndicator, Badge).
 */
export interface MethodBadgeProps {
  readonly method: HttpVerb;
}

/** One endpoint in an EndpointList. Strings are data (from the OpenAPI document). */
export interface EndpointSummary {
  readonly id: string;
  readonly method: HttpVerb;
  readonly path: string;
  readonly summary?: string;
}

/**
 * EndpointRow — one endpoint as a selectable row: its MethodBadge, its path in monospace (breaking at slashes) and a
 * one-line summary; the current one is marked (`aria-current`).
 *
 * Use when: inside EndpointList.
 * Don't use when: a navigation link to a page (NavItem), a list row with actions (ListRow).
 */
export interface EndpointRowProps {
  readonly endpoint: EndpointSummary;
  readonly selected?: boolean;
  readonly onSelect: () => void;
}

/** A titled run of endpoints (an API's tag). */
export interface EndpointGroup {
  readonly id: string;
  /** Data (an OpenAPI tag). */
  readonly title: string;
  readonly endpoints: readonly EndpointSummary[];
}

/**
 * EndpointList — an API's endpoints grouped by tag, each an EndpointRow; one is current. A navigation landmark named by
 * `label`, so a long list is skippable.
 *
 * Use when: the index of an API reference (ApiReference holds one).
 * Don't use when: a page's navigation (NavItem), records (DataTable).
 */
export interface EndpointListProps {
  readonly label: CopyText;
  readonly groups: readonly EndpointGroup[];
  readonly selectedId: string | null;
  readonly onSelect: (id: string) => void;
  /** Shown when no group has an endpoint (a search found nothing). */
  readonly empty?: CopyText;
}

/** One request parameter. Strings are data. */
export interface ParamSpec {
  readonly name: string;
  readonly location: 'path' | 'query' | 'header';
  /** "string", "integer", "enum: mine | shared". */
  readonly type: string;
  readonly required: boolean;
  readonly description?: string;
}

/**
 * ParamTable — a request's parameters as a table: name (monospace), where it goes, its type, required or optional,
 * and what it does.
 *
 * Use when: documenting an endpoint (EndpointDetail).
 * Don't use when: a body's fields (SchemaView), settings (SettingRow).
 */
export interface ParamTableProps {
  readonly label: CopyText;
  readonly params: readonly ParamSpec[];
  /** Shown instead of the table when there are none. */
  readonly empty?: CopyText;
}

/** A JSON shape, simplified for reading. Strings are data. */
export interface SchemaNode {
  /** "object", "string", "array", "integer | null", the name of a shared shape. */
  readonly type: string;
  readonly description?: string;
  readonly enumValues?: readonly string[];
  readonly properties?: readonly SchemaProperty[];
  /** An array's element. */
  readonly items?: SchemaNode;
}

export interface SchemaProperty {
  readonly name: string;
  readonly required: boolean;
  readonly node: SchemaNode;
}

/**
 * SchemaView — a JSON shape as a nested list: each field's name (monospace), its type, "required", its allowed values
 * and description; objects and arrays nest below their field, up to `maxDepth` levels (then a "…").
 *
 * Use when: documenting a request body or a response (EndpointDetail), an event's payload.
 * Don't use when: real data (DescriptionList, CodeBlock with JSON), a form (Form).
 */
export interface SchemaViewProps {
  readonly label: CopyText;
  readonly schema: SchemaNode;
  /** Default 4. */
  readonly maxDepth?: number;
}

/** An example to show with an endpoint or an event. */
export interface CodeExample {
  readonly id: string;
  readonly label: CopyText;
  readonly code: string;
  readonly language?: string;
}

/**
 * EndpointDetail — one endpoint documented: its MethodBadge and path as the heading, its summary and access (signed in
 * or anonymous), its parameters (ParamTable), its request body and response (SchemaView each), and examples
 * (CodeBlock each). Parts with nothing in them are left out.
 *
 * Use when: the selected endpoint of an API reference.
 * Don't use when: a list of endpoints (EndpointList), a request that happened (HttpExchange).
 */
export interface EndpointDetailProps {
  readonly method: HttpVerb;
  readonly path: string;
  /** Data: the operation's name or summary. */
  readonly summary?: string;
  readonly anonymous?: boolean;
  readonly params: readonly ParamSpec[];
  readonly requestBody?: SchemaNode | null;
  readonly response?: SchemaNode | null;
  readonly examples?: readonly CodeExample[];
  /** Default 2. */
  readonly headingLevel?: 2 | 3;
}

/**
 * ReferenceEntry — one documented name (an event type, an SDK function): the name in monospace as a heading, badges
 * (a version, who receives it), a description, and its details (a SchemaView, examples) behind a Disclosure.
 *
 * Use when: a catalog of names each with a shape (the event catalog).
 * Don't use when: an HTTP endpoint (EndpointDetail), a setting (SettingRow).
 */
export interface ReferenceEntryProps {
  /** Data: the name (`message.created`). */
  readonly name: string;
  readonly badges?: readonly { readonly id: string; readonly label: CopyText; readonly tone?: Tone }[];
  readonly description?: CopyText;
  /** Shown by "Show details". */
  readonly children?: ReactNode;
  /** Default 3. */
  readonly headingLevel?: 2 | 3 | 4;
  /** An anchor id (a link to the entry). */
  readonly id?: string;
}

/** An HTTP header. Strings are data. */
export interface HttpHeaderEntry {
  readonly name: string;
  readonly value: string;
}

/**
 * HttpMessageView — one HTTP request or response as sent: its start line (MethodBadge and URL, or the status), its
 * headers (names in monospace) and its body (CodeBlock, JSON pretty-printed when it parses).
 *
 * Use when: showing what was sent and received (a webhook delivery, a request log); usually in HttpExchange.
 * Don't use when: documenting an endpoint (EndpointDetail).
 */
export type HttpMessageViewProps =
  | {
      readonly kind: 'request';
      readonly method: HttpVerb;
      readonly url: string;
      readonly headers: readonly HttpHeaderEntry[];
      readonly body: string;
    }
  | {
      readonly kind: 'response';
      readonly status: number;
      readonly headers: readonly HttpHeaderEntry[];
      readonly body: string;
    };

/**
 * HttpExchange — a request and what came back, side by side as two tabs (Request, Response); with no response, the
 * Response tab says why (`noResponse`). The status and duration lead.
 *
 * Use when: a webhook delivery's details, an API call log entry.
 * Don't use when: one message (HttpMessageView), documentation (EndpointDetail).
 */
export interface HttpExchangeProps {
  readonly label: CopyText;
  readonly request: {
    readonly method: HttpVerb;
    readonly url: string;
    readonly headers: readonly HttpHeaderEntry[];
    readonly body: string;
  };
  readonly response: {
    readonly status: number;
    readonly headers: readonly HttpHeaderEntry[];
    readonly body: string;
  } | null;
  /** Why there is no response ("It timed out after 10 seconds"). */
  readonly noResponse?: CopyText;
  /** The round trip, in ms (null: none). */
  readonly durationMs?: number | null;
}

/**
 * ColorSwatch — a chip painted with one colour token (`var(--color-…)`), edged with a strong hairline so even a
 * page-coloured or transparent one shows its box. Decorative (hidden from assistive technology): the token name or the value
 * beside it carries the meaning, so colour is never the only cue.
 *
 * Use when: showing what a colour token looks like (design-token documentation, a theme or palette picker's preview).
 * Don't use when: the colour means a state (a Badge, StatusIndicator or PresenceDot says it in words too), or the
 * user picks a colour (ColorField).
 */
export interface ColorSwatchProps {
  /** The custom property it paints with, e.g. `--cc-color-accent` (a token name, never a colour value). */
  readonly token: `--${string}`;
  readonly size?: ControlSize;
}

/** One checked pair: an ink (`fg`) on a background (`bg`), by role name, with its WCAG ratio and minimum. */
export interface ContrastItem {
  readonly id: string;
  /** Role names are data (`fgMuted`, `surface:hover`), shown as they are. */
  readonly fg: string;
  readonly bg: string;
  readonly ratio: number;
  readonly min: number;
}

/**
 * ContrastList — a list of checked colour pairs ("fgMuted on surface"), each with its ContrastBadge.
 *
 * Use when: showing every contrast pair a colour takes part in (the gallery's Brand section, a theme editor).
 * Don't use when: one pair (a ContrastBadge alone), or a summary of failures (a Callout with the count).
 */
export interface ContrastListProps {
  /** Names the list for assistive technology ("Contrast pairs, light"). */
  readonly label: CopyText;
  readonly items: readonly ContrastItem[];
}

/**
 * TokenValue — one design value in monospace (a token name, a hex, a length), wrapping anywhere when long, with a
 * CopyButton that copies exactly what is shown.
 *
 * Use when: documenting a token or value someone will paste into code or a brand file.
 * Don't use when: the value is prose (Text), or a block of code (CodeBlock).
 */
export interface TokenValueProps {
  /** The value, shown and copied as it is. */
  readonly value: string;
  /** An optional visible caption before it ("Light", "Token"). */
  readonly label?: CopyText;
  /** Show the CopyButton (default true); false for a second notation of a value that already has one. */
  readonly copy?: boolean;
}

/**
 * ColorSample — one colour token in ONE scheme, whatever the page's theme: a SchemeScope (that scheme's page and
 * inks) holding the ColorSwatch, the scheme's values (each a TokenValue) and, when given, the contrast summary: a
 * ContrastBadge for the tightest pair and a Disclosure with every pair (ContrastList).
 *
 * Use when: documenting a colour role side by side in light and dark (two samples in a row).
 * Don't use when: just a chip (ColorSwatch), or the user picks a colour (ColorField).
 */
export interface ColorSampleProps {
  readonly scheme: 'light' | 'dark';
  /** The scheme's name, shown as the sample's caption ("Light"). */
  readonly label: CopyText;
  readonly token: `--${string}`;
  /** The scheme's value in each notation shown (hex, then oklch); the first is copyable. */
  readonly values: readonly string[];
  /** The pairs the contrast policy checks this colour in, in this scheme. Omitted: no contrast summary. */
  readonly contrast?: readonly ContrastItem[];
}

/**
 * TokenCard — a design token documented: an optional visual sample at the start, the token's title, its name and
 * value (each a copyable TokenValue), a "use for" note, and a slot for more (per-scheme samples, contrast).
 *
 * Use when: documenting one token or role (design-token pages, the gallery's Brand sections). A TokenScale lists
 * them.
 * Don't use when: a setting the user changes (SettingRow), or a record (Card, DescriptionList).
 */
export interface TokenCardProps {
  readonly title: CopyText;
  /** The custom property name (`--cc-space-4`), copyable. */
  readonly token?: `--${string}`;
  /** Its resolved value as the brand writes it (`1rem`), copyable. */
  readonly value?: string;
  /** What it is for (one line). */
  readonly note?: CopyText;
  /** A decorative visual of the token (TokenSample, ColorSwatch, TypeSpecimen). */
  readonly sample?: ReactNode;
  readonly children?: ReactNode;
  /** `li` inside a list (TokenScale renders it so). */
  readonly as?: 'div' | 'li';
}

/** One step of a TokenScale: a TokenCard's props, keyed. */
export interface TokenScaleItem extends Omit<TokenCardProps, 'as'> {
  readonly id: string;
}

/**
 * TokenScale — a named, ordered list of TokenCards: a spacing, radius, shadow, motion or type scale, smallest first.
 *
 * Use when: documenting a whole scale of tokens, each with its sample, name, value and note.
 * Don't use when: a single token (TokenCard), or colour roles in both schemes (TokenCards with ColorSamples).
 */
export interface TokenScaleProps {
  /** Names the list for assistive technology. */
  readonly label: CopyText;
  readonly items: readonly TokenScaleItem[];
  /** `rows` (default): one card per row, for wide samples; `grid`: cards in auto-filling columns. */
  readonly layout?: 'rows' | 'grid';
}

/**
 * TokenSample — a decorative visual of one non-colour token: `space` (a bar that long), `radius` (a box with those
 * corners), `shadow` (a raised card with that elevation) or `motion` (a dot that travels its track in that duration
 * and easing whenever `played` flips; it jumps, without moving, under reduced motion).
 *
 * Use when: showing what a spacing, corner, elevation or motion token does (TokenCard's `sample`).
 * Don't use when: laying anything out (Stack, Box), or animating product UI (the library's own motion).
 */
export interface TokenSampleProps {
  readonly kind: 'space' | 'radius' | 'shadow' | 'motion';
  /** The token shown: a space step, a radius (role), a shadow step, or (motion) a duration. */
  readonly token: `--${string}`;
  /** Motion only: the easing token (default `--cc-easing-standard`). */
  readonly easing?: `--${string}`;
  /** Motion only: each change sends the dot to the other end of its track. */
  readonly played?: boolean;
}

/**
 * TypeSpecimen — sample text in one of the brand's font roles at one step of the type scale, with its first line
 * box tinted so the step's line height shows.
 *
 * Use when: documenting the type scale or the font roles (the gallery's Brand sections).
 * Don't use when: setting real text (Text, Heading), or code (CodeBlock, `Text mono`).
 */
export interface TypeSpecimenProps {
  readonly children: CopyText;
  /** The font role: `sans` (UI and body), `display` (titles), `mono` (code). */
  readonly family: 'sans' | 'display' | 'mono';
  readonly size?: TypeScaleStep;
  readonly weight?: FontWeightName;
  /** Tint the first line box (default true). */
  readonly lines?: boolean;
}

/**
 * One fact in a MetaLine (or a card's meta): words, an optional icon, or a time. Data (`string`) or catalog text.
 */
export interface MetaItem {
  readonly id: string;
  /** The fact ("12 tools", a model name). With `time`, words put before the formatted time ("Updated"). */
  readonly label: CopyText | string;
  readonly icon?: IconName;
  /** An ISO timestamp: drawn as a `<time>` after the label, in the catalog's locale. */
  readonly time?: string;
  /** A machine name or code (a tool's `name`): drawn in the mono face. */
  readonly mono?: boolean;
  /** Read instead of `label` when the visible text is terse ("4" → "4 comments"). */
  readonly accessibleLabel?: CopyText;
  readonly tone?: TextTone;
  /** The fact in full on hover (its `title`): the exact date and time behind "2 minutes ago". */
  readonly title?: string;
}

/**
 * A status as the agent parts draw it: a word with its tone (StatusIndicator) and, optionally, how far it got.
 */
export interface StatusSpec {
  readonly tone: Tone;
  /** The status in words ("Indexing", "Needs sign-in"): the words carry it, the colour only echoes it. */
  readonly label: CopyText;
  /** 0–1 draws a ProgressBar under the word; `null` an indeterminate one; absent none. */
  readonly progress?: number | null;
  readonly icon?: IconName;
}

/**
 * MetaLine — a line of short facts about one thing, separated by middle dots ("Kestrel 2 · 4 tools · Updated 3 May")
 * or, icon-led, by space. A list (each fact an item; the dots are decorative); it wraps rather than truncating. A fact
 * may be a time, mono, toned, or terse with an `accessibleLabel` ("4" → "4 comments").
 *
 * Use when: secondary facts under a title in a card, a row or a panel header.
 * Don't use when: term → value pairs a reader compares (DescriptionList), or a status (StatusIndicator, StatusLine).
 */
export interface MetaLineProps {
  readonly items: readonly MetaItem[];
  /** Default `xs`. */
  readonly size?: 'xs' | 'sm';
  /**
   * `dot` (default): a middle dot between facts, for facts in words. `none`: more space instead, for icon-led facts
   * ("📅 Due Oct 3   💬 4") on a card or a board.
   */
  readonly separator?: 'dot' | 'none';
  /** Names the list ("Task details"); optional when the facts speak for themselves. */
  readonly label?: CopyText;
}

/**
 * ListRow — one row of a list: a leading slot (a thumbnail, an icon), the text (title, description, a MetaLine, a
 * StatusLine) and a trailing slot (a control, actions) that drops under the text on narrow screens.
 *
 * Use when: a list of things with a line or two each and a control or actions per row (tools, memories, files).
 * Put it inside a RowList.
 * Don't use when: the list can grow past a screenful (VirtualList), a grid of cards (ItemCard), a settings row
 * (SettingRow) or a table of comparable columns (DataTable).
 */
export interface ListRowProps {
  /** Data. */
  readonly title: string;
  readonly description?: string;
  readonly meta?: readonly MetaItem[];
  /**
   * How the facts are set apart (MetaLine's `separator`, default `dot`): `none` for icon-led facts, spaced apart, so a
   * wrapped line never ends in a dot (a phone, 200% text).
   */
  readonly metaSeparator?: MetaLineProps['separator'];
  /** A glyph or a thumbnail at the row's start (an IconTile, a FileThumb). A word or a state goes in `badges`. */
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
  readonly status?: StatusSpec;
  /** Default `li` (inside RowList). */
  readonly as?: 'li' | 'div';
  /** The title is a machine name (a tool's `name`). */
  readonly titleMono?: boolean;
  /** Id of the title, for a trailing control's `aria-describedby` ("Restore" described by "Version 2"). */
  readonly titleId?: string;
  /** Badges after the title ("Current", a mode); they wrap under it on a narrow row. */
  readonly badges?: ReactNode;
}

/**
 * RowList — a named list of ListRows, divided by hairlines, with an empty line when there is nothing in it.
 *
 * Use when: a short list (up to a few dozen rows) of ListRows.
 * Don't use when: long or paged lists (VirtualList, CollectionPage), a list of cards (Grid of ItemCard).
 */
export interface RowListProps {
  /** Names the list. */
  readonly label: CopyText;
  /** ListRow elements. */
  readonly children?: ReactNode;
  /** Shown instead of the list while `isEmpty`. */
  readonly empty?: CopyText;
  readonly isEmpty?: boolean;
  /** Hairlines between rows (default true). */
  readonly divided?: boolean;
}

/** One tool in a ToolPermissionList. Strings are data (server text). */
export interface ToolPermissionItem {
  readonly id: string;
  readonly title: string;
  /** The tool's machine name, shown in mono. */
  readonly name: string;
  readonly description: string;
  /** The tool only reads: a "Read-only" badge. */
  readonly readOnly?: boolean;
  readonly permission: PermissionValue;
  /** A change is being saved (the control shows the asked-for value). */
  readonly pending?: boolean;
}

/** A group of tools with a heading (built-in, or one connector). */
export interface ToolPermissionGroup {
  readonly id: string;
  readonly title: CopyText | string;
  readonly items: readonly ToolPermissionItem[];
}

/**
 * ToolPermissionList — the tools an assistant may call, in groups, each with a PermissionControl (Allow / Ask /
 * Never): a heading per group and a RowList of ListRows.
 *
 * Use when: a tool registry or a connector's tools, where the user decides per tool.
 * Don't use when: switching whole sources on or off for one conversation (ToggleGroupList).
 */
export interface ToolPermissionListProps {
  /** Names the whole list (each group's list is named by its heading). */
  readonly label: CopyText;
  readonly groups: readonly ToolPermissionGroup[];
  readonly onChange: (toolId: string, permission: PermissionValue) => void;
  /** The group headings' level (default 3). */
  readonly headingLevel?: 3 | 4;
  /** Shown when no group has a tool. */
  readonly empty?: CopyText;
}

/** One remembered thing in a MemoryList. */
export interface MemoryListItem {
  readonly id: string;
  /** What is remembered (data). */
  readonly text: string;
  /** ISO timestamp of the last change. */
  readonly updatedAt: string;
  /** Where it was learned (data: a conversation's title). */
  readonly source?: string;
}

/**
 * MemoryList — what the assistant remembers about the user: each memory's text and when it changed, with Edit and
 * Forget icon buttons (named "Edit memory" / "Forget memory" with an excerpt). A RowList of ListRows; not
 * virtualized, so keep it to the few hundred a memory store holds.
 *
 * Use when: viewing, editing and forgetting memories.
 * Don't use when: a list of saved prompts or documents (ItemCard, FileStatusList).
 */
export interface MemoryListProps {
  readonly label: CopyText;
  readonly items: readonly MemoryListItem[];
  /** Omit to hide Edit. */
  readonly onEdit?: (id: string) => void;
  /** Omit to hide Forget. */
  readonly onForget?: (id: string) => void;
  readonly empty?: CopyText;
}

/** One file in a FileStatusList. */
export interface FileStatusItem {
  readonly id: string;
  /** Data. */
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  /** Processing state (indexing), with optional progress. */
  readonly status?: StatusSpec;
  /** A line under the name (data or catalog text: "42 passages"). */
  readonly detail?: CopyText | string;
  readonly actions?: readonly MenuItemSpec[];
}

/**
 * FileStatusList — files with their kind, size and, while they are processed, a status and progress (a knowledge
 * base's documents being indexed, a space's files). A RowList of ListRows with the file's thumbnail and a Menu.
 *
 * Use when: a short list of files the backend processes or that belong to a container (a knowledge base, a space).
 * Don't use when: browsing files and folders (FileTile), files on a draft message (AttachmentChip), files inside a
 * sent message (AttachmentTile).
 */
export interface FileStatusListProps {
  readonly label: CopyText;
  readonly items: readonly FileStatusItem[];
  /** Names each row's menu; default "Actions for {name}". */
  readonly actionsLabel?: CopyText;
  readonly empty?: CopyText;
}

export type StepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped';

/** One step in a StepList (title is data). */
export interface StepListItem {
  readonly id: string;
  readonly title: string;
  readonly status: StepStatus;
  /** ISO timestamp (when it finished or started). */
  readonly time?: string;
}

/**
 * StepList — the steps of a plan an agent works through, in order, each with an icon and a word for its status
 * (never colour alone); the running step is `aria-current="step"`.
 *
 * Use when: a background run's or a tool chain's progress through steps the server reports.
 * Don't use when: a user flow's fixed steps (Stepper) or the history of one thing (Timeline).
 */
export interface StepListProps {
  readonly label: CopyText;
  readonly steps: readonly StepListItem[];
}

export type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

/**
 * RunCard — one background agent run: its name, status in words (Queued, Running, Done, Failed, Cancelled) — or the
 * `phase` of the work it belongs to (a delegated task's "Waiting for review") —, a progress bar while queued or
 * running, when it started or finished and the current step, the result's summary or why it failed, actions, and
 * room for more (a ReviewPrompt). An ItemCard with the `run` icon, or the `agent`'s avatar.
 *
 * Use when: a long task that runs on its own (agent runs, batch jobs, an agent's work on a delegated task).
 * Don't use when: a step-by-step view of one run (StepList) or an upload (AttachmentChip, ProgressBar).
 */
export interface RunCardProps {
  readonly title: string;
  readonly status: RunStatus;
  /** 0–1. */
  readonly progress: number;
  /** The step it is on (data). */
  readonly currentStep?: string;
  readonly createdAt: string;
  readonly finishedAt?: string | null;
  /** The result's summary (data). */
  readonly summary?: string;
  /** Why it failed (catalog text for its error code). */
  readonly error?: CopyText;
  readonly onOpen?: () => void;
  readonly openLabel?: CopyText;
  readonly actions?: readonly ActionSpec[];
  readonly actionsLabel?: CopyText;
  readonly as?: 'li' | 'div';
  readonly headingLevel?: 2 | 3 | 4;
  /** Who runs it (an agent), drawn instead of the run icon. */
  readonly agent?: AvatarSpec;
  /** A later phase of the work the run belongs to, worded instead of the run's status (with its bar while it runs). */
  readonly phase?: { readonly label: CopyText; readonly tone: Tone };
  /** Under the card's body: a ReviewPrompt. */
  readonly children?: ReactNode;
}

/**
 * UsageRing — a small ring gauge of how full something is (a context window, a quota): role meter with the label as
 * its text. Its tone follows the share unless given: warning from 80%, danger from 95%.
 *
 * Use when: a compact fill level beside a control or a short label (ContextMeter uses it).
 * Don't use when: a labelled measure with room for a bar (Meter), a task's progress (ProgressBar).
 */
export interface UsageRingProps {
  readonly value: number;
  readonly max: number;
  /** The meter's name and value text ("12% of the context window used"). */
  readonly label: CopyText;
  /** Default `sm`. */
  readonly size?: 'sm' | 'md';
  readonly tone?: Tone;
  /** Hidden from assistive technology: the control it sits in says the value (ContextMeter's button). */
  readonly decorative?: boolean;
}

/**
 * IconTile — an icon on a soft sunken square: the mark of a thing in a card or row head (a connector, a space, a
 * run). Decorative: the thing's name sits beside it.
 *
 * Use when: a card or row needs a visual mark of what kind of thing it is (CardHeader uses it).
 * Don't use when: a person (Avatar), a file (its thumbnail in FileStatusList or FileTile), or a meaningful standalone
 * icon (Icon with `label`).
 */
export interface IconTileProps {
  readonly icon: IconName;
  /** Default `md`. */
  readonly size?: 'sm' | 'md';
  /** Default `neutral`: the muted ink; a tone tints the icon. */
  readonly tone?: Tone;
}

/**
 * One help article (or help entry: What's new, Send feedback) as lists show it. Titles, summaries and category names
 * are data (content files or a CMS) or copy.
 */
export interface HelpArticleSummary {
  readonly id: string;
  readonly title: string | CopyText;
  /** One line on what it answers. */
  readonly summary?: string | CopyText;
  /** The display name of its category. */
  readonly category?: string;
  /** A leading icon (an entry that is an action rather than an article: What's new, Send feedback). */
  readonly icon?: IconName;
  /** New since the person last looked: an UnreadDot after the title. */
  readonly unread?: boolean;
}

/**
 * HelpArticleList — help articles as a named list of rows, each a button that opens its article: the title, a
 * one-line summary and the category. An optional heading above it; an empty line when there are none.
 *
 * Use when: search results, a category's articles, "Related articles", "About this page".
 * Don't use when: a link inside running text (Link), the categories themselves (HelpCategoryList).
 */
export interface HelpArticleListProps {
  /** Names the list. */
  readonly label: CopyText;
  readonly articles: readonly HelpArticleSummary[];
  readonly onOpen: (id: string) => void;
  /** A visible heading above the list. */
  readonly title?: CopyText;
  readonly headingLevel?: 2 | 3 | 4;
  /** Shown instead of the list while it is empty (default: nothing at all). */
  readonly empty?: CopyText;
  /** Leave each row's category out (a list that is one category). */
  readonly hideCategory?: boolean;
}

/** One help category as HelpCategoryList shows it (names are data or copy). */
export interface HelpCategory {
  readonly id: string;
  readonly title: CopyText | string;
  readonly description?: CopyText | string;
  readonly icon?: IconName;
  /** How many articles it holds. */
  readonly count: number;
}

/**
 * HelpCategoryList — the help center's categories as a grid of buttons: an icon, the name, a line on what is in it and
 * how many articles. A named list; one column on phones.
 *
 * Use when: browsing help by topic (the help center's home).
 * Don't use when: the articles themselves (HelpArticleList), app navigation (NavItem, Tabs).
 */
export interface HelpCategoryListProps {
  readonly label: CopyText;
  readonly categories: readonly HelpCategory[];
  readonly onOpen: (id: string) => void;
}

/**
 * HelpArticleHeader — the head of a help article: the category as an eyebrow, the title (a heading that can take
 * focus when the article opens) and when it was last updated.
 *
 * Use when: inside HelpArticle, or above an article you lay out yourself.
 * Don't use when: a page header (ShellHeader), a card's head (CardHeader).
 */
export interface HelpArticleHeaderProps {
  readonly title: string;
  readonly category?: string;
  /** ISO date of the last edit. */
  readonly updated?: string;
  /** Default 2. */
  readonly headingLevel?: 2 | 3;
  readonly titleRef?: Ref<HTMLHeadingElement>;
}

/**
 * HelpArticle — one help article: its HelpArticleHeader, the body (the rendered markdown, a slot), related articles
 * as a HelpArticleList and an optional foot (a "Still stuck?" line with Contact support). An `article` named by its
 * title; the body keeps a readable measure.
 *
 * Use when: showing an article in the help center or on a support page.
 * Don't use when: a chat reply or a document (MessageFrame, MarkdownPreview on its own), a short tip (Callout).
 */
export interface HelpArticleProps {
  readonly title: string;
  readonly category?: string;
  readonly updated?: string;
  /** The body: the article's markdown rendered by the app (MarkdownPreview), or Text. */
  readonly children: ReactNode;
  readonly related?: readonly HelpArticleSummary[];
  readonly onOpenRelated?: (id: string) => void;
  /** At the foot, after the related articles. */
  readonly footer?: ReactNode;
  /** Default 2. */
  readonly headingLevel?: 2 | 3;
  readonly titleRef?: Ref<HTMLHeadingElement>;
}

/** One fact a diagnostics report sends ("App version" → "1.4.0"). The value is data, shown as sent. */
export interface DiagnosticsField {
  readonly id: string;
  readonly label: CopyText;
  readonly value: string;
}

/** One recent error a diagnostics report sends (already scrubbed of personal data). */
export interface DiagnosticsError {
  readonly id: string;
  /** Its kind and message ("TypeError: x is undefined"). */
  readonly title: string;
  /** ISO time it happened. */
  readonly at?: string;
}

/**
 * DiagnosticsPreview — exactly what a report will send about the app, before it is sent: the facts as a list (app
 * version, platform…), the recent errors, and the payload itself as text behind "Show exactly what is sent", so
 * nothing is hidden or paraphrased.
 *
 * Use when: a form offers to attach diagnostics (feedback, a bug report, a support request).
 * Don't use when: facts about a record (DescriptionList), a log to read (CodeBlock).
 */
export interface DiagnosticsPreviewProps {
  /** Names the region ("Diagnostics"). */
  readonly label: CopyText;
  readonly fields: readonly DiagnosticsField[];
  /** Newest first; an empty list says "No recent errors". */
  readonly errors: readonly DiagnosticsError[];
  /** The exact payload, as it is sent (JSON text). */
  readonly payload: string;
}

/** One group of a release's highlights ("New features" → its lines). Text is data (the changelog). */
export interface ChangelogSection {
  readonly title: string;
  readonly items: readonly string[];
}

/** One release in the changelog. */
export interface ChangelogRelease {
  /** `x.y.z`. */
  readonly version: string;
  /** ISO date (YYYY-MM-DD). */
  readonly date: string;
  readonly sections: readonly ChangelogSection[];
  /** A picture of what is new (a same-origin or blob: URL). */
  readonly image?: { readonly src: string; readonly alt: string };
}

/**
 * ChangelogEntry — one release's notes: the version as its heading with the date, an UnreadDot ("New") until it is
 * read, an optional picture, then the highlights under their section titles.
 *
 * Use when: inside ChangelogList, or one release on its own (an "Updated to 1.4" toast's details).
 * Don't use when: the history of one record (Timeline), product announcements in a feed (ActivityFeed).
 */
export interface ChangelogEntryProps {
  readonly release: ChangelogRelease;
  readonly unread?: boolean;
  /** Default 3. */
  readonly headingLevel?: 2 | 3 | 4;
}

/**
 * ChangelogList — release notes, newest first (a ChangelogEntry each, divided), with "Mark all as read" while any is
 * unread and an empty line when there are none.
 *
 * Use when: What's new (a dialog after an update, a page).
 * Don't use when: one release (ChangelogEntry), notifications (NotificationList).
 */
export interface ChangelogListProps {
  /** Names the list ("Release notes"). */
  readonly label: CopyText;
  readonly releases: readonly ChangelogRelease[];
  /** The versions not read yet (each gets the dot). */
  readonly unread?: readonly string[];
  /** Absent: no Mark all as read. */
  readonly onMarkAllRead?: () => void;
  /** The entries' heading level (default 3). */
  readonly headingLevel?: 2 | 3 | 4;
}

/**
 * ThemePreview — a small drawing of the app in one theme and one scheme: the page, a raised card with lines of text,
 * an accent button and a message bubble, painted with that theme's own tokens whatever theme the page is in (the
 * brand plugin's `data-theme-scope` set). Decorative.
 *
 * Use when: showing what a theme looks like (ThemeCard, a theme's gallery entry).
 * Don't use when: showing a colour token (ColorSample, TokenCard), light and dark of the live page (SchemeScope).
 */
export interface ThemePreviewProps {
  /** `default` or a selectable variant's name (brand.personalization.themes). */
  readonly theme: string;
  readonly scheme: 'light' | 'dark';
}

/**
 * QrCode — a QR code drawn from text (an `otpauth://` link, a URL) as an image named by `label`: dark modules on a
 * light plate with its quiet zone, in both themes and in forced colours (scanners need the contrast). Encoded on the
 * device (uqr, MIT): the text never leaves it.
 *
 * Use when: someone points another device's camera at the screen to take a value (an authenticator app's set-up, a
 * pairing link). Always offer the value another way too (SecretKeyField, CopyField): not everyone can scan.
 * Don't use when: the value is to be read or copied (SecretKeyField, CopyField), or a picture (Figure).
 */
export interface QrCodeProps {
  /** What it encodes (data). Keep it short: longer text makes a denser code that is harder to scan. */
  readonly value: string;
  /** The image's name ("QR code for your authenticator app"). */
  readonly label: CopyText;
  /** The side: `sm` 8rem, `md` (default) 11rem, `lg` 14rem. */
  readonly size?: 'sm' | 'md' | 'lg';
  /** Error correction (default `M`: survives about 15 % damage; `L` keeps long text scannable). */
  readonly errorCorrection?: 'L' | 'M' | 'Q' | 'H';
}

/**
 * RecoveryCodeGrid — one-time recovery codes as a numbered list in mono, two columns where there is room (one on
 * phones), each code its own item; `used` codes are struck through and say so in words.
 *
 * Use when: showing a set of backup codes (inside RecoveryCodeList, or a printout view).
 * Don't use when: one value to copy (CopyField, SecretKeyField), or codes with actions (RecoveryCodeList).
 */
export interface RecoveryCodeGridProps {
  /** Names the list ("Recovery codes"). */
  readonly label: CopyText;
  /** The codes, as the user will type them (data). */
  readonly codes: readonly string[];
  /** Codes already spent: struck through, "used". */
  readonly used?: readonly string[];
}

/**
 * RecoveryCodeList — recovery codes to keep (a RecoveryCodeGrid) with what to do with them: Copy all, Download (a
 * text file, when `onDownload` is given) and New codes (`onRegenerate`), above them a note that each works once and
 * they are shown only now.
 *
 * Use when: two-factor's recovery codes right after they are made (set-up, regeneration).
 * Don't use when: codes are only listed (RecoveryCodeGrid), or one secret to copy (SecretKeyField).
 */
export interface RecoveryCodeListProps {
  /** Names the codes' list ("Recovery codes"). */
  readonly label: CopyText;
  readonly codes: readonly string[];
  readonly used?: readonly string[];
  /** Saves them as a text file; omit where the platform cannot save files (then only Copy all shows). */
  readonly onDownload?: () => void;
  /** Makes new codes (the old ones stop working): the caller confirms and re-authenticates first. */
  readonly onRegenerate?: () => void;
  /** New codes are on their way (`loading` on New codes). */
  readonly regenerating?: boolean;
  /** The note above the codes (default: each works once, keep them safe, shown only now). */
  readonly description?: CopyText;
}

/**
 * AuthenticatorSetup — "add this account to your authenticator app": the steps in words, the QR code of `uri`, and
 * under "Can't scan it?" the key to type (SecretKeyField) with the settings an app may ask for (account, time-based,
 * digits, period).
 *
 * Use when: the first step of a TOTP two-factor set-up (the confirm-code step and the recovery codes follow).
 * Don't use when: a QR code alone (QrCode), or a secret to copy that no app scans (SecretKeyField).
 */
export interface AuthenticatorSetupProps {
  /** The `otpauth://totp/…` link the QR code holds (data). */
  readonly uri: string;
  /** The base32 secret, for typing in (data). */
  readonly secret: string;
  /** The account the app lists it under (data: an email). */
  readonly accountName: string;
  /** Who the app says it is for (data: the app's name). */
  readonly issuer: string;
  /** Default 6. */
  readonly digits?: number;
  /** Default 30. */
  readonly periodSeconds?: number;
  /** Open "Can't scan it?" from the start (a phone that is itself the authenticator). Default false. */
  readonly showKey?: boolean;
}

/**
 * SecurityMethodRow — one way of signing in or of proving who you are (a password, two-factor, passkeys): an icon,
 * its name and what it does, whether it is on (in words, with a tone), facts (a MetaLine: since when, codes left) and
 * its actions (an ActionBar).
 *
 * Use when: a security settings page lists the account's sign-in methods with their state and actions.
 * Don't use when: a plain on/off setting (SettingRow with a Switch), or a list of things of one kind (PasskeyList,
 * SessionList).
 */
export interface SecurityMethodRowProps {
  readonly icon: IconName;
  readonly title: CopyText;
  readonly description?: CopyText;
  /** Its state in words ("On", "Off") and tone: the words carry it. */
  readonly status?: { readonly tone: Tone; readonly label: CopyText };
  readonly meta?: readonly MetaItem[];
  readonly actions?: readonly ActionSpec[];
  /** Names the actions' group ("Two-factor actions"). */
  readonly actionsLabel?: CopyText;
}

/** What kind of device (the contract's `DeviceKind`): the row's icon. */
export type DeviceKindValue = 'desktop' | 'mobile' | 'tablet' | 'unknown';

/** Which build of the app (the contract's `SessionApp`): named in words by the library. */
export type DeviceAppValue = 'web' | 'desktop' | 'android' | 'ios' | 'other';

/** A device as the server describes it (lines up with the contract's `DeviceInfo`). Strings are data. */
export interface DeviceValue {
  readonly kind: DeviceKindValue;
  readonly os: string | null;
  /** The browser or app and its version ("Chrome 141"). */
  readonly client: string | null;
}

/** Roughly where (lines up with the contract's `ApproximateLocation`). Data. */
export interface LocationValue {
  readonly city: string | null;
  readonly country: string | null;
}

/** One signed-in session (lines up with the contract's `DeviceSession`). */
export interface DeviceSessionItem {
  readonly id: string;
  readonly device: DeviceValue;
  readonly app: DeviceAppValue;
  readonly location: LocationValue | null;
  /** ISO-8601. */
  readonly lastActiveAt: string;
  /** This device: marked, and never offered a sign-out (Sign out does that). */
  readonly current: boolean;
  /** Its sign-out is running. */
  readonly pending?: boolean;
}

/**
 * DeviceRow — one signed-in device: its kind as an icon, "Chrome 141 on macOS", the app, roughly where and when it
 * was last active, "This device" on the current one, and Sign out on the others.
 *
 * Use when: a list of sessions or devices (inside SessionList, or a RowList of your own).
 * Don't use when: a sign-in event (LoginEventRow), a person (PersonCell).
 */
export interface DeviceRowProps {
  readonly session: DeviceSessionItem;
  /** Adds Sign out (never on the current session). */
  readonly onSignOut?: (id: string) => void;
}

/**
 * SessionList — every signed-in session as DeviceRows, this device first then the most recently active, and under
 * them "Sign out of all other sessions" while there are others.
 *
 * Use when: account security's devices list.
 * Don't use when: the history of sign-ins (LoginEventList), people (MemberTable).
 */
export interface SessionListProps {
  /** Names the list ("Signed-in devices"). */
  readonly label: CopyText;
  readonly sessions: readonly DeviceSessionItem[];
  readonly onSignOut?: (id: string) => void;
  /** Adds "Sign out of all other sessions" (the caller confirms). */
  readonly onSignOutOthers?: () => void;
  /** That sign-out is running. */
  readonly signingOutOthers?: boolean;
}

/** How a sign-in ended (the contract's `LoginResult`). */
export type LoginResultValue = 'success' | 'failed' | 'blocked' | 'second-factor';

/** One sign-in (lines up with the contract's `LoginEvent`). */
export interface LoginEventItem {
  readonly id: string;
  /** ISO-8601. */
  readonly at: string;
  readonly result: LoginResultValue;
  readonly method: 'password' | 'passkey' | 'email-code';
  readonly secondFactor: 'totp' | 'recovery-code' | null;
  readonly device: DeviceValue;
  readonly app: DeviceAppValue;
  readonly location: LocationValue | null;
  /** It began this session: marked, and not reportable. */
  readonly current: boolean;
}

/**
 * LoginEventRow — one sign-in: how it ended in words with its tone (Signed in, Wrong password or code, Blocked,
 * Second step not finished), how (password, passkey, email code, with the second step), the device, roughly where
 * and when; "This session" on the current one, and "This wasn't me" on the others.
 *
 * Use when: a sign-in history (inside LoginEventList).
 * Don't use when: a signed-in device (DeviceRow), an audit trail of other actions (AuditLogView).
 */
export interface LoginEventRowProps {
  readonly event: LoginEventItem;
  /** Adds "This wasn't me" (never on the current sign-in): the caller confirms, then secures the account. */
  readonly onReport?: (id: string) => void;
}

/**
 * LoginEventList — recent sign-ins as LoginEventRows, newest first, with an empty line when there are none.
 *
 * Use when: account security's sign-in history.
 * Don't use when: the signed-in devices (SessionList), a log of other actions (AuditLogView, ActivityFeed).
 */
export interface LoginEventListProps {
  /** Names the list ("Recent sign-ins"). */
  readonly label: CopyText;
  readonly events: readonly LoginEventItem[];
  readonly onReport?: (id: string) => void;
  /** Shown when there are none (default: the library's "No sign-ins yet"). */
  readonly empty?: CopyText;
}

/** One passkey (lines up with the contract's `Passkey`). Strings are data. */
export interface PasskeyItem {
  readonly id: string;
  /** The user's name for it. */
  readonly name: string;
  /** Where it lives ("iCloud Keychain"); null when unknown. */
  readonly authenticator: string | null;
  /** Backed up and synced across the user's devices: a "Synced" badge. */
  readonly synced: boolean;
  /** ISO-8601. */
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
}

/**
 * PasskeyRow — one passkey: its name, "Synced" when it is, where it lives, when it was added and last used, and
 * Rename / Remove as icon buttons whose names carry the passkey's name.
 *
 * Use when: a list of passkeys (inside PasskeyList).
 * Don't use when: a signed-in device (DeviceRow), an API key or token (CopyField with its own list).
 */
export interface PasskeyRowProps {
  readonly passkey: PasskeyItem;
  readonly onRename?: (id: string) => void;
  readonly onRemove?: (id: string) => void;
}

/**
 * PasskeyList — the account's passkeys as PasskeyRows, with an empty line when there are none, and "Add a passkey"
 * under them when `onAdd` is given.
 *
 * Use when: account security's passkeys.
 * Don't use when: other credentials (a list of your own with ListRow).
 */
export interface PasskeyListProps {
  /** Names the list ("Passkeys"). */
  readonly label: CopyText;
  readonly passkeys: readonly PasskeyItem[];
  readonly onRename?: (id: string) => void;
  readonly onRemove?: (id: string) => void;
  /** Adds "Add a passkey". */
  readonly onAdd?: () => void;
  /** Adding is running. */
  readonly adding?: boolean;
  /** Shown when there are none (default: the library's "No passkeys yet"). */
  readonly empty?: CopyText;
}

/** Where a "download my data" archive stands. */
export type DataExportState = 'preparing' | 'ready' | 'expired' | 'failed';

/** One "download my data" archive (ExportRequestRow, ExportRequestList). Dates are ISO timestamps. */
export interface DataExportItem {
  readonly id: string;
  readonly status: DataExportState;
  readonly requestedAt: string;
  /** When the link stops (ready) or stopped (expired) working; null while preparing. */
  readonly expiresAt: string | null;
  /** Null while preparing. */
  readonly sizeBytes: number | null;
}

/**
 * ExportRequestRow — one "download my data" archive: when it was requested, its status in words (Preparing with an
 * indeterminate bar, Ready, Expired, Failed), its size and when its link expires, and Download while it is ready.
 *
 * Use when: a row of an export history (inside ExportRequestList or a RowList).
 * Don't use when: files the user uploaded (FileStatusList), or a billing document (InvoiceList).
 */
export interface ExportRequestRowProps {
  readonly item: DataExportItem;
  /** Download (shown only while `ready`). */
  readonly onDownload: (id: string) => void;
}

/**
 * ExportRequestList — the history of "download my data" archives, newest first (ExportRequestRow each), with an
 * empty line when there is none.
 *
 * Use when: the user's data exports in a privacy section.
 * Don't use when: any other list of files (FileStatusList, RowList).
 */
export interface ExportRequestListProps {
  /** Names the list. */
  readonly label: CopyText;
  readonly items: readonly DataExportItem[];
  readonly onDownload: (id: string) => void;
  /** Shown when there is no export yet. */
  readonly empty: CopyText;
}

/** One line of a DeletionChecklist: what (and, for kept data, why and how long). */
export interface DeletionChecklistItem {
  readonly id: string;
  readonly label: CopyText;
  /** Kept data: the reason and the period ("Tax law · 10 years"). */
  readonly detail?: CopyText;
}

/**
 * DeletionChecklist — what deleting an account (or anything irreversible) does, as two titled lists: what is deleted
 * (each with a cross) and what is kept and why (each with its reason and period, e.g. legal retention).
 *
 * Use when: explaining consequences before an irreversible deletion.
 * Don't use when: a to-do list (StepList), or a plain list of facts (DescriptionList).
 */
export interface DeletionChecklistProps {
  readonly deleted: readonly DeletionChecklistItem[];
  readonly retained: readonly DeletionChecklistItem[];
  /** The two lists' heading level (default 4: inside a settings section in a dialog). */
  readonly headingLevel?: 3 | 4;
}

/**
 * LegalDocument — a legal page (terms of service, privacy policy): the title, its version and effective date, an
 * optional notice (a draft or placeholder warning), then the document's body (rendered markdown, given as children),
 * at a reading measure.
 *
 * Use when: showing a versioned legal text (a page of its own, or in a dialog).
 * Don't use when: help or product content (a document view), or release notes.
 */
export interface LegalDocumentProps {
  readonly title: CopyText;
  readonly version: string;
  /** The ISO date (`YYYY-MM-DD`) this version takes effect. */
  readonly effective: string;
  /** A callout above the body (a placeholder warning). */
  readonly notice?: ReactNode;
  readonly children: ReactNode;
  /** 1 on a page of its own (default), 2 inside a dialog. */
  readonly headingLevel?: 1 | 2;
}

/**
 * ReportStatusBadge — where a report stands, as a worded Badge: Received, Under review, Action taken, Closed. The
 * words carry it; the tone only echoes it.
 *
 * Use when: a report's status in a list or a panel (ReportStatusList, a case).
 * Don't use when: a moderation case's severity (SeverityBadge), any other status (StatusIndicator, Badge).
 */
export interface ReportStatusBadgeProps {
  readonly status: ReportStatusName;
}

/**
 * ReportStatusList — the user's own reports, newest first: what was reported (data), its kind and reason, when, the
 * status (ReportStatusBadge) and, once closed, the outcome in words. A RowList of ListRows, with an empty line and a
 * `footer` for paging.
 *
 * Use when: "Your reports" (settings, a safety page).
 * Don't use when: moderators' cases (ModerationQueue), notifications (NotificationList).
 */
export interface ReportStatusListProps {
  readonly label: CopyText;
  readonly items: readonly ReportStatusItem[];
  readonly empty: CopyText;
  readonly footer?: ReactNode;
}

/**
 * BlockedPeopleList — the people the user blocked: each with an avatar, the name, when they were blocked and an
 * Unblock button (described by the name; `pending` shows it busy). A RowList with an empty line.
 *
 * Use when: the blocked people in settings.
 * Don't use when: members of a team (MemberTable), muted conversations (a list of ListRows with their own action).
 */
export interface BlockedPeopleListProps {
  readonly label: CopyText;
  readonly people: readonly BlockedPersonItem[];
  readonly empty: CopyText;
  readonly onUnblock: (id: string) => void;
  /** Default "Unblock". */
  readonly unblockLabel?: CopyText;
}

/**
 * SeverityBadge — how urgent a moderation case is, as a worded Badge (Low, Medium, High, Critical) in a tone that
 * rises with it. The words carry it.
 *
 * Use when: a case's severity in the queue or the case view.
 * Don't use when: a task's priority (TaskCard badges), a report's status (ReportStatusBadge).
 */
export interface SeverityBadgeProps {
  readonly severity: ModerationSeverity;
}

/**
 * ModerationQueue — the cases to review: a FilterBar (the caller's `filters`: status, reason, severity), then a
 * DataTable with row selection, sortable columns (the case — a button that opens it —, severity, reasons, reports,
 * status, and age against the review deadline, CaseAge) and, while rows are selected, an ActionBar of bulk actions
 * ("3 selected"). Which built-in columns show is `columns`; `extraColumns` add the caller's own.
 *
 * Use when: a moderation queue (Admin › Moderation), any triage list of reports.
 * Don't use when: the user's own reports (ReportStatusList), an event log (AuditLogView).
 */
export interface ModerationQueueProps<T extends ModerationQueueItem> {
  readonly label: CopyText;
  readonly rows: readonly T[];
  readonly filters: readonly FilterSpec[];
  readonly onClearFilters?: () => void;
  /** Opens a case (its title button). */
  readonly onOpen: (row: T) => void;
  /** Built-in columns, in order (default: all). */
  readonly columns?: readonly ModerationQueueColumn[];
  readonly extraColumns?: readonly DataTableColumn<T>[];
  /** Row selection, controlled; with `bulkActions`, the bar of what to do with the selection. */
  readonly selectedIds?: ReadonlySet<string>;
  readonly onSelectionChange?: (selectedIds: ReadonlySet<string>) => void;
  readonly bulkActions?: readonly ActionSpec[];
  readonly empty: EmptyStateProps;
  readonly loading?: boolean;
  /** After the table: a CollectionFooter (Load more). */
  readonly footer?: ReactNode;
  /** The clock for the ages (tests, the gallery). Default: now. */
  readonly now?: number;
}

/**
 * ModerationCaseView — one moderation case in full, as a panel's content (a Sheet or a SidePanel frames it): a
 * DetailPanel whose header is the target's kind, what was reported, the severity and status, and the moderator's
 * actions (an ActionBar: dismiss, remove, warn, suspend, ban, escalate); its properties (who it is about, reasons,
 * reports, age); then sections: the reported content (quoted), the conversation around it (CaseContext), the reports
 * with each reporter's record (CommentItems), what moderators did, and what happened before about the same person
 * (ActivityFeeds). `sections` adds the caller's own after them.
 *
 * Use when: reviewing a case before acting on it.
 * Don't use when: a task or another record (DetailPanel directly), the queue itself (ModerationQueue).
 */
export interface ModerationCaseViewProps {
  /** The target's kind in words ("Message"): the eyebrow. */
  readonly kind: CopyText;
  /** What was reported (data). */
  readonly title: string;
  readonly headingLevel?: 2 | 3 | 4;
  readonly severity: ModerationSeverity;
  readonly status: BadgeSpec;
  readonly properties: readonly DescriptionItem[];
  /** The reported text (data); omit when there is none. */
  readonly excerpt?: string;
  /** The conversation around a reported message; omit or empty for other targets. */
  readonly context?: readonly CaseContextItem[];
  readonly reports: readonly CaseReportItem[];
  /** What moderators did on this case, oldest first. */
  readonly actionsTaken: readonly ActivityFeedEntry[];
  /** Earlier cases about the same person, newest first. */
  readonly history: readonly ActivityFeedEntry[];
  readonly actions?: readonly ActionSpec[];
  readonly overflow?: readonly MenuItemSpec[];
  /** More sections after the built-in ones. */
  readonly sections?: readonly DetailSectionSpec[];
}

/**
 * CaseAge — how long a case has waited against its review deadline, in words and a tone: "Due in 5 hr." (on time),
 * the warning tone in the last half of the window, "Overdue: due 2 hr. ago" in the danger tone with its icon (never
 * colour alone); a closed case shows when it was reported. Times in the catalog's locale; a `<time>` for the deadline.
 *
 * Use when: an SLA or a deadline beside a queued item (ModerationQueue, a support ticket).
 * Don't use when: a plain timestamp (MetaLine `time`), a running duration (ElapsedTime), a due date of a task
 * (TaskCard meta).
 */
export interface CaseAgeProps {
  /** When the clock started (ISO-8601): the first report. */
  readonly since: string;
  /** When a review is due (ISO-8601). */
  readonly dueAt: string;
  readonly closed?: boolean;
  /** The clock in epoch ms (tests, the gallery). Default: now. */
  readonly now?: number;
}

/**
 * CaseContext — the messages around a reported one, oldest first, as moderators read them: each with its author,
 * time and text (data, as plain text), the reported message marked with a "Reported" badge and an edge (never colour
 * alone). An ordered list, named by `label`.
 *
 * Use when: the context of a reported message in a case.
 * Don't use when: a live conversation (the chat timeline), a quote of one message (QuotedMessage).
 */
export interface CaseContextProps {
  readonly label: CopyText;
  readonly messages: readonly CaseContextItem[];
  /** Shown when there are no messages. */
  readonly empty?: CopyText;
}

/** A classifier's certainty, as safety notices take it. */
export type SafetyLevelName = 'low' | 'medium' | 'high';

/** What a safety verdict asks the client to do with the content. */
export type SafetyActionName = 'none' | 'warn' | 'blur' | 'withhold';

/** How urgent a moderation case is. */
export type ModerationSeverity = 'low' | 'medium' | 'high' | 'critical';

/** Where a report stands, as its reporter sees it. */
export type ReportStatusName = 'received' | 'reviewing' | 'actioned' | 'dismissed';

/** One reason of a ReasonPicker: its id (the registry's), words and an optional line of help. */
export interface ReportReasonOption {
  readonly id: string;
  readonly label: CopyText;
  readonly description?: CopyText;
}

/** What a ReportDialog hands back: the reason, the details (trimmed) and whether to block too. */
export interface ReportSubmission {
  readonly reason: string;
  readonly details: string;
  readonly alsoBlock: boolean;
}

/** One report of a ReportStatusList. `title` is data; the rest are words. */
export interface ReportStatusItem {
  readonly id: string;
  readonly title: string;
  /** The target's kind ("Message"). */
  readonly kind: CopyText;
  readonly reason: CopyText;
  readonly status: ReportStatusName;
  /** What was done, once closed. */
  readonly outcome?: CopyText;
  /** ISO-8601. */
  readonly reportedAt: string;
}

/** One person of a BlockedPeopleList (data). */
export interface BlockedPersonItem {
  readonly id: string;
  readonly name: string;
  readonly initials: string;
  readonly avatarSrc?: string;
  /** ISO-8601. */
  readonly blockedAt: string;
  /** The unblock is being saved. */
  readonly pending?: boolean;
}

/** One case of a ModerationQueue. `title`, `excerpt` and `subject` are data. */
export interface ModerationQueueItem {
  readonly id: string;
  readonly title: string;
  /** The target's kind ("Message"). */
  readonly kind: CopyText;
  readonly excerpt?: string;
  /** Who it is about. */
  readonly subject?: string;
  /** The reasons in words, most reported first. */
  readonly reasons: CopyText;
  readonly reportCount: number;
  readonly severity: ModerationSeverity;
  readonly status: BadgeSpec;
  /** ISO-8601: the first report. */
  readonly reportedAt: string;
  /** ISO-8601: the review deadline. */
  readonly dueAt: string;
  readonly closed: boolean;
}

/** ModerationQueue's built-in columns. */
export type ModerationQueueColumn = 'case' | 'severity' | 'reasons' | 'reports' | 'status' | 'age';

/** One message of a CaseContext (data but `reported`). */
export interface CaseContextItem {
  readonly id: string;
  readonly author: string;
  readonly initials: string;
  readonly text: string;
  /** ISO-8601. */
  readonly at: string;
  readonly reported: boolean;
}

/** One report of a case: who, why (words), their details (data) and their record as a reporter (words). */
export interface CaseReportItem {
  readonly id: string;
  readonly reporter: string;
  readonly initials: string;
  readonly reason: CopyText;
  readonly details: string;
  /** ISO-8601. */
  readonly at: string;
  /** "4 reports, 3 upheld". */
  readonly record?: CopyText;
}
/** One place a share can go in a SharePicker (a ShareDestination). */
export interface ShareDestinationSpec {
  readonly id: string;
  readonly icon: IconName;
  /** Copy ("New chat") or data (a conversation's title). */
  readonly title: CopyText | string;
  readonly description?: CopyText | string;
  readonly onSelect: () => void;
  /** It is being opened. */
  readonly pending?: boolean;
  readonly disabled?: boolean;
}

/** A titled group of destinations ("Start something new", "Send to a conversation"). */
export interface ShareDestinationGroup {
  readonly id: string;
  readonly label: CopyText;
  readonly destinations: readonly ShareDestinationSpec[];
  /** Shown instead of the destinations when there are none (no recent conversations). */
  readonly empty?: CopyText;
}

/**
 * SharePicker — "Share to…": what arrived (a SharePreview) and where it can go, in titled groups of
 * ShareDestinations (new chat, a recent conversation, Documents, Files…). Destinations are data, so each product
 * decides which exist (the app builds them from the features that ship). While one is `pending` the others wait.
 *
 * Use when: content shared into the app from outside (the web share target, an OS share extension) needs a home.
 * Don't use when: sharing OUT of the app (ShareDialog), moving a file between folders (a Menu or a dialog of its own).
 */
export interface SharePickerProps {
  /** Names the picker (the page's heading says what it is). */
  readonly label: CopyText;
  readonly preview: SharePreviewProps;
  readonly groups: readonly ShareDestinationGroup[];
  /** Default 2. */
  readonly headingLevel?: 2 | 3;
}

/** One shared file in a SharePreview. */
export interface SharedFileSpec {
  readonly id: string;
  /** Data. */
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

/**
 * SharePreview — what someone shared into the app, as it arrived: its title, the text (clamped), the link, the files
 * (AttachmentChips, no remove) and how many were left out. All of it is data, rendered as text: a shared link is
 * shown, never followed.
 *
 * Use when: the top of a SharePicker, or any review of incoming content before it is filed.
 * Don't use when: a sent message's files (AttachmentTile), a link in a message (markdown).
 */
export interface SharePreviewProps {
  /** Data. */
  readonly title?: string;
  readonly text?: string;
  readonly url?: string;
  readonly files?: readonly SharedFileSpec[];
  /** Files the share left out (too many, too large). */
  readonly skipped?: number;
  /** Default 3. */
  readonly headingLevel?: 2 | 3 | 4;
}

/**
 * ShareDestination — one place a share can go: an icon tile, a title and a line on what happens, as one button (a
 * list item of a SharePicker group). `pending` shows it working.
 *
 * Use when: a destination of a SharePicker, or a similar "choose where it goes" list of one-tap choices.
 * Don't use when: navigation (NavItem, Link), a choice in a form (RadioGroup).
 */
export type ShareDestinationProps = Omit<ShareDestinationSpec, 'id'>;

/**
 * PermissionLabel — one permission in words: its name, what it lets a role do (`description`), and what it needs to
 * mean anything ("Needs View projects"), so a person editing a role sees the consequence before ticking it. The row
 * header of a PermissionMatrix; text only.
 *
 * Use when: naming a permission or a capability toggle together with its explanation and prerequisites.
 * Don't use when: a setting with its own control (SettingRow), a field's label (the field's `label` and
 * `description`).
 */
export interface PermissionLabelProps {
  /** The permission's name ("Edit projects"). */
  readonly label: CopyText;
  /** What it allows, in a sentence. */
  readonly description?: CopyText;
  /** The names of the permissions it needs, drawn as "Needs View projects and View members". */
  readonly needs?: readonly CopyText[];
  /** Id of the name (a control's `aria-labelledby`). */
  readonly id?: string;
}

/**
 * InviteCard — what an invitation offers, at a glance: the organisation (its avatar and name), who sent it and the
 * role it gives ("Robin Park invited you to join as Guest"), the project it also adds you to, when it expires, a
 * status badge and the answers (Accept / Decline) from data. An ItemCard with the invitation's own wording.
 *
 * Use when: one invitation shown to the person invited (an invite link's landing, a pending invitation in settings).
 * Don't use when: the inviting side's list of sent invitations (InviteList), a person (ProfileCard).
 */
export interface InviteCardProps {
  /** The organisation's name (data): the card's title. */
  readonly orgName: string;
  /** A resolved picture URL of the organisation; initials otherwise. */
  readonly orgAvatarSrc?: string;
  /** Who sent it (data). */
  readonly inviterName: string;
  /** The role offered (data: a role's name). */
  readonly roleName: string;
  /** The project it also adds the person to (data), if any. */
  readonly projectName?: string | null;
  /** ISO-8601: "Expires 3 Oct" (or "Expired 3 Oct" with `expired`). */
  readonly expiresAt?: string;
  readonly expired?: boolean;
  /** The invited address (data), shown when it matters (a shared device, another account). */
  readonly email?: string;
  readonly status?: BadgeSpec;
  readonly actions?: readonly ActionSpec[];
  /** Default 2. */
  readonly headingLevel?: 2 | 3 | 4;
}

/* ── Mail kit (packages/ui/src/Mail): the inbox, the reading pane, compose, labels, rules and accounts ── */
/*
 * Presentational parts for a mail client. Their data types mirror the mail contract's shapes structurally (an
 * address, a label, a mailbox, an account, a rule) without importing it, so a page passes the contract's objects
 * straight in and the kit stays when the Mail tab is removed. Names, addresses, subjects and message text are DATA,
 * rendered as given; every other word is catalog copy (`ui.mail.*`). Behaviour comes from callbacks; which actions
 * exist is decided by the caller (absent callback: absent control), so capability switches fold cleanly.
 */

/** An email address and its display name (the contract's `MailAddress`). */
export interface MailAddressSpec {
  readonly name: string | null;
  readonly email: string;
}

/** A label as chips and pickers draw it: its name (data) and its colour, one of the brand's tones. */
export interface MailLabelSpec {
  readonly id: string;
  readonly name: string;
  /** Null: no colour (a neutral chip). */
  readonly tone: Tone | null;
}

/** The system mailboxes (the contract's `MailSystemRole`), in the order a nav lists them. */
export type MailRole = 'inbox' | 'snoozed' | 'sent' | 'scheduled' | 'drafts' | 'archive' | 'all' | 'spam' | 'trash';

/** The split inbox's categories (the contract's `MailCategory`). */
export type MailCategoryName = 'primary' | 'updates' | 'promotions' | 'social' | 'forums';

/** Where a mailbox lives (the contract's `MailProvider`). */
export type MailProviderName = 'gmail' | 'microsoft' | 'imap';

/** An account's connection (the contract's `MailAccountStatus`). */
export type MailAccountState = 'authorizing' | 'syncing' | 'connected' | 'needs_reauth' | 'error';

/** One authentication check's result (the contract's `MailAuthVerdict`). */
export type MailAuthResult = 'pass' | 'fail' | 'softfail' | 'neutral' | 'none' | 'error';

/** The `Authentication-Results` summary of a message (the contract's `MailAuthentication`). */
export interface MailAuthSummary {
  readonly spf: MailAuthResult;
  readonly dkim: MailAuthResult;
  readonly dmarc: MailAuthResult;
  readonly aligned: boolean;
}

/** Why a message looks risky (the contract's `MailSecurityWarning`). */
export type MailWarningCode =
  | 'auth_failed'
  | 'lookalike_domain'
  | 'display_name_spoof'
  | 'reply_to_mismatch'
  | 'first_time_sender'
  | 'link_mismatch'
  | 'dangerous_attachment';

/** An answer to an invitation (the contract's `MailInviteResponse`). */
export type MailRsvp = 'accepted' | 'tentative' | 'declined' | 'needs_action';

/** How dense a thread list is: `comfortable` (two lines a row: who and when, then subject and snippet) or `compact`. */
export type MailDensity = 'comfortable' | 'compact';

/**
 * The small state marks of a thread (each an icon with its word for assistive technology). Times are ISO
 * timestamps (shown in the catalog's locale).
 */
export interface MailThreadMarks {
  readonly starred?: boolean;
  readonly important?: boolean;
  readonly attachment?: boolean;
  readonly invite?: boolean;
  readonly muted?: boolean;
  /** Hidden from the inbox until then. */
  readonly snoozedUntil?: string | null;
  /** A follow-up reminder at that time. */
  readonly followUpAt?: string | null;
  /** A send scheduled in the thread, at that time. */
  readonly scheduledSendAt?: string | null;
}

/** What is checked in a list, for a select-all control. */
export type MailSelection = 'none' | 'some' | 'all';

/** One mailbox of a MailboxNav (the contract's `Mailbox` fields it reads). */
export interface MailboxNavItem {
  readonly id: string;
  /** `system` mailboxes take their icon and (with `name` null or empty) their name from `role`. */
  readonly kind: 'system' | 'folder' | 'label';
  readonly role: MailRole | null;
  /** The provider's or user's name (data); a system mailbox's role word is used when empty. */
  readonly name: string;
  /** Nests under that mailbox (folders, nested labels). */
  readonly parentId: string | null;
  readonly color: Tone | null;
  readonly unreadCount: number;
  /** Drafts and scheduled sends count everything in them. */
  readonly totalCount?: number;
}

/** One account of a MailboxNav, with its mailboxes. */
export interface MailboxNavAccount {
  readonly id: string;
  /** What the user calls it ("Work"): data. */
  readonly label: string;
  readonly email: string;
  readonly tone: Tone | null;
  readonly mailboxes: readonly MailboxNavItem[];
}

/** The scan state of an attachment (the contract's `MailAttachmentScan`). */
export type MailAttachmentScanState = 'pending' | 'clean' | 'infected' | 'unscanned';

/** One attachment of a message. */
export interface MailAttachmentSpec {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly scan: MailAttachmentScanState;
  /** Images: a resolved preview (blob: or same-origin URL). */
  readonly previewSrc?: string;
}

/**
 * MailSenderBanner — a note above a message's body about its sender or content:
 *  - `external`: from outside the organisation (a quiet notice);
 *  - `phishing`: the message looks risky: each warning in words, the SPF/DKIM/DMARC results, and Report / "It's
 *    safe" actions (danger tone);
 *  - `remote-content`: pictures were blocked (how many, trackers blocked too), with "Show images" and "Always show
 *    from {sender}".
 * A Callout with an ActionBar.
 *
 * Use when: the reading pane's safety notes.
 * Don't use when: an app-wide message (Banner), a passing confirmation (useToast).
 */
export type MailSenderBannerProps =
  | { readonly kind: 'external'; readonly senderEmail: string }
  | {
      readonly kind: 'phishing';
      readonly warnings: readonly MailWarningCode[];
      readonly authentication?: MailAuthSummary;
      readonly onReport?: () => void;
      readonly onTrust?: () => void;
    }
  | {
      readonly kind: 'remote-content';
      /** Remote resources held back (pictures, stylesheets). */
      readonly blockedCount: number;
      /** Of them, trackers (never loaded). */
      readonly trackerCount?: number;
      readonly senderEmail: string;
      readonly onShow: () => void;
      /** Trust the sender for good; omit to offer only "Show images". */
      readonly onAlwaysShow?: () => void;
    };

/** A file on a draft (an upload, or forwarded from a message), as the composer lists it. */
export interface MailDraftFileSpec {
  readonly id: string;
  readonly file: AttachmentFile;
  /** Upload progress 0–1 while uploading. */
  readonly progress?: number;
  /** Why it failed (catalog text). */
  readonly error?: CopyText;
  readonly previewSrc?: string;
}

/** A signature or a template the composer offers (names are data). */
export interface MailSnippetChoice {
  readonly id: string;
  readonly name: string;
}

/** One ready-made time of a WhenPicker ("Tomorrow, 8:00"). */
export interface WhenPreset {
  readonly id: string;
  readonly label: CopyText;
  /** ISO timestamp. */
  readonly at: string;
}

/**
 * WhenPicker — pick a moment: a popover of ready-made times (each with its weekday and time) and "Pick date and
 * time" (a DatePicker and a TimeField, checked against `min`/`max`). A popover's trigger button opens it; the choice
 * comes back as an ISO timestamp. Snooze, scheduled send and follow-up reminders are presets of it.
 *
 * Use when: "when should this happen" with a few likely answers.
 * Don't use when: a date in a form (DatePicker), a span (DateRangePicker), a time of day alone (TimeField).
 */
export interface WhenPickerProps {
  readonly trigger: { readonly label: CopyText; readonly icon?: IconName };
  /** The popover's title (default the trigger's label). */
  readonly title?: CopyText;
  readonly presets: readonly WhenPreset[];
  readonly onPick: (at: string) => void;
  /** The custom choice's earliest and latest dates (default: from today). */
  readonly min?: IsoDate;
  readonly max?: IsoDate;
  /** The custom choice's button ("Snooze", "Schedule send"). */
  readonly confirmLabel: CopyText;
  /** Clear the current choice ("Unsnooze"), shown first when set. */
  readonly clear?: { readonly label: CopyText; readonly onSelect: () => void };
  readonly disabled?: boolean;
  /** "Now" (tests, screenshots). */
  readonly now?: Date;
}

/** Shared props of the mail WhenPicker presets. */
export interface MailWhenPickerProps {
  readonly onPick: (at: string) => void;
  /** Clear the current choice (Unsnooze, Remove reminder), shown when set. */
  readonly onClear?: () => void;
  readonly max?: IsoDate;
  readonly disabled?: boolean;
  /** An icon-only trigger (a toolbar) instead of words. */
  readonly iconOnly?: boolean;
  readonly now?: Date;
}

/**
 * ScheduleSendPicker — when to send: tomorrow morning, tomorrow afternoon, Monday morning, or a date and time
 * (a WhenPicker).
 *
 * Use when: scheduling a message (MailSendButton draws one).
 * Don't use when: snoozing (SnoozePicker), a reminder (FollowUpPicker).
 */
export type ScheduleSendPickerProps = MailWhenPickerProps;

/**
 * SnoozePicker — hide threads until later: later today, tomorrow, this weekend, next week, or a date and time
 * (a WhenPicker). `onClear` adds Unsnooze.
 *
 * Use when: snoozing one thread or a selection.
 * Don't use when: scheduling a send (ScheduleSendPicker), a reminder (FollowUpPicker).
 */
export type SnoozePickerProps = MailWhenPickerProps;

/**
 * FollowUpPicker — remind me if nobody answers: tomorrow, in three days, next week, or a date and time (a
 * WhenPicker). `onClear` adds "Remove reminder".
 *
 * Use when: a follow-up reminder on a sent thread.
 * Don't use when: snoozing (SnoozePicker).
 */
export type FollowUpPickerProps = MailWhenPickerProps;

/** A search operator the field suggests, with its words ("from:" → "Sender"). */
export interface SearchOperatorHint {
  /** The operator's name in the table (`from`). */
  readonly name: string;
  /** What it filters, in words ("Sender"). */
  readonly label: CopyText;
}

/**
 * SearchQueryField — a search box with operators (the grammar of `parseSearchQuery` over `operators`): the text, and
 * under it each operator as a removable chip (an invalid value marked, with why). While typing it suggests operator
 * names and, after `name:`, an enum's values (the field keeps focus; Up/Down, Enter or Tab picks). Enter searches
 * (`onSubmit`), Escape clears. A `role="search"` landmark.
 *
 * Use when: searching records with typed filters (mail, files, an audit log).
 * Don't use when: a plain filter of a list (TextField `type="search"`, FilterBar), jumping anywhere (CommandPalette).
 */
export interface SearchQueryFieldProps {
  readonly label: CopyText;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onSubmit: (value: string) => void;
  /** The operator table (the same one the server filters with). */
  readonly operators: SearchOperatorTable;
  /** Words for the suggested operators, in the order to offer them (operators without one are not suggested). */
  readonly hints?: readonly SearchOperatorHint[];
  readonly placeholder?: CopyText;
  /** At the field's end (a saved-search menu). */
  readonly trailing?: ReactNode;
  readonly ref?: Ref<HTMLInputElement>;
}

/**
 * TonePicker — one colour from the brand's tones, as named swatches (a radio group: arrows move, the name is read):
 * never a free colour, so a rebrand repaints every choice.
 *
 * Use when: a label's or an account's colour.
 * Don't use when: an exact colour (ColorField), a status (Select).
 */
export interface TonePickerProps {
  readonly label: CopyText;
  readonly value: Tone | null;
  readonly onChange: (tone: Tone) => void;
  /** The tones offered, in order (default all five). */
  readonly tones?: readonly Tone[];
  readonly hideLabel?: boolean;
}

/** A rule's test (the contract's `MailRuleCondition`). */
export type MailRuleConditionSpec =
  | {
      readonly field: 'from' | 'to' | 'subject' | 'body';
      readonly operator: 'contains' | 'not_contains' | 'equals' | 'domain';
      readonly value: string;
    }
  | { readonly field: 'has_attachment'; readonly value: boolean }
  | { readonly field: 'size'; readonly operator: 'larger_than' | 'smaller_than'; readonly bytes: number };

/** What a rule does (the contract's `MailRuleAction`). */
export type MailRuleActionSpec =
  | { readonly type: 'add_label'; readonly labelId: string }
  | { readonly type: 'move'; readonly mailboxId: string }
  | { readonly type: 'archive' }
  | { readonly type: 'mark_read' }
  | { readonly type: 'star' }
  | { readonly type: 'mark_important' }
  | { readonly type: 'categorize'; readonly category: MailCategoryName }
  | { readonly type: 'forward'; readonly to: string }
  | { readonly type: 'trash' };

/** A rule being written (the contract's `MailRuleInput`). */
export interface MailRuleDraft {
  readonly accountId: string | null;
  readonly name: string;
  readonly enabled: boolean;
  readonly match: 'all' | 'any';
  readonly conditions: readonly MailRuleConditionSpec[];
  readonly actions: readonly MailRuleActionSpec[];
  readonly stopProcessing: boolean;
}

/** Names a RuleEditor or RuleRow needs: labels, mailboxes and accounts by id (data). */
export interface MailRuleNames {
  readonly labels: readonly { readonly id: string; readonly name: string }[];
  readonly mailboxes: readonly { readonly id: string; readonly name: string }[];
  /** Accounts a rule may be limited to (none: no account choice). */
  readonly accounts?: readonly { readonly id: string; readonly name: string }[];
}

/** An account as AccountRow shows it (the contract's `MailAccount` fields it reads). */
export interface MailAccountSpec {
  readonly id: string;
  readonly provider: MailProviderName;
  readonly email: string;
  /** What the user calls it ("Work"): data. */
  readonly label: string;
  readonly color: Tone | null;
  readonly status: MailAccountState;
  readonly sync: { readonly lastSyncedAt: string | null; readonly progress: number | null };
  readonly access?: 'personal' | 'shared';
}

/**
 * SelectionCheck — the check box drawn in a row of a multi-select list (a VirtualList with `selectedKeys`): for
 * pointers only (`data-list-toggle`: a click toggles the row; keys select through the list), so it is hidden from
 * assistive technology, which hears the row's own selected state.
 *
 * Use when: a row of a multiple-selection list (MailThreadRow draws one).
 * Don't use when: a check box in a form (Checkbox).
 */
export interface SelectionCheckProps {
  readonly checked: boolean;
}

/** One Gmail-style mail shortcut: its keys (one key, or a `g` sequence) and its words. */
export interface MailShortcut {
  readonly id: MailShortcutId;
  /** One chord, or the keys of a sequence (`['g', 'i']`). */
  readonly keys: readonly string[];
  readonly label: CopyText;
}

/** The mail shortcuts' ids (handlers are keyed by them). */
export type MailShortcutId =
  | 'next'
  | 'previous'
  | 'open'
  | 'archive'
  | 'trash'
  | 'reply'
  | 'replyAll'
  | 'forward'
  | 'compose'
  | 'star'
  | 'select'
  | 'search'
  | 'markRead'
  | 'markUnread'
  | 'goInbox'
  | 'goStarred'
  | 'goSent'
  | 'goDrafts'
  | 'goSnoozed';

/** One mail server as a form edits it (the contract's `MailServerSettings`; the port as typed). */
export interface MailServerDraft {
  readonly host: string;
  readonly port: string;
  readonly security: 'tls' | 'starttls';
}

/** An IMAP account being connected (the contract's IMAP `ConnectMailAccountRequest`, as typed). */
export interface ImapAccountDraft {
  readonly email: string;
  readonly senderName: string;
  readonly username: string;
  readonly password: string;
  readonly imap: MailServerDraft;
  readonly smtp: MailServerDraft;
}

/** The fields of an ImapAccountForm a check can mark. */
export type ImapAccountField =
  'email' | 'senderName' | 'username' | 'password' | 'imapHost' | 'imapPort' | 'smtpHost' | 'smtpPort';

/* ───────────────────────────── coding workspace (packages/ui/src/Code) ───────────────────────────── */
/*
 * The coding workspace's parts (Wave 5B): an editor, diffs, a terminal, trees, the workspace chrome and the coding
 * agent's part cards. Data arrives shaped like the Code API (src/api/contract/code.ts, agent-parts.ts) and every
 * action is a callback. Heavy engines (CodeMirror 6 for CodeEditor and DiffView, xterm.js for Terminal) load in their
 * own lazy chunks when the component first mounts; until then it shows a fallback of the same size (with the text,
 * when it has one). Paths, file names, code, command lines and output are DATA, rendered as given.
 */

/** A 1-based cursor position and how much is selected (StatusBar's "Ln 12, Col 4"). */
export interface CodeCursor {
  readonly line: number;
  readonly column: number;
  /** Characters selected (0: a caret). */
  readonly selected: number;
}

/** A diagnostic as the editor draws it: the language-server proxy's `CodeDiagnostic` (0-based LSP range), any path. */
export type CodeEditorDiagnostic = Pick<CodeDiagnostic, 'range' | 'severity' | 'message' | 'source' | 'code'>;

/** What the editor asks completion for: the 0-based position, the word before it, and whether the user asked. */
export interface CodeCompletionRequest {
  readonly position: CodePosition;
  /** The identifier characters before the cursor ("" right after a dot). */
  readonly prefix: string;
  /** Ctrl+Space (true) rather than typing (false). */
  readonly explicit: boolean;
}

/** Imperative calls on a mounted CodeEditor (all no-ops until its engine has loaded). */
export interface CodeEditorHandle {
  focus(): void;
  /** Scrolls a 1-based line into view and puts the cursor at its start (or `column`). */
  revealLine(line: number, column?: number): void;
  /** Opens the search panel (also Mod+F inside the editor). */
  openSearch(): void;
}

/**
 * CodeEditor — CodeMirror 6, themed from the brand (surface, gutter, selection, cursor, the active line; syntax
 * through the brand's syntax tokens, so code looks exactly like a CodeBlock), in the brand's mono face. Languages
 * come from the registry (`CODE_LANGUAGES`, `registerCodeLanguage`), each loaded on first use. It shows diagnostics
 * (a gutter marker and an underline, the message on hover and in the lint panel), asks the caller for completions
 * and hover text (the language-server proxy), wraps lines on request, has a search panel (Mod+F), is read-only on
 * request, and follows CodeMirror's accessibility guidance: Tab indents by default, Escape then Tab moves focus out,
 * and Ctrl+M (Shift+Alt+M on macOS) toggles Tab between indenting and moving focus.
 *
 * Controlled: it shows `value`, and edits come back through `onChange`. Large files stay smooth: CodeMirror draws
 * only the lines on screen.
 *
 * Use when: the user reads or edits a source file (the Code tab's editor, a config file, a snippet to change).
 * Don't use when: showing code in a message or a doc (CodeBlock), prose or markdown documents (DocumentEditor), a
 * short message (ComposerField), or comparing two versions (DiffView).
 */
export interface CodeEditorProps {
  /** Names the editor for assistive technology ("Editor, src/math.ts"). */
  readonly label: CopyText;
  readonly value: string;
  readonly onChange?: (value: string) => void;
  /**
   * Which document this is (its path). A new key starts a fresh editor state (undo history, selection, scroll);
   * the same key with a new `value` is an edit from outside (another writer), applied as one change.
   */
  readonly documentKey?: string;
  /** A registry language id (`typescript`, `python`, … or one a team registered); null or unknown: plain text. */
  readonly language?: string | null;
  readonly readOnly?: boolean;
  /** Wrap long lines at the edge (default false: they scroll sideways). */
  readonly lineWrapping?: boolean;
  /** The line-number gutter (default true). */
  readonly lineNumbers?: boolean;
  /**
   * Tab indents (default true; Escape then Tab still moves focus on, and Ctrl+M / Shift+Alt+M toggles it). False:
   * Tab always moves focus, for a short field inside a form.
   */
  readonly tabIndents?: boolean;
  readonly diagnostics?: readonly CodeEditorDiagnostic[];
  /** Completions for a position (the proxy's `completion`); the editor aborts a request it no longer needs. */
  readonly onComplete?: (request: CodeCompletionRequest, signal: AbortSignal) => Promise<readonly CodeCompletionItem[]>;
  /** Hover text for a position (the proxy's `hover`), shown as plain text; null: nothing to show. */
  readonly onHover?: (position: CodePosition, signal: AbortSignal) => Promise<string | null>;
  /** Go to definition (F12, or Mod+click): the caller opens the location. */
  readonly onDefinition?: (position: CodePosition) => void;
  readonly onCursorChange?: (cursor: CodeCursor) => void;
  /** Mod+S inside the editor (it never saves by itself). */
  readonly onSave?: () => void;
  /** `fill` (default): the parent's block size (give it a bounded one). `auto`: grows with the text up to `maxLines`. */
  readonly height?: 'fill' | 'auto';
  /** With `height="auto"`: the most lines shown before it scrolls (default 20). */
  readonly maxLines?: number;
  /**
   * Edit the file with other people, through the shared copy (the Code tab's co-editing, A4g.10): the editor attaches
   * it on mount, and from then on the copy is the document (`value` shows until it loads and `onChange` still reports
   * the person's own edits). Built with `createCollab` (`@cuckcode/ui/code`); read once, when the editor mounts.
   */
  readonly collab?: CodeEditorCollab;
  readonly ref?: Ref<CodeEditorHandle>;
}

/** How DiffView lays the two versions out. */
export type DiffLayout = 'split' | 'unified';

/**
 * DiffView — two versions of a file compared (CodeMirror's merge view): side by side (`split`, the original on the
 * inline-start side) or as one document with the removed lines above the added ones (`unified`, the default on
 * compact layouts). Highlighted like the editor, read-only, unchanged stretches folded. With `hunks` (a `file_edit`
 * part's) each hunk gets Accept and Reject at its first line, named by its lines ("Accept lines 12–17").
 *
 * Use when: reviewing a change to one file (the agent's edit, the working tree against the index).
 * Don't use when: a summary of a change inside a chat reply (FileEditCard, with DiffHunks), or editing (CodeEditor).
 */
export interface DiffViewProps {
  /** Names the view ("Changes to src/math.ts"). */
  readonly label: CopyText;
  readonly original: string;
  readonly modified: string;
  readonly language?: string | null;
  /** Controlled layout; default `split` (`unified` on compact layouts). */
  readonly layout?: DiffLayout;
  readonly onLayoutChange?: (layout: DiffLayout) => void;
  /** The edit's hunks (positions in `original` / `modified`): each gets its decision controls or decision word. */
  readonly hunks?: readonly FileEditHunk[];
  /** Accept or reject one hunk (by its `index`). Absent: the decisions show as words only. */
  readonly onHunkDecision?: (index: number, decision: Exclude<HunkDecision, 'pending'>) => void;
  /** Fold unchanged stretches (default true). */
  readonly collapseUnchanged?: boolean;
  readonly lineWrapping?: boolean;
  /** `fill` (default): the parent's block size. `auto`: as tall as the diff, up to `maxLines`. */
  readonly height?: 'fill' | 'auto';
  readonly maxLines?: number;
}

/**
 * DiffHunks — a change as unified-diff hunks, drawn without an editor engine (light enough for every chat reply): each
 * hunk's line range as a heading, its lines with a `+`/`−` mark and the brand's addition and deletion colours, long
 * hunks folded behind "Show more", and HunkActions per hunk when `onHunkDecision` is given.
 *
 * Use when: showing what an edit changed inside a card or a list (FileEditCard).
 * Don't use when: reviewing a whole file's change with its context and syntax colours (DiffView).
 */
export interface DiffHunksProps {
  /** Names the list ("Changes to src/math.ts"). */
  readonly label: CopyText;
  /** Hunks with `index` and `decision` (FileEditHunk) show their decision; plain DiffHunks do not. */
  readonly hunks: readonly (DiffHunk | FileEditHunk)[];
  /** `note`: what the person wrote with Reject (`askNote`). */
  readonly onHunkDecision?: (index: number, decision: Exclude<HunkDecision, 'pending'>, note?: string) => void;
  /** Each hunk's Reject first opens a short optional note for the agent (HunkActions' `askNote`). */
  readonly askNote?: boolean;
  /** No decision can be made right now (one is being sent). */
  readonly disabled?: boolean;
  /** Lines of one hunk shown before its "Show more" (default 12). */
  readonly collapsedLines?: number;
}

/**
 * HunkActions — Accept and Reject for one hunk of an edit, named by the hunk ("Accept lines 12–17"); once decided,
 * the decision in words with its tone.
 *
 * Use when: a decision on part of a change (DiffHunks and DiffView put one on each hunk).
 * Don't use when: deciding a whole edit (the card's ActionBar), or a yes/no question (ConfirmDialog).
 */
export interface HunkActionsProps {
  /** The hunk, for the buttons' names ("lines 12–17"; `hunkRangeLabel()` writes it). */
  readonly hunkLabel: CopyText;
  readonly decision: HunkDecision;
  /** Absent: the decision shows as a word only (read-only). `note`: what the person wrote with Reject (`askNote`). */
  readonly onDecision?: (decision: Exclude<HunkDecision, 'pending'>, note?: string) => void;
  readonly disabled?: boolean;
  /** Reject first opens a short optional note for the agent (why), then decides with it. */
  readonly askNote?: boolean;
}

/**
 * DiffStat — how much a change adds and removes ("+12 −3"), the numbers toned like the diff, read as words ("12 lines
 * added, 3 removed").
 *
 * Use when: the size of a change beside its file (FileEditCard, a changes list).
 * Don't use when: the change itself (DiffHunks, DiffView).
 */
export interface DiffStatProps {
  readonly added: number;
  readonly removed: number;
}

/**
 * CodePane — the frame of a code surface: a title bar (an icon, the title — a path, "Terminal" — facts, and the
 * pane's own controls) over its body (a CodeEditor, a DiffView, a Terminal). A named region.
 *
 * Use when: a code surface needs a header in a layout (the Code tab's editor group, the bottom panel, a review pane).
 * Don't use when: code in a message (CodeBlock), or a card about one thing (PartCard, ResourceCard).
 */
export interface CodePaneProps {
  /** The title (a path, or catalog copy like "Terminal"); also the region's name. */
  readonly title: CopyText | string;
  /** Show the title in the mono face (paths, commands). */
  readonly mono?: boolean;
  readonly icon?: IconName;
  /** Facts after the title (the language, "Read-only", a size). */
  readonly meta?: readonly MetaItem[];
  /** The pane's controls at the end of the title bar (IconButtons, a SegmentedControl, an ActionBar). */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
  /** `fill` (default): take the parent's block size, the body scrolls or fills. `auto`: as tall as the body. */
  readonly height?: 'fill' | 'auto';
}

/** Where a Terminal's output comes from: anything with a `subscribe` (the realtime `code.output` stream, a fake). */
export interface TerminalSource {
  /** Calls `listener` with each chunk of output (text with escape sequences, as the PTY wrote it); returns unsubscribe. */
  subscribe(listener: (data: string) => void): () => void;
}

/** Imperative calls on a mounted Terminal (output written before xterm.js has loaded is kept for it). */
export interface TerminalHandle {
  write(data: string): void;
  clear(): void;
  /** Moves focus into the terminal; asked before xterm.js has loaded, it does so once it has. */
  focus(): void;
  /** Copies the selection through the platform clipboard; false when nothing is selected or copying failed. */
  copySelection(): Promise<boolean>;
}

/**
 * Terminal — a terminal emulator (xterm.js) fed by the caller: output in (`source`, `initialOutput`, or the handle's
 * `write`), keystrokes and pastes out (`onInput`) and its size out (`onResize`), so it sits on the PTY's realtime
 * channel or anything else. Themed from the brand (its ANSI colours from the chart and status tokens) in the mono
 * face, it fits its box as that resizes, opens links through the app's external-link policy, copies with
 * Ctrl+Shift+C (Cmd+C on macOS) and pastes with Ctrl+V or Ctrl+Shift+V (Cmd+V), and keeps a screen-reader mode on by
 * default (an accessible buffer and live announcements of new output; text an input method or a phone keyboard
 * inserts without a key still reaches `onInput`).
 *
 * Use when: an interactive shell or a program's live output with escape sequences (the Code tab's terminal panel).
 * Don't use when: a finished command's output in a card (OutputLog, light and engine-free), or code (CodeBlock).
 */
export interface TerminalProps {
  /** Names the terminal ("Terminal 1, bash"). */
  readonly label: CopyText;
  readonly source?: TerminalSource;
  /** Written first, before `source` (the scrollback kept while the panel was closed). */
  readonly initialOutput?: string;
  /** Typed and pasted data, as a PTY expects it. Absent: the terminal is read-only (no cursor, no input). */
  readonly onInput?: (data: string) => void;
  /** Columns and rows after each fit (send them to the PTY: `code.terminal.resize`). */
  readonly onResize?: (size: { readonly cols: number; readonly rows: number }) => void;
  /** An accessible buffer for screen readers, and new output announced (default true). */
  readonly screenReaderMode?: boolean;
  /** Lines kept above the screen (default 5000). */
  readonly scrollback?: number;
  /** `fill` (default): the parent's block size. `rows`: that many rows tall (`rows`, default 12). */
  readonly height?: 'fill' | 'rows';
  readonly rows?: number;
  readonly ref?: Ref<TerminalHandle>;
}

/**
 * OutputLog — a program's output as text (escape sequences removed), in the mono face: while `streaming` it stays
 * on the newest line; a long log shows its tail first with "Show all" above; Copy copies all of it. A keyboard-
 * scrollable named region; new output is not announced (it would drown everything else).
 *
 * Use when: a command's output in a card (CommandCard), a test run's log, a build log.
 * Don't use when: an interactive terminal (Terminal), code (CodeBlock).
 */
export interface OutputLogProps {
  /** Names the region ("Output of pnpm test"). */
  readonly label: CopyText;
  readonly text: string;
  /** Output is still arriving: the view follows the end. */
  readonly streaming?: boolean;
  /** Lines shown before "Show all" (default 12; the last ones). */
  readonly collapsedLines?: number;
}

/** A row's state as VirtualTree hands it to `renderItem`. */
export interface VirtualTreeRowState {
  /** 1-based depth. */
  readonly level: number;
  /** Parents: open or closed; leaves: undefined. */
  readonly expanded: boolean | undefined;
  readonly selected: boolean;
  readonly focused: boolean;
}

/** Imperative calls on a VirtualTree. */
export interface VirtualTreeHandle {
  /** Scrolls an item into view (its ancestors must be expanded). */
  scrollToId(id: string): void;
  /** Moves focus to an item (scrolling it into view). */
  focusId(id: string): void;
}

/**
 * VirtualTree — the APG tree view for long hierarchies (thousands of rows): only the rows on screen are in the DOM,
 * flattened with `aria-level`, `aria-setsize` and `aria-posinset`. The keyboard is Tree's (Up/Down, Right/Left,
 * Home/End, `*`, typeahead, Enter/Space selects) plus PageUp/PageDown; one tab stop. Children can load lazily: a
 * parent whose `getChildren` answers null shows a loading row under it while expanded. Rows are the caller's
 * content (`renderItem`, no interactive elements inside: per-row actions go in a context menu or `onKeyDown`).
 *
 * Use when: a hierarchy that can be long (files, search results by file, test suites, problems by file).
 * Don't use when: a short hierarchy (Tree), a flat list (VirtualList), site navigation (NavItem).
 */
export interface VirtualTreeProps<T> {
  /** Names the tree ("Files"). */
  readonly label: CopyText;
  readonly roots: readonly T[];
  readonly getId: (item: T) => string;
  /** Data the typeahead matches the start of (a name). */
  readonly getLabel: (item: T) => string;
  /** A parent's children (empty: none); null: a parent not loaded yet; undefined: a leaf. */
  readonly getChildren: (item: T) => readonly T[] | null | undefined;
  readonly renderItem: (item: T, state: VirtualTreeRowState) => ReactNode;
  readonly isDisabled?: (item: T) => boolean;
  readonly selectedId?: string | null;
  /** Enter, Space or a click on a row (parents too: a click on the chevron only toggles). */
  readonly onSelect?: (item: T) => void;
  /** Controlled expansion; omit to let the tree keep its own (seeded by `defaultExpandedIds`). */
  readonly expandedIds?: readonly string[];
  readonly defaultExpandedIds?: readonly string[];
  readonly onExpandedChange?: (expandedIds: readonly string[]) => void;
  /** Extra keys on the focused row (F2, Delete, the context-menu key); return true when handled. */
  readonly onItemKeyDown?: (item: T, event: KeyboardEvent<HTMLElement>) => boolean;
  /** A right-click or long press on a row (FileTree opens its menu). */
  readonly onItemContextMenu?: (item: T, event: MouseEvent<HTMLElement>) => void;
  /** Rows of one height help the first paint (px estimate, default the control height). */
  readonly estimateItemHeight?: number;
  readonly ref?: Ref<VirtualTreeHandle>;
}

/** One entry of a FileTree: the Code API's `CodeTreeEntry`, with a directory's loaded entries. */
export interface FileTreeEntry {
  readonly name: string;
  /** Root-relative, `/`-separated: the entry's id. */
  readonly path: string;
  readonly kind: CodeEntryKind;
  readonly git?: GitFileState | null;
  /** Symlinks pointing outside the project (listed, never followed). */
  readonly outsideRoot?: boolean;
  /** Directories: their entries once listed; undefined until then (`onLoadChildren` asks). */
  readonly children?: readonly FileTreeEntry[];
}

/**
 * FileTree — a project's files as a VirtualTree: a file-type icon per entry (`fileIconName`, configurable through
 * `iconFor`), git decorations (GitStatusBadge, the name toned), directories that list on first expand, rename in
 * place (F2: a field in the row; Enter saves, Escape cancels), and a context menu per entry (right-click, Shift+F10 or
 * the Menu key) with the caller's items. `creating` puts a name field for a new file or folder in place, at the top of
 * its folder; `onDropFiles` makes the rows drop targets for files dragged in (a folder row takes them, a file row
 * gives them to its folder, the empty space below to the project's root), the target outlined while they are over it.
 *
 * Use when: browsing and opening a project's files (the Code tab's explorer, a file picker for a commit).
 * Don't use when: a cloud drive's folders and files (Files' FileTile grid), a short fixed outline (Tree).
 */
export interface FileTreeProps {
  readonly label: CopyText;
  readonly entries: readonly FileTreeEntry[];
  readonly selectedPath?: string | null;
  /** A file chosen (Enter, Space or a click). Directories toggle instead. */
  readonly onOpen?: (entry: FileTreeEntry) => void;
  readonly expandedPaths?: readonly string[];
  readonly defaultExpandedPaths?: readonly string[];
  readonly onExpandedChange?: (paths: readonly string[]) => void;
  /** A directory was expanded whose `children` are undefined: list it. */
  readonly onLoadChildren?: (entry: FileTreeEntry) => void;
  /** Rename in place (F2, or a menu item calling `startRename`); absent: no renaming. */
  readonly onRename?: (entry: FileTreeEntry, name: string) => void;
  /** Why a new name is refused (empty, a `/`, taken), or null when it is fine. Default: empty or `/` refused. */
  readonly validateName?: (entry: FileTreeEntry, name: string) => CopyText | null;
  /** The context menu's items for an entry; empty or absent: no menu. */
  readonly menuItems?: (entry: FileTreeEntry, actions: FileTreeRowActions) => readonly MenuItemSpec[];
  /** The icon for an entry (default `fileIconName`). */
  readonly iconFor?: (entry: FileTreeEntry) => IconName;
  /** A new file or folder being named in place (null or absent: none). Its folder should be expanded. */
  readonly creating?: FileTreeCreating | null;
  /** The new entry's name was entered (Enter, or the field left with a name): check it, then create it or set an error. */
  readonly onCreateCommit?: (name: string) => void;
  /** Escape, or the field left empty. */
  readonly onCreateCancel?: () => void;
  /**
   * Files were dropped on the tree: `folder` is the root-relative folder they go into (`.` for the root). The
   * DataTransfer is the drop's own (read it before the handler returns: folders through `webkitGetAsEntry`). A
   * pointer shortcut only: offer an Upload button too.
   */
  readonly onDropFiles?: (folder: string, data: DataTransfer) => void;
  readonly ref?: Ref<VirtualTreeHandle>;
}

/** A new entry being named in a FileTree. */
export interface FileTreeCreating {
  /** The folder it goes into, root-relative (`.` for the root). */
  readonly parentPath: string;
  readonly kind: 'file' | 'dir';
  /** Being created: the field is read-only. */
  readonly pending?: boolean;
  /** Why the name was refused (shown under the field, which stays open). */
  readonly error?: CopyText | null;
}

/** What a FileTree's menu items can ask of the row they belong to. */
export interface FileTreeRowActions {
  /** Starts renaming this entry in place. */
  readonly startRename: () => void;
}

/**
 * GitStatusBadge — a file's git state as a letter (M, A, D, R, U, C, !) toned like the change, named in words
 * ("Modified"). `unmodified` and `ignored` draw nothing.
 *
 * Use when: decorating a file name (FileTree, a changes list, an editor tab).
 * Don't use when: a status that is not git's (StatusIndicator, Badge).
 */
export interface GitStatusBadgeProps {
  readonly state: GitFileState;
}

/**
 * FileLabel — a file as the coding workspace names it: its type icon (`fileIconName`), its name, then its folder
 * (muted, the first to truncate), and its GitStatusBadge. One line.
 *
 * Use when: naming a file in a row or a header (SearchResults and ProblemsList group by it; a changes list, a
 * review pane's title).
 * Don't use when: a file in a cloud drive (FileTile), an attachment (AttachmentChip), a path in prose (inline code).
 */
export interface FileLabelProps {
  /** Root-relative, `/`-separated (data). */
  readonly path: string;
  /** Default: `fileIconName(path)`. */
  readonly icon?: IconName;
  /** Show the folder after the name (default true). */
  readonly showDirectory?: boolean;
  readonly git?: GitFileState | null;
}

/**
 * SeverityMark — a diagnostic's severity as an icon and a word ("Error", "Warning", "Info", "Hint"), toned; with
 * `showLabel={false}` the word is for assistive technology only.
 *
 * Use when: a problem's severity in a list, a count or a status bar (ProblemsList, StatusBar).
 * Don't use when: an app message's tone (Callout, Banner), a run's status (StatusIndicator).
 */
export interface SeverityMarkProps {
  readonly severity: CodeDiagnosticSeverity;
  /** Default true. */
  readonly showLabel?: boolean;
}

/**
 * SearchResults — a project search's matches grouped by file (a VirtualTree: each file with its match count, then
 * one row per match with its line number and the line, the match highlighted). Enter or a click opens a match.
 *
 * Use when: the results of a text search across files (the Code tab's search panel).
 * Don't use when: searching one document (the editor's own search panel), or a list of commands (CommandPalette).
 */
export interface SearchResultsProps {
  /** Names the tree ("Search results"). */
  readonly label: CopyText;
  readonly matches: readonly CodeSearchMatch[];
  /** What was searched for, to highlight in each line (as the server matched it). */
  readonly query: string;
  readonly regex?: boolean;
  readonly caseSensitive?: boolean;
  readonly onOpen: (match: CodeSearchMatch) => void;
  /** The server stopped at its limit: a line under the results says so. */
  readonly truncated?: boolean;
}

/**
 * ProblemsList — diagnostics grouped by file (a VirtualTree: each file with its counts, then one row per problem with
 * its SeverityMark, message, source and location), errors first. Enter or a click opens the location.
 *
 * Use when: a project's or a file's diagnostics (the Code tab's Problems panel).
 * Don't use when: one message about the page (Callout), a form's errors (ErrorSummary).
 */
export interface ProblemsListProps {
  readonly label: CopyText;
  readonly diagnostics: readonly CodeDiagnostic[];
  readonly onOpen: (diagnostic: CodeDiagnostic) => void;
}

/** A source location a TestResults row can open (1-based line). */
export interface CodeLocationLink {
  readonly path: string;
  readonly line: number;
  readonly column?: number;
}

/**
 * TestResults — a test run: its summary (TestSummaryLine), then either the suites and their cases as a VirtualTree
 * (`suites`, a CodeTestRun: each case's status as an icon and a word, its duration, failures expanded with their
 * message and location) or just the failures (`failures`, a `test_run` part). A failure's location opens with
 * `onOpenLocation`.
 *
 * Use when: the result of a test run (the Code tab's Tests panel, the agent's test_run card).
 * Don't use when: a background job's progress (RunCard), a plan's steps (StepList).
 */
export interface TestResultsProps {
  readonly label: CopyText;
  readonly status: 'running' | TestRunStatus;
  readonly summary: TestSummary;
  readonly suites?: readonly TestSuite[];
  readonly failures?: readonly TestFailureSummary[];
  readonly onOpenLocation?: (location: CodeLocationLink) => void;
}

/**
 * TestSummaryLine — a test run's counts in one line: its status word, then passed, failed and skipped with their
 * icons, and how long it took ("Failed · 12 passed · 1 failed · 1.2 s").
 *
 * Use when: the summary of a run above its details (TestResults, TestRunCard) or in a status line.
 * Don't use when: a generic fact line (MetaLine).
 */
export interface TestSummaryLineProps {
  readonly status: 'running' | TestRunStatus;
  readonly summary: TestSummary;
}

/** One open file in EditorTabs. */
export interface EditorTab {
  readonly id: string;
  /** The file name (data). */
  readonly title: string;
  /** Where it is (a path): the tooltip, and shown beside the title when two tabs share a name. */
  readonly description?: string;
  readonly icon?: IconName;
  /** Unsaved changes: a dot instead of the close mark, and "unsaved" in its name. */
  readonly dirty?: boolean;
  readonly git?: GitFileState | null;
}

/**
 * EditorTabs — the open files over the editor (APG tabs with manual activation: arrows move, Enter or Space opens,
 * Delete closes; Home/End): each tab's file icon, name and git state, a dot for unsaved changes, a close mark for the
 * pointer, and an "Open editors" menu listing every tab once they overflow. The active document is `children` (the
 * tab panel).
 *
 * Use when: switching between open documents (the Code tab's editor group).
 * Don't use when: switching views of one page (Tabs, SegmentedControl), the bottom panel (PanelTabs).
 */
export interface EditorTabsProps {
  /** Names the tab list ("Open files"). */
  readonly label: CopyText;
  readonly tabs: readonly EditorTab[];
  readonly activeId: string | null;
  readonly onSelect: (id: string) => void;
  /** Close a tab (Delete, a middle click or its close mark); absent: tabs cannot close. */
  readonly onClose?: (id: string) => void;
  /** The active document's view. */
  readonly children: ReactNode;
}

/** One view of PanelTabs. */
export interface PanelTabSpec<V extends string> {
  readonly value: V;
  readonly label: CopyText;
  readonly icon?: IconName;
  /** A count after the label (problems, failures); 0 draws nothing. */
  readonly count?: number;
  /** What the count is ("3 problems"), for assistive technology. */
  readonly countDescription?: CopyText;
  /** What the drop-down menu lists for this tab when `collapsed` (the label with its count in words); default the label. */
  readonly menuLabel?: CopyText;
  readonly panel: ReactNode;
  /**
   * Stays live while hidden (a terminal, whose output keeps arriving into its scrollback). Default: the view mounts
   * when its tab is first shown and, while another tab is, is kept in a hidden React Activity: its state, typed text
   * and scroll position survive, its effects (polling, subscriptions) stop until it is shown again.
   */
  readonly keepMounted?: boolean;
}

/**
 * PanelTabs — the bottom panel of a workspace: compact tabs (Terminal, Problems, Output, Tests) with an icon and a
 * count each, the panel's own actions at the end (maximize, close), and the active view below, filling the panel.
 *
 * Use when: a docked panel holding several tool views (the Code tab's bottom panel).
 * Don't use when: a page's main views (Tabs), open documents (EditorTabs).
 */
export interface PanelTabsProps<V extends string> {
  readonly label: CopyText;
  readonly value: V;
  readonly tabs: readonly PanelTabSpec<V>[];
  readonly onChange: (value: V) => void;
  /** The panel's controls (icon-only ActionSpecs: maximize, close). */
  readonly actions?: readonly ActionSpec[];
  /**
   * `hidden`: tabs that have an icon show it alone and keep their label as their name (a narrow side bar, A2.40).
   * Default `shown`.
   */
  readonly labels?: 'shown' | 'hidden';
  /**
   * Narrow: the tab row becomes one drop-down menu button (named `label`, the active view's name and what waits in the
   * others) listing every tab's `menuLabel`; the views stay mounted exactly as with tabs, each a labelled region.
   */
  readonly collapsed?: { readonly label: CopyText };
}

/** One item of a StatusBar. */
export interface StatusBarItem {
  readonly id: string;
  /** Visible text: catalog copy or data (a branch name). */
  readonly label: CopyText | string;
  readonly icon?: IconName;
  /** The full words when the visible text is terse ("Line 12, column 4" for "Ln 12, Col 4"). */
  readonly description?: CopyText;
  /** Makes the item a button (open the Problems panel, change the language). */
  readonly onSelect?: () => void;
  readonly tone?: Tone;
  /** Default `start`. */
  readonly align?: 'start' | 'end';
}

/**
 * StatusBar — the workspace's status line along its foot: the branch, the problem counts, the cursor position, the
 * language and the permission mode (each from its prop, each optional), plus the caller's own `items`. Items with
 * `onSelect` are buttons; the rest are text.
 *
 * Use when: the facts about the workspace and the active document (the Code tab's foot).
 * Don't use when: a page's status message (Banner, Callout), a single status (StatusLine).
 */
export interface StatusBarProps {
  /** Names the bar ("Workspace status"). */
  readonly label: CopyText;
  /** The current branch (data); null: detached or no repository. */
  readonly branch?: string | null;
  readonly onBranch?: () => void;
  readonly problems?: { readonly errors: number; readonly warnings: number };
  readonly onProblems?: () => void;
  readonly cursor?: CodeCursor | null;
  /** The active document's language name ("TypeScript"). */
  readonly language?: CopyText | string | null;
  readonly onLanguage?: () => void;
  readonly mode?: PermissionMode;
  /** The mode's word when the host names it otherwise (a Claude Code session: Claude Code's own names). */
  readonly modeLabel?: CopyText;
  readonly onMode?: () => void;
  readonly items?: readonly StatusBarItem[];
}

/**
 * StatusBarEntry — one StatusBarItem as StatusBar draws it: a quiet button when it has `onSelect` (named by its
 * visible text, the fuller `description` read after it), else text (the `description` read instead of terse text).
 * `children` replaces the icon and label as the visible content (StatusBar's problem counts, the mode badge).
 *
 * Use when: composing a status line of your own from StatusBar's parts.
 * Don't use when: a whole status bar (StatusBar), a toolbar of commands (Toolbar), a fact line (MetaLine).
 */
export interface StatusBarEntryProps {
  readonly item: StatusBarItem;
  readonly children?: ReactNode;
}

/**
 * PermissionModeBadge — an agent session's permission mode as an icon and a word ("Ask before changes", "Accept
 * edits", "Plan only", "Bypass permissions"), toned by how much it allows (bypass is the danger tone).
 *
 * Use when: showing which mode a coding session runs in (StatusBar, PermissionPrompt, a session header).
 * Don't use when: a tool's own permission (PermissionControl).
 */
export interface PermissionModeBadgeProps {
  readonly mode: PermissionMode;
}

/**
 * PartCard — the frame of an agent part's card in a reply: an icon, what kind of part it is ("Edit", "Command") and
 * its subject (a path, a command line, in the mono face with `mono`), its status in words, a line of facts, the body,
 * and the card's actions. `attention` (waiting for the user: a permission, a pending edit) draws the accent edge.
 *
 * Use when: building a card for a coding agent's part (every card of the registry is one); a new part kind's card.
 * Don't use when: a configured thing in a grid (ResourceCard), a generic tool call (ToolCallCard).
 */
export interface PartCardProps {
  readonly icon: IconName;
  /** The kind of part ("Plan", "Edit", "Command"): catalog copy, read before the subject. */
  readonly kind: CopyText;
  /** The subject (data: a path, a command line). */
  readonly subject?: string;
  readonly mono?: boolean;
  readonly status?: StatusSpec;
  readonly meta?: readonly MetaItem[];
  readonly children?: ReactNode;
  readonly actions?: readonly ActionSpec[];
  /** Names the ActionBar; required with `actions`. */
  readonly actionsLabel?: CopyText;
  /** The actions are full touch targets whatever the pointer (a phone-only view). */
  readonly touchActions?: boolean;
  readonly emphasis?: 'default' | 'attention';
}

/**
 * PartCardHeader — the head row of a PartCard: the part's icon, its kind word, its subject (mono with `mono`) and the
 * status word at the end, wrapping under on a narrow reply. A StatusSpec with `progress` is left to PartCard, which
 * draws it as a StatusLine under the head.
 *
 * Use when: a card for an agent part that cannot use PartCard whole (a collapsible card's trigger row).
 * Don't use when: a card in a grid (ResourceHeader), a page or panel title (ShellHeader, Heading).
 */
export type PartCardHeaderProps = Pick<PartCardProps, 'icon' | 'kind' | 'subject' | 'mono' | 'status'>;

/**
 * TodoList — an agent's to-dos in order, each with its status as an icon and a word (to do, in progress, done; never
 * colour alone), the one in progress marked current. A StepList for `PlanTodo`s.
 *
 * Use when: a coding agent's plan (AgentPlanCard), a checklist the agent works through.
 * Don't use when: a background run's steps (StepList), a user flow (Stepper).
 */
export interface TodoListProps {
  /** Names the list ("Plan"). */
  readonly label: CopyText;
  readonly todos: readonly PlanTodo[];
}

/** What every card of the agent-part registry receives (`P`: its part). */
export interface AgentPartCardProps<P extends AgentPart> {
  readonly part: P;
  /** Sends the card's actions (the glue: `ApiClient.actOnCodePart`). Absent: the card is read-only. */
  readonly onAction?: (action: AgentPartAction) => void;
  /** An action of this card is being sent: its buttons wait. */
  readonly busy?: boolean;
}

/** AgentPlanCard — the agent's plan for the turn: a PartCard with how many to-dos are done and the TodoList. */
export type AgentPlanCardProps = AgentPartCardProps<PlanPart>;

/**
 * FileEditCard — one file the agent changes: the path, what it does (create, modify, delete) and its summary, the
 * DiffStat, the hunks (DiffHunks, with Accept/Reject per hunk while pending), Accept all and Reject all, and "Review"
 * (opens the DiffView: `onOpenDiff`).
 */
export interface FileEditCardProps extends AgentPartCardProps<FileEditPart> {
  readonly onOpenDiff?: () => void;
}

/**
 * CommandCard — a command the agent runs: the command line and where, its status and exit code, how long it took,
 * its output (OutputLog, following while it runs), and Stop while it runs.
 */
export interface CommandCardProps extends AgentPartCardProps<CommandPart> {
  /** The live output so far (the realtime `code.output` of the part's `streamId`); default the part's own tail. */
  readonly output?: string;
}

/**
 * PermissionPrompt — the agent asks before acting: what (edit, run, change the repository), on what (the target and
 * where), and the session's mode; Allow once, Allow for this session (naming the rule) and Deny. Once answered, the
 * answer in words. An `aria-live` region announces a new prompt.
 */
export interface PermissionPromptProps extends AgentPartCardProps<PermissionRequestPart> {
  readonly mode?: PermissionMode;
}

/** TestRunCard — a test run the agent started: TestSummaryLine and the failures with their locations (TestResults). */
export interface TestRunCardProps extends AgentPartCardProps<TestRunPart> {
  readonly onOpenLocation?: (location: CodeLocationLink) => void;
}

/** CheckpointCard — a snapshot taken before changes: its label, the files it holds, when; Restore (confirmed first). */
export type CheckpointCardProps = AgentPartCardProps<CheckpointPart>;

/** QuestionCard — the agent asks the person: the question, its choices and a box for their own words; Send. */
export type QuestionCardProps = AgentPartCardProps<Extract<AgentPart, { readonly type: 'question' }>>;

/**
 * Each part kind's card props: AgentPartCardProps plus what AgentPartView passes that kind from its provider (the
 * FileEditCard's `onOpenDiff`, the CommandCard's live `output`, the PermissionPrompt's `mode`, the TestRunCard's
 * `onOpenLocation`). A team's own card for a kind takes the same props.
 */
export interface AgentPartCardPropsByType {
  readonly plan: AgentPlanCardProps;
  readonly file_edit: FileEditCardProps;
  readonly command: CommandCardProps;
  readonly permission_request: PermissionPromptProps;
  readonly test_run: TestRunCardProps;
  readonly checkpoint: CheckpointCardProps;
  readonly question: QuestionCardProps;
}

/** The part kinds whose card ships in this library (a missing entry for one of these is a compile error). */
export type CardedAgentPartType = keyof AgentPartCardPropsByType;

/**
 * The agent runtime's newer part kinds (W2: subagents, questions, known unknowns, plan steps, review hunks). Their
 * cards arrive with the lanes that emit them; until a kind has a card here or in a provider's `renderers`, AgentPartView
 * draws nothing for it, as for any kind it does not know.
 */
export type UncardedAgentPartType = Exclude<AgentPartType, CardedAgentPartType>;

/** The part-renderer registry: `part.type` → its card (keyed by `AGENT_PART_TYPES`). */
export type AgentPartRenderers = {
  readonly [K in CardedAgentPartType]: ComponentType<AgentPartCardPropsByType[K]>;
} & {
  readonly [K in UncardedAgentPartType]?: ComponentType<AgentPartCardProps<Extract<AgentPart, { readonly type: K }>>>;
};

/**
 * What AgentPartView reads from the nearest AgentPartsProvider: the action sink, the session's mode, live output, and
 * the openers. A chat timeline without a provider shows the cards read-only.
 */
export interface AgentPartsContextValue {
  readonly onAction?: (action: AgentPartAction) => void;
  /** Ids of parts whose action is being sent. */
  readonly busyIds?: ReadonlySet<string>;
  readonly mode?: PermissionMode;
  /** Live output of a command part (by its `streamId`). */
  readonly outputFor?: (streamId: string) => string | undefined;
  readonly onOpenDiff?: (part: FileEditPart) => void;
  readonly onOpenLocation?: (location: CodeLocationLink) => void;
  /** Overrides some cards (a team's own FileEditCard); the rest stay the library's. */
  readonly renderers?: Partial<AgentPartRenderers>;
  /**
   * Busy marks and live output as a store, read per part (`useAgentPartBusy`, `useCommandOutput`): with it the value
   * stays the same while they change, so a busy mark or a line of output re-renders its own card and nothing else.
   * When given it wins over `busyIds` and `outputFor`.
   */
  readonly live?: AgentPartsLive;
}

/** AgentPartsContextValue.live: what changes while a turn runs, read per part through a subscription. */
export interface AgentPartsLive {
  readonly subscribe: (listener: () => void) => () => void;
  readonly isBusy: (partId: string) => boolean;
  readonly output: (streamId: string) => string | undefined;
}

/** AgentPartsProvider — supplies AgentPartView's context to a timeline (the Code tab wraps its chat in one). */
export interface AgentPartsProviderProps {
  readonly value: AgentPartsContextValue;
  readonly children: ReactNode;
}

/**
 * AgentPartView — draws any agent part with its card from the registry (`AGENT_PART_RENDERERS`, overridable per
 * provider): plan → AgentPlanCard, file_edit → FileEditCard, command → CommandCard, permission_request → PermissionPrompt,
 * test_run → TestRunCard, checkpoint → CheckpointCard. Actions, mode and live output come from the nearest
 * AgentPartsProvider.
 *
 * Use when: rendering a message's agent parts (the chat timeline does, for every `AGENT_PART_TYPES` part).
 * Don't use when: you know the kind and have its data at hand (use that card directly).
 */
export interface AgentPartViewProps {
  readonly part: AgentPart;
}

/** The three splits of a WorkspaceLayout, each its first pane's share in percent. */
export interface WorkspaceLayoutSizes {
  /** The side bar's share of the workspace's width. */
  readonly sidebar: number;
  /** The editor column's share of the width beside the side bar (the rest is the assistant's). */
  readonly center: number;
  /** The editor's share of the editor column's height (the rest is the bottom panel's). */
  readonly editor: number;
}

/**
 * WorkspaceLayout — an IDE's frame for medium and expanded layouts: a side bar at the inline start (files, search,
 * changes), the editor over a docked bottom panel in the middle, an assistant column at the inline end, and a status
 * bar along the foot. Each split is a SplitPane (drag it, or arrow keys on its separator; Enter collapses the side
 * bar); the sizes are controlled or seeded by the caller, who persists them. A null slot is closed: no pane, no
 * separator, and the rest keeps its state. It fills its parent's block size (give it a bounded one).
 *
 * Use when: a full workspace around a set of documents (the Code tab on wide screens).
 * Don't use when: compact layouts (compose a review view there: PanelTabs of the few views that fit a phone), two
 * panes side by side (SplitPane), a list page with a sidebar (the shell's own sidebar).
 */
export interface WorkspaceLayoutProps {
  /** Names the workspace region ("Code workspace"). */
  readonly label: CopyText;
  /** The side bar's views (PanelTabs of Files, Search, Changes…); null: closed. */
  readonly sidebar?: ReactNode | null;
  /** The editor group (EditorTabs over a CodeEditor, or an EmptyState). */
  readonly editor: ReactNode;
  /** The bottom panel (PanelTabs of Terminal, Tests, Problems, Output); null: closed. */
  readonly panel?: ReactNode | null;
  /** The assistant column (an agent chat); null: closed. */
  readonly assistant?: ReactNode | null;
  /** Along the foot (a StatusBar). */
  readonly statusBar?: ReactNode;
  /** Controlled sizes (percent); a missing one is the default's. */
  readonly sizes?: Partial<WorkspaceLayoutSizes>;
  /** Starting sizes when uncontrolled (seed them from storage). Default sidebar 26, center 66, editor 64. */
  readonly defaultSizes?: Partial<WorkspaceLayoutSizes>;
  /** All three sizes after any split changed: persist them here. */
  readonly onSizesChange?: (sizes: WorkspaceLayoutSizes) => void;
}

/**
 * AgentComposer — the message box of a coding agent: a ComposerField (Enter sends, Shift+Enter breaks the line), the
 * session's permission mode under it (a PermissionModeSelect, with `onModeChange`), and one send/stop button
 * (ComposerAction: Stop while the agent works, so focus never drops). The caller owns the text.
 *
 * Use when: instructing a coding agent (the Code tab's assistant column).
 * Don't use when: the main chat's composer (attachments, tools, models), a one-line field (TextField).
 */
export interface AgentComposerProps {
  /** Names the field ("Message the agent"). */
  readonly label: CopyText;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Enter or the send button, with text in the field. */
  readonly onSend: () => void;
  readonly onStop: () => void;
  /**
   * A message that names a command offered on the composer (`@cuckcode/ui/commands`, either naming style: `/stop` or
   * `/safeword`) is passed here instead of `onSend`. Return true when it ran: the field clears. False: it is sent as
   * a message. Text: it ran and the field holds that text instead (`/prompt`: a saved prompt). Without it every message
   * is sent.
   */
  readonly onCommand?: (invocation: CommandInvocation) => boolean | string;
  /** The agent is working: the button stops it and Enter waits (unless `steer`). */
  readonly running?: boolean;
  /**
   * While it works, a message can still be sent (steering: the host lands it between the agent's steps): Enter sends
   * it, and a Send button shows beside Stop while there is text. Default false: Enter waits.
   */
  readonly steer?: boolean;
  /**
   * Enter sends (Shift+Enter breaks the line). Default true. False (touch, or Settings › Send on Enter off): Enter is
   * a newline, the field's enterkeyhint says so, and the Send button sends.
   */
  readonly enterSends?: boolean;
  readonly placeholder?: CopyText;
  /** Nothing can be sent (no session yet). */
  readonly disabled?: boolean;
  readonly mode?: PermissionMode;
  /** Shows the mode picker. */
  readonly onModeChange?: (mode: PermissionMode) => void;
  /** The modes offered (default ask, acceptEdits and plan; bypass only where the host allows it). */
  readonly modes?: readonly PermissionMode[];
  /**
   * The composer's options control (A2.40: the chat kit's ComposerMenu with the model, effort and the mode), inside
   * the field before Send. Given, the mode picker under the field is not drawn: the mode is one of its rows. Ctrl/⌘ + .
   * opens it from the field, Ctrl/⌘ + Shift + M on the models: a ComposerMenu follows the composer's control
   * (./Code/AgentComposer/options-control.ts) unless it is given its own `open`.
   */
  readonly options?: ReactNode;
  /** One control before the text (an Add menu). */
  readonly leading?: ReactNode;
  /** A list under what is typed (the "/" menu of commands and saved prompts): its keys go first, its popup is drawn. */
  readonly suggest?: ComposerSuggest;
  /** There is something to send even with no words (files, picked references). Default false. */
  readonly sendable?: boolean;
  /** The send button's name (default "Send message", every chat's; an edit's "Send edited message"). */
  readonly sendLabel?: CopyText;
  /** The stop button's name (default "Stop the reply", every chat's). */
  readonly stopLabel?: CopyText;
  /** A rich editor in place of the plain text (ComposerField `editor`). */
  readonly editor?: ReactNode;
  /** The field's aria-keyshortcuts (the focus-composer shortcut). */
  readonly fieldShortcuts?: string;
  /** Sending is possible now (the chat ready, nothing on its way). Default true; the field stays editable. */
  readonly canSend?: boolean;
  /** The send slot's ComposerAction element (focus return). */
  readonly actionRef?: Ref<HTMLButtonElement>;
  /** The mid-turn Send's name instead of "Send now" (an edit: "Send edited message"). */
  readonly midTurnLabel?: CopyText;
  /** The field's outline colour (ComposerField `accent`): which harness answers the chat. */
  readonly accent?: ComposerAccent;
  readonly ref?: Ref<HTMLTextAreaElement>;
}

/** A suggestion list a composer hosts (AgentComposer `suggest`): what it needs from the field, and its popup. */
export interface ComposerSuggest {
  /** After the text changed (the caret is read from the field). */
  readonly onChange: (value: string) => void;
  /** First in the field's onKeyDown: true when the list took the key. */
  readonly onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  /** On the field while the list is open. */
  readonly fieldProps?:
    | {
        readonly 'aria-controls'?: string;
        readonly 'aria-activedescendant'?: string;
        readonly 'aria-autocomplete'?: 'list';
      }
    | undefined;
  readonly popup: ReactNode;
}

/**
 * PermissionModeSelect — picks an agent session's permission mode, each named in the words PermissionModeBadge uses
 * ("Ask before changes", "Accept edits", "Plan only", "Bypass permissions"). A Select.
 *
 * Use when: changing the mode (the agent's composer, a project's settings).
 * Don't use when: showing the mode (PermissionModeBadge), a tool's own permission (PermissionControl).
 */
export interface PermissionModeSelectProps {
  readonly label: CopyText;
  readonly value: PermissionMode;
  readonly onChange: (mode: PermissionMode) => void;
  /** The modes offered (default ask, acceptEdits and plan). A `value` outside them is offered too. */
  readonly modes?: readonly PermissionMode[];
  readonly hideLabel?: boolean;
  readonly description?: CopyText;
  readonly disabled?: boolean;
  readonly id?: string;
}

/** One changed file of a ChangesList. */
export interface ChangedFile {
  /** Root-relative, `/`-separated (data): the row's id. */
  readonly path: string;
  readonly state: GitFileState;
  /** A rename's old path. */
  readonly oldPath?: string;
  /** Lines added and removed, when known (a DiffStat). */
  readonly added?: number;
  readonly removed?: number;
}

/**
 * ChangesList — the files a change touches (the working tree, an agent's turn): each row a FileLabel with its git
 * state and, when known, its DiffStat; pressing a row opens its diff (`onSelect`), the one on show marked current.
 * A named list; "No changes" when there is none.
 *
 * Use when: a workspace's changes panel, a review list on a phone, the files a commit takes.
 * Don't use when: browsing every file (FileTree), the diff itself (DiffView, DiffHunks).
 */
export interface ChangesListProps {
  /** Names the list ("Changes"). */
  readonly label: CopyText;
  readonly files: readonly ChangedFile[];
  readonly selectedPath?: string | null;
  /** Absent: the rows are text, not buttons. */
  readonly onSelect?: (file: ChangedFile) => void;
  /** Shown when `files` is empty (default "No changes"). */
  readonly empty?: CopyText;
}

/**
 * CommitBox — commits the changes on show: the message (a TextArea; Mod+Enter commits too), how many files go in, a
 * line on the repository's git hooks (skipped unless `runsHooks`: a hook is code from the repository), and Commit
 * (loading while `pending`; it explains itself while there is nothing to commit or no message).
 *
 * Use when: committing from a workspace's changes panel.
 * Don't use when: a general form (Form), a message to a person (ComposerField).
 */
export interface CommitBoxProps {
  /** Names the message field (default "Commit message"). */
  readonly label?: CopyText;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onCommit: () => void;
  /** Files the commit takes (0: nothing to commit). */
  readonly fileCount: number;
  /** The project runs its git hooks on commit (default false: skipped). */
  readonly runsHooks?: boolean;
  readonly pending?: boolean;
  /** Why the last commit failed. */
  readonly error?: CopyText;
  readonly disabled?: boolean;
}

/**
 * BranchSwitcher — the checked-out branch among the others (a Select: picking one switches to it), with New branch
 * beside it (`onCreate`). On a detached HEAD the select says "No branch".
 *
 * Use when: switching and creating branches in a workspace's git panel.
 * Don't use when: the branch as a fact (StatusBar's branch item), a list of commits (a RowList).
 */
export interface BranchSwitcherProps {
  /** Names the select (default "Branch"). */
  readonly label?: CopyText;
  /** Branch names (data). */
  readonly branches: readonly string[];
  /** Null: a detached HEAD, or no repository. */
  readonly current: string | null;
  readonly onSwitch: (name: string) => void;
  /** Shows New branch. */
  readonly onCreate?: () => void;
  /** A switch is running. */
  readonly disabled?: boolean;
}

/** What a SearchQueryBar searches with besides its text. */
export interface CodeSearchOptions {
  readonly caseSensitive: boolean;
  readonly regex: boolean;
  /** A glob of the files to search (`src/**`); empty: every file. */
  readonly include: string;
}

/**
 * SearchQueryBar — a project search's query: the text (Enter searches), Match case and Regular expression, the files
 * to include (a glob), and Search. Controlled; `onSearch` runs it, so typing alone sends nothing.
 *
 * Use when: searching across a project's files, above its SearchResults.
 * Don't use when: filtering a list on the page (TextField `type="search"`), searching one document (the editor's own
 * search panel).
 */
export interface SearchQueryBarProps {
  /** Names the query field (default "Search in files"). */
  readonly label?: CopyText;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly options: CodeSearchOptions;
  readonly onOptionsChange: (options: CodeSearchOptions) => void;
  readonly onSearch: () => void;
  /** A search is running: Search shows it. */
  readonly pending?: boolean;
}

/* ───────────────────────────── spreadsheets ───────────────────────────── */

/** A cell's position, from 0 (row 0 is row 1, column 0 is A). */
export interface SheetCellAddress {
  readonly row: number;
  readonly col: number;
}

/** A block of cells, corners included (`start` is the top-left one). */
export interface SheetCellRange {
  readonly start: SheetCellAddress;
  readonly end: SheetCellAddress;
}

/**
 * What a sheet has selected: the `active` cell (the one the formula bar shows and typing edits) and the range's
 * opposite corner (`extent`, the active cell itself when one cell is selected). Shift-moves change `extent` only.
 */
export interface SheetSelection {
  readonly active: SheetCellAddress;
  readonly extent: SheetCellAddress;
}

/** A palette colour of a cell's fill or text (brand tokens; `SheetPaletteColor` in the contract). */
export type SheetColor = SheetPaletteColor;

/** How one cell is drawn: its text as displayed (data) and its look. */
export interface SheetCellView {
  readonly text: string;
  readonly align: 'start' | 'center' | 'end';
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly wrap?: boolean;
  readonly fill?: SheetColor;
  readonly color?: SheetColor;
  /** The value is an error (#DIV/0!, #REF!…): drawn in the danger tone. */
  readonly error?: boolean;
}

/** Which sides of the selection a cell sits on (the selection's outline is drawn on them). */
export interface SheetCellEdges {
  readonly top: boolean;
  readonly end: boolean;
  readonly bottom: boolean;
  readonly start: boolean;
}

/** What a SheetGrid asks its owner to do from the keyboard. */
export type SheetGridCommand = 'clear' | 'undo' | 'redo' | 'bold' | 'italic' | 'fillDown' | 'fillRight';

/** Imperative handle of a SheetGrid. */
export interface SheetGridHandle {
  /** Focuses the grid (the active cell is announced). */
  readonly focus: () => void;
  /** Scrolls a cell into view (under the frozen rows and columns). */
  readonly scrollToCell: (address: SheetCellAddress) => void;
}

/** How a cell editor's commit moves the selection: Enter down, Shift+Enter up, Tab across, or not at all. */
export type SheetCommitMove = 'down' | 'up' | 'right' | 'left' | 'none';

/** One sheet of a workbook, as its tab shows it (the name is data). */
export interface SheetTabItem {
  readonly id: string;
  readonly name: string;
}

/** The format toolbar's buttons. */
export type SheetToolbarAction =
  | 'undo'
  | 'redo'
  | 'bold'
  | 'italic'
  | 'alignStart'
  | 'alignCenter'
  | 'alignEnd'
  | 'wrap'
  | 'formatNumber'
  | 'formatCurrency'
  | 'formatPercent'
  | 'formatDate'
  | 'fill'
  | 'color'
  | 'clearFormat'
  | 'sortAscending'
  | 'sortDescending'
  | 'filter'
  | 'chart';

/** The toolbar's groups, in order (`hidden` leaves some out). */
export type SheetToolbarGroup = 'history' | 'text' | 'align' | 'number' | 'color' | 'data';

/** What the selection's active cell has (the toolbar's pressed states). */
export interface SheetFormatState {
  readonly bold: boolean;
  readonly italic: boolean;
  readonly align: 'start' | 'center' | 'end' | null;
  readonly wrap: boolean;
  readonly format: 'number' | 'currency' | 'percent' | 'date' | null;
  /** The Fill or Text colour palette is open. */
  readonly palette: 'fill' | 'color' | null;
  /** The sheet has a header-row filter. */
  readonly filter: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

/** One value a filter lists (data), with how many rows hold it. */
export interface SheetFilterValue {
  readonly value: string;
  readonly count: number;
}

/** Imperative handle of a Spreadsheet: what the feature's own actions (an assistant, an import) need. */
export interface SpreadsheetHandle {
  /** The sheet in view and its selected range. */
  readonly selection: () => { readonly sheetId: string; readonly range: SheetCellRange };
  readonly focus: () => void;
}

/* ── finance kit (packages/ui/src/Finance): money, categories, budgets, accounts, goals, transactions ── */

/**
 * A spending category as the finance parts draw it. Name is data (the user's or the server's); `icon` is a key of
 * `CATEGORY_ICONS` (`groceries`, `dining`…), and an unknown key draws the `other` icon.
 */
export interface CategoryData {
  readonly id: string;
  readonly name: string;
  readonly icon: string;
}

/**
 * MoneyText — an amount of money as text: Intl currency in the catalog's locale with every minor digit ("$1,204.50"),
 * tabular figures so columns line up. `signed` writes the sign out ("+$12.00", "−$40.00") and gives money in the
 * success ink: the sign carries it, the colour only echoes it. `converted` adds what it is worth in another currency
 * ("≈ €43.10"), display-only.
 *
 * Use when: an amount in a row, a cell, a card or a headline: a transaction, a balance, a limit.
 * Don't use when: a plan's price (PriceTag), a dashboard figure with its change (Stat), an axis or a sentence
 * (`formatAmount()` gives the string).
 */
export interface MoneyTextProps {
  readonly value: MoneyValue;
  /** `signed`: money in and out (a transaction). `plain` (default): an amount with no direction (a balance, a limit). */
  readonly variant?: 'plain' | 'signed';
  /** The same amount in another currency, from the server's rates (shown after it, quieter). */
  readonly converted?: MoneyValue;
  /** Default `md` (inherits nothing: amounts keep their size in any context). */
  readonly size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Default `medium`. */
  readonly weight?: 'regular' | 'medium' | 'semibold';
}

/**
 * CategoryIcon — a category's icon on an IconTile (`CATEGORY_ICONS` maps its key to an icon name). Decorative: the
 * category's name sits beside it.
 *
 * Use when: the leading mark of a transaction, a budget or a recurring payment.
 * Don't use when: the category's name should show too (CategoryBadge), or any other thing's mark (IconTile).
 */
export interface CategoryIconProps {
  /** A `CATEGORY_ICONS` key; `null`: not categorised (a neutral mark). */
  readonly icon: string | null;
  /** Default `sm`. */
  readonly size?: 'sm' | 'md';
}

/**
 * CategoryBadge — a category as a small pill: its icon and name; with no category, "Uncategorised" in a dashed,
 * quieter pill (the word says it, the style echoes it).
 *
 * Use when: the category of a transaction in a table or a sheet, a rule's target.
 * Don't use when: a status (Badge, StatusIndicator), a removable filter (Chip).
 */
export interface CategoryBadgeProps {
  /** `null`: not categorised. */
  readonly category: CategoryData | null;
}

/** Where a budget stands: under, close to its limit, or over it. */
export type BudgetLevel = 'ok' | 'warning' | 'over';

/**
 * BudgetMeter — one category's monthly budget: its icon and name, "$180.00 of $250.00", the bar (UsageBar) in the
 * level's colour, and the level in words: "$70.00 left", "Nearly spent" or "$30.00 over".
 *
 * Use when: a budget's progress in a list or an overview tile.
 * Don't use when: a plan's allowance (UsageMeter), a savings target (GoalCard, Meter), a task (ProgressBar).
 */
export interface BudgetMeterProps {
  readonly category: CategoryData;
  readonly spent: MoneyValue;
  readonly limit: MoneyValue;
  /** The share of the limit that warns (default 0.85). */
  readonly warnAt?: number;
  /** Actions at the row's end (Edit, Remove). */
  readonly actions?: ReactNode;
  /** `li` inside a list. Default `div`. */
  readonly as?: 'div' | 'li';
}

/**
 * AccountCard — one money account as an ItemCard: its kind as the eyebrow, its name, where its transactions come from
 * (badges), the bank link's status, the balance large (MoneyText) with the base-currency value under it, facts
 * (institution, the card's last digits, last sync) and actions.
 *
 * Use when: an account in the accounts grid.
 * Don't use when: a figure on a dashboard (Tile with Stat), a payment card on file for billing (PaymentMethodCard).
 */
export interface AccountCardProps {
  /** Data. */
  readonly name: string;
  /** The kind in words ("Checking"). */
  readonly kindLabel: CopyText;
  /** Default `account`. */
  readonly icon?: IconName;
  readonly balance: MoneyValue;
  /** The balance in the base currency (multi-currency, display-only). */
  readonly converted?: MoneyValue;
  /** Worded badges ("Linked", "Imported"). */
  readonly badges?: readonly BadgeSpec[];
  /** The bank link's state ("Synced", "Reconnect needed"). */
  readonly status?: StatusSpec;
  readonly meta?: readonly MetaItem[];
  readonly actions?: readonly ActionSpec[];
  readonly overflow?: readonly MenuItemSpec[];
  /** Names the action bar ("Actions for Everyday checking"). */
  readonly actionsLabel?: CopyText;
  readonly headingLevel?: 2 | 3 | 4;
  readonly as?: 'div' | 'li';
}

/**
 * GoalCard — a savings goal as an ItemCard: its name, a Meter of saved against the target ("$6,400 of $10,000"),
 * the target date and, once reached, a "Reached" status in words.
 *
 * Use when: a goal in the goals grid.
 * Don't use when: a spending limit (BudgetMeter), a plan's allowance (UsageMeter).
 */
export interface GoalCardProps {
  /** Data. */
  readonly name: string;
  readonly saved: MoneyValue;
  readonly target: MoneyValue;
  /** `YYYY-MM-DD`, when the user wants to get there. */
  readonly targetDate?: string | null;
  readonly actions?: readonly ActionSpec[];
  readonly overflow?: readonly MenuItemSpec[];
  readonly actionsLabel?: CopyText;
  readonly headingLevel?: 2 | 3 | 4;
  readonly as?: 'div' | 'li';
}

/**
 * RecurringRow — a repeating payment as a ListRow: the category's icon, the payee, its kind as a badge, how often and
 * when it is next due ("Monthly · Due Oct 30"), and the amount (MoneyText, signed) at the end.
 *
 * Use when: detected bills and subscriptions, upcoming bills on an overview. Inside a RowList.
 * Don't use when: a past transaction (TransactionTable), a calendar event (AgendaList).
 */
export interface RecurringRowProps {
  /** Data. */
  readonly payee: string;
  readonly category: CategoryData | null;
  readonly amount: MoneyValue;
  /** How often, in words ("Monthly"). */
  readonly cadenceLabel?: CopyText;
  /** `YYYY-MM-DD`: the next due day. */
  readonly dueDate: string;
  readonly badge?: BadgeSpec;
  /** Default `li`. */
  readonly as?: 'li' | 'div';
}

/** A transaction as the finance table shows it (the page maps its contract type to this). */
export interface TransactionRowData {
  readonly id: string;
  /** `YYYY-MM-DD`. */
  readonly date: string;
  /** Data. */
  readonly payee: string;
  readonly amount: MoneyValue;
  /** `null`: not categorised (or split: see `splits`). */
  readonly category: CategoryData | null;
  /** The categories of a split transaction's parts. */
  readonly splits?: readonly CategoryData[];
  /** Data: the account's name. */
  readonly accountName?: string;
  readonly pending?: boolean;
  readonly hasNotes?: boolean;
  readonly receiptCount?: number;
}

/**
 * TransactionPayee — a transaction's head cell: the category's icon, the payee (a button that opens the transaction
 * when `onOpen` is set) and icon-led facts in words for assistive technology: pending, split, notes, receipts.
 *
 * Use when: the first cell of a transaction row (TransactionTable uses it).
 * Don't use when: a whole list row (RecurringRow, ListRow).
 */
export interface TransactionPayeeProps {
  readonly transaction: TransactionRowData;
  readonly onOpen?: () => void;
  /** Its day as the first fact (when no date column shows it: a phone's narrow table). */
  readonly withDate?: boolean;
}

/** The columns TransactionTable can show. */
export type TransactionColumn = 'date' | 'payee' | 'category' | 'account' | 'amount';

/**
 * TransactionTable — transactions in a DataTable: date (sortable), payee (TransactionPayee, the row header), category
 * (CategoryBadge, or the parts of a split), account and amount (MoneyText, signed, sortable). With `selection`, a
 * checkbox per row and select-all for bulk actions. Its columns are `transactionColumns()`: a page that needs
 * another composes DataTable with them.
 *
 * Use when: a list of transactions to search, sort, pick several of and open.
 * Don't use when: a few upcoming payments (RecurringRow in a RowList), invoices (InvoiceList).
 */
export interface TransactionTableProps {
  readonly label: CopyText;
  readonly rows: readonly TransactionRowData[];
  /** Default every column, in order. */
  readonly columns?: readonly TransactionColumn[];
  readonly selection?: DataTableSelection<TransactionRowData>;
  /** Opens a transaction (its payee becomes a button). */
  readonly onOpen?: (row: TransactionRowData) => void;
  readonly loading?: boolean;
  readonly empty?: EmptyStateProps;
  readonly maxHeight?: 'sm' | 'md' | 'lg';
}

/* ── 3D views (packages/ui/src/ThreeD) ── */

/** A point in scene units, `[x, y, z]` (y is up). */
export type Vec3 = readonly [number, number, number];

/** Where the camera starts and what it looks at: a Scene3D's home view (Reset view returns to it). */
export interface Scene3DView {
  readonly position: Vec3;
  readonly target: Vec3;
  /** How close and how far the camera may get to `target` (zoom limits). Default 0.25× and 6× the start distance. */
  readonly minDistance?: number;
  readonly maxDistance?: number;
}

/** Moves a Scene3D's camera from code (its keys and toolbar call the same). */
export interface Scene3DHandle {
  /** Back to the home view (a short glide; a jump under reduced motion). */
  readonly resetView: () => void;
  /** Zooms by a factor (above 1 closer, below 1 farther), within the view's limits. */
  readonly zoom: (factor: number) => void;
  /** Turns around the target: `azimuth` (around) and `polar` (over), in radians. */
  readonly orbit: (azimuth: number, polar: number) => void;
  /** Moves the target sideways and up or down, as a share of the camera's distance. */
  readonly pan: (x: number, y: number) => void;
}

/**
 * Scene3D — a 3D view: a WebGL canvas (three.js through @react-three/fiber, its own lazy chunk) with a camera the
 * person turns, zooms and moves (drag, wheel or pinch; the arrow keys, Shift+arrows, + and −, Home), Reset view
 * and zoom buttons, lights and background from the brand's tokens (they follow the theme), and the rendering rules:
 * frames are drawn on demand (every frame only while `animating` or `autoRotate`), nothing is drawn while it is off
 * screen or the page is hidden, and under reduced motion it never turns on its own and the camera jumps. Without
 * WebGL it shows Scene3DFallback; when the GPU drops its context it pauses under Scene3DFallback `lost` (with Reload
 * view) and draws again on its own once the browser restores the context. Its content is
 * @react-three/fiber elements: a library part (ModelViewer's model), coloured from `useScene3DPalette()`.
 *
 * Use when: something genuinely three-dimensional must be looked at from several sides (a model, a part, a space).
 * Don't use when: decoration, a chart (the chart kit is 2D on purpose), or a picture (Figure, Lightbox); a glTF
 * file (ModelViewer, built on it).
 */
export interface Scene3DProps {
  /** Names the view ("Desk lamp, 3D model"). */
  readonly label: CopyText;
  /** What it shows, read after the name; the keys are added to it. */
  readonly description?: CopyText;
  /** The scene: @react-three/fiber elements from a library part. */
  readonly children?: ReactNode;
  /** The home view (default: looking at the origin from the front, above and to the side). */
  readonly view?: Scene3DView;
  /** Vertical field of view in degrees (default 45). */
  readonly fov?: number;
  /** The person may move the target (Shift or right drag, two fingers, Shift+arrows). Default true. */
  readonly pan?: boolean;
  /** Turns slowly on its own until the person moves it. Never under reduced motion. */
  readonly autoRotate?: boolean;
  /** Draws every frame while true (an animation runs); otherwise only when something changed. */
  readonly animating?: boolean;
  /** More toolbar groups after the View group (Reset view, Zoom in, Zoom out). */
  readonly toolbar?: readonly ToolbarGroupSpec[];
  /** Laid over the canvas (a progress line or a notice). */
  readonly overlay?: ReactNode;
  /** The stage's shape: `md` 4:3 (default), `sm` 16:9, `lg` square, `fill` the parent's block size. */
  readonly size?: 'sm' | 'md' | 'lg' | 'fill';
  readonly ref?: Ref<Scene3DHandle>;
}

/** Why a 3D view cannot draw: no WebGL here, a GPU reset (paused until the context is back), a failed start. */
export type Scene3DFallbackReason = 'unavailable' | 'lost' | 'failed';

/**
 * Scene3DFallback — what a 3D view shows instead of its canvas: an EmptyState saying why (this device cannot show
 * 3D; the view is paused until the graphics card is back; it could not start) and, for the last two, Reload view.
 *
 * Use when: a 3D view of your own cannot draw (Scene3D and ModelViewer show it themselves).
 * Don't use when: the model itself is the problem (ModelNotice).
 */
export interface Scene3DFallbackProps {
  readonly reason: Scene3DFallbackReason;
  /** Shows Reload view (`lost`, `failed`). */
  readonly onRetry?: () => void;
}

/** The figures a model draws with (ModelStats). */
export interface ModelStatsData {
  readonly triangles: number;
  readonly vertices: number;
  /** Mesh parts drawn one by one (each instance counts). */
  readonly drawCalls: number;
  readonly materials: number;
  readonly textures: number;
  /** The file's size in bytes. */
  readonly bytes: number;
}

/**
 * ModelStats — a model's figures in a DescriptionList: triangles, vertices, draw calls, materials, textures and the
 * file's size, written in the catalog's locale.
 *
 * Use when: the details under a 3D model (ModelViewer shows it unless `showStats` is false).
 * Don't use when: a file's own details (DescriptionList with the file's facts).
 */
export interface ModelStatsProps {
  readonly stats: ModelStatsData;
  /** Names the list (default "Model details"). */
  readonly label?: CopyText;
}

/**
 * ModelLoadProgress — a 3D model on its way: a ProgressBar named by the stage ("Downloading model…" with the bytes
 * when they are known, else indeterminate; "Preparing model…" while it is read and set up).
 *
 * Use when: a model loads into a 3D view (ModelViewer lays it over the stage).
 * Don't use when: a file uploads (FileStatusList) or a page loads (StateView).
 */
export interface ModelLoadProgressProps {
  readonly stage: 'download' | 'prepare';
  /** Bytes so far and in all, while downloading. */
  readonly loaded?: number;
  readonly total?: number;
}

/** Why a model is not shown (ModelNotice): a refusal (src/lib/gltf/prepare.ts) or a failed download. */
export type ModelNoticeKind = ModelRefusal | 'failed';

/**
 * ModelNotice — why a 3D model is not on screen, in words: too large, too complex, its pictures too large, parts in
 * other files, compression this view cannot read, not a glTF 2.0 model, nothing in it, or it did not download (with
 * Try again). A compact EmptyState; the limits it names come from `limits`.
 *
 * Use when: a model is refused or fails (ModelViewer shows it).
 * Don't use when: the device cannot draw 3D at all (Scene3DFallback).
 */
export interface ModelNoticeProps {
  readonly kind: ModelNoticeKind;
  /** The limits the model went over (default MODEL_LIMITS), for the numbers in the message. */
  readonly limits?: ModelLimits;
  /** Shows Try again (`failed`). */
  readonly onRetry?: () => void;
}

/** The model formats a ModelViewer reads: glTF 2.0 (binary or JSON) and the common mesh formats. */
export type ModelFormat = 'glb' | 'gltf' | 'obj' | 'stl' | 'ply';

/** Where a ModelViewer gets its file: the glue's loader over the media proxy (`ApiClient.fetchModel`). */
export interface ModelSource {
  /** Identifies the file: a new key loads again. */
  readonly key: string;
  /** Fetches the bytes (a .glb, a .gltf, or an .obj, .stl or .ply file); stops on `signal`. */
  readonly load: (signal: AbortSignal) => Promise<Blob>;
  /** What the bytes are (default `glb`; a `gltf` is told apart by its content, so `glb` reads both). */
  readonly format?: ModelFormat;
  /**
   * Another file a .gltf names (its `.bin` and pictures), by the path the .gltf gives, answering null when there is
   * none. Absent: a .gltf that names other files is refused ("needs other files").
   */
  readonly loadRelated?: (path: string, signal: AbortSignal) => Promise<Blob | null>;
}

/** The game-texture formats a TextureViewer reads. */
export type TextureFormat = 'dds' | 'tga' | 'hdr' | 'exr';

/**
 * TextureViewer — a game texture (DDS, TGA, Radiance HDR, OpenEXR) drawn on a plane in a Scene3D, with its size and
 * format under it: it downloads through `source`, decodes in the 3D chunk and releases the texture when it unmounts or
 * the file changes. A file that cannot be decoded or drawn says so in words.
 *
 * Use when: someone opens a texture file a picture element cannot show.
 * Don't use when: a PNG, JPEG or WebP picture (Figure, FileViewer); a model (ModelViewer).
 */
export interface TextureViewerProps {
  /** Names the view ("grass.dds, texture"). */
  readonly label: CopyText;
  readonly source: Pick<ModelSource, 'key' | 'load'>;
  readonly format: TextureFormat;
  readonly size?: Scene3DProps['size'];
}

/**
 * FileViewer — what a file looks like when it is not text: a picture (fit or actual size, over a checkerboard, with
 * its size), a video or an audio file (the browser's own player; a codec this device cannot play is said in words),
 * a 3D model (glTF, GLB, OBJ, STL, PLY: orbit, wireframe, figures), a game texture (DDS, TGA, HDR, EXR) on a plane,
 * or, for a PDF and anything it has no viewer for, a message with Download and "Open as text anyway". The bytes come
 * from `load`; nothing is fetched by URL.
 *
 * Use when: a file's bytes are not text (the Code tab's editor opens such a file).
 * Don't use when: a picture inside a message (Figure, Lightbox), a model on its own (ModelViewer).
 */
export interface FileViewerProps {
  /** The file's name or path (data): its extension picks the viewer. */
  readonly name: string;
  /** The file's size in bytes. */
  readonly size: number;
  /** Fetches the file's bytes; stops on `signal`. */
  readonly load: (signal: AbortSignal) => Promise<Blob>;
  /** Another file this one names (a .gltf's buffers and pictures), by the path it gives; null when there is none. */
  readonly loadRelated?: (path: string, signal: AbortSignal) => Promise<Blob | null>;
  /** The largest file to load, in bytes (default 256 MB; models and textures are held to 100 MB at most). */
  readonly maxBytes?: number;
  /** Shows Download (the file's bytes are handed over). */
  readonly onDownload?: (blob: Blob) => void;
  /** Shows "Open as text anyway". */
  readonly onOpenAsText?: () => void;
}

/** How a model is drawn: the Display toggles. */
export interface ModelDisplay {
  readonly wireframe: boolean;
  /** Image-based light from a neutral room (reflections on metal and gloss); off: the brand lights alone. */
  readonly environment: boolean;
  /** A floor grid under the model, for scale and orientation. */
  readonly grid: boolean;
}

/**
 * ModelViewer — a glTF 2.0 model (.glb or a self-contained .gltf) in a Scene3D: it downloads through `source` with
 * progress, is checked against `limits` (refused in words, ModelNotice, never half-drawn), framed so the whole model
 * fits, and can be turned, zoomed and reset; Display toggles for wireframe, environment light and a floor grid; and
 * its figures below (ModelStats). Everything it creates on the GPU is released when it unmounts or the file changes.
 *
 * Use when: someone opens a 3D model (a file's preview, an app's model block).
 * Don't use when: a picture (Lightbox, Figure); a scene of your own (Scene3D).
 */
export interface ModelViewerProps {
  /** Names the view ("Desk lamp.glb, 3D model"). */
  readonly label: CopyText;
  readonly description?: CopyText;
  readonly source: ModelSource;
  /** What it accepts (default MODEL_LIMITS: 25 MB, a million triangles, 512 draw calls, 4096 px textures). */
  readonly limits?: Partial<ModelLimits>;
  /** The Display toggles' starting state (default: environment light and grid on, wireframe off). */
  readonly defaultDisplay?: Partial<ModelDisplay>;
  /** The figures under the view (default true). */
  readonly showStats?: boolean;
  readonly size?: Scene3DProps['size'];
}

/**
 * ApprovalQueueRow — one approval request in a queue: a selection box, the title, who asks with which tool and how
 * long ago, the risk and the countdown, and its status once decided. The row opens the request; the active row (the
 * keyboard's cursor: j/k) is marked.
 *
 * Use when: a list of approval requests (the approvals center, an inbox sheet).
 * Don't use when: the request itself (ActionApprovalCard), a notification (NotificationList).
 */
export interface ApprovalQueueRowProps {
  readonly request: ApprovalRequest;
  readonly selected?: boolean;
  /** Absent: no selection box. */
  readonly onSelectedChange?: (selected: boolean) => void;
  /** The keyboard cursor is on this row (it scrolls into view). */
  readonly active?: boolean;
  readonly onOpen: () => void;
  /** A clock (ms) for the age and countdown; default `Date.now`. */
  readonly now?: () => number;
}

/** One chat of a ChatStrip. */
export interface ChatStripItem {
  readonly id: string;
  /** The chat's name (the person's own text, as CopyText, or the catalog's word for an untitled one). */
  readonly label: CopyText;
  /** In-app path (with its search) the chat opens at. */
  readonly to: string;
  /** Where it lives (its project's name, or "Chat"): a small muted word after the name. */
  readonly context?: CopyText;
  /** `running`: a breathing dot before the name; `waiting` (it needs the person): the warning glyph; absent: none. */
  readonly state?: 'running' | 'waiting';
  /** Something new the person has not seen: a blue dot after the name. */
  readonly unseen?: boolean;
  /** Read after the name by assistive technology: its place, its state and whether it is new ("Alpha, running, new"). */
  readonly description?: CopyText;
}

/**
 * ChatStrip — a thin row of chats to switch between, like a tab bar: each a link with its name, where it lives, a mark
 * while it runs or waits on the person, and a blue dot while it holds something new. One line that scrolls sideways
 * when the chats do not fit (a phone, 200% text); the current chat is `aria-current="page"`, underlined, and scrolled
 * into view. An optional last control (`more`) reaches the chats past the row. A navigation landmark named `label`.
 *
 * Use when: many conversations run at once and the person hops between them from anywhere in a workspace (the Code
 * tab's chat strip).
 * Don't use when: a page's own views (Tabs), open documents (EditorTabs), the app's destinations (NavItem), a list of
 * records to read (RowList).
 */
export interface ChatStripProps {
  /** Names the navigation landmark ("Your chats"). */
  readonly label: CopyText;
  readonly items: readonly ChatStripItem[];
  /** The chat open now; null or absent: none. */
  readonly currentId?: string | null;
  /** A chat was pressed (it then navigates): clear its dot. */
  readonly onOpen?: (id: string) => void;
  /** A last control after the chats: what it reaches ("All chats (240)") and what it does. */
  readonly more?: { readonly label: CopyText; readonly onPress: () => void };
}

/** One card of a FolderGrid: what a pointer drags. */
export interface FolderGridItem {
  readonly id: string;
  /** Its name, shown in the chip that follows the pointer while it is dragged. */
  readonly label: CopyText;
}

/** A place a FolderGrid card can be dropped: a folder, or (inside one) the way back out. */
export interface FolderGridTarget {
  readonly id: string;
  readonly label: CopyText;
}

/** A card dropped on a target. */
export interface FolderGridMove {
  readonly itemId: string;
  readonly targetId: string;
}

/**
 * FolderGrid — cards in a responsive grid, with folders (or any drop targets) drawn first among them: a mouse or pen
 * press that travels a few pixels picks a card up, a chip with its name follows the pointer, the target under it lights
 * up, and releasing over one moves the card there (`onMove`); Escape, or releasing anywhere else, puts it back. Near
 * the top or bottom of the scrolling area the page scrolls along. The click that ends a drag does not open the card.
 * Touch scrolls as usual and a press on a menu button never drags, so the caller gives every card a "Move to…" menu
 * item: the keyboard, touch and single-pointer way (WCAG 2.5.7). Plain pointer events only (no HTML drag and drop),
 * so it works the same inside an iframe.
 *
 * Use when: people organise cards into folders by dragging (the Code tab's projects).
 * Don't use when: items in ordered stages (KanbanBoard), rows of records (RowList, DataTable), or cards that never
 * move (Grid of ItemCards).
 */
export interface FolderGridProps<T extends FolderGridItem, F extends FolderGridTarget> {
  /** Names the grid ("Projects"). */
  readonly label: CopyText;
  /** The drop targets, first in the grid (each drawn by `renderTarget`). */
  readonly targets: readonly F[];
  readonly items: readonly T[];
  /** A target's content (an ItemCard of the folder: its own buttons and menu work as usual). */
  readonly renderTarget: (target: F) => ReactNode;
  /** A card's content (an ItemCard: its own buttons and menu work as usual). */
  readonly renderItem: (item: T) => ReactNode;
  /** A card dropped on a target. Absent: nothing drags. */
  readonly onMove?: (move: FolderGridMove) => void;
}

// @gen:props:data

/* ───────────────────────────── layout ───────────────────────────── */

type LayoutElement =
  'div' | 'section' | 'header' | 'footer' | 'main' | 'aside' | 'nav' | 'article' | 'ul' | 'ol' | 'li';

interface LayoutBase {
  readonly children?: ReactNode;
  readonly as?: LayoutElement;
  readonly gap?: SpaceStep;
  readonly padding?: SpaceStep;
  readonly paddingBlock?: SpaceStep;
  readonly paddingInline?: SpaceStep;
  readonly align?: Align;
  readonly justify?: Justify;
  readonly grow?: boolean;
  readonly id?: string;
  readonly 'aria-label'?: CopyText;
  readonly 'aria-labelledby'?: string;
  readonly 'aria-busy'?: boolean;
  readonly role?: 'region' | 'group' | 'list' | 'listitem' | 'status' | 'presentation';
  readonly ref?: Ref<HTMLElement>;
}

export type StackProps = LayoutBase;
export interface InlineProps extends LayoutBase {
  readonly wrap?: boolean;
}
export interface GridProps extends LayoutBase {
  /** Minimum column width token; columns auto-fill. */
  readonly minColumn?: 'sm' | 'md' | 'lg';
}
export interface BoxProps extends LayoutBase {
  readonly surface?: 'bg' | 'surface' | 'raised' | 'sunken';
  /**
   * A corner ROLE from the brand's radiusRoles (`--radius-<role>`), so a retune of that role in the brand file
   * reaches every box playing it: `panel` for floating panels, `container` for cards and blocks, `pill` for
   * fully rounded ends.
   */
  readonly radius?: 'none' | 'inline' | 'control' | 'container' | 'overlay' | 'panel' | 'pill';
  /** Soft elevation (the brand's shadow scale) instead of an edge: `md` is the floating-panel cloud. */
  readonly elevation?: 'sm' | 'md' | 'lg';
  readonly border?: boolean;
}

/**
 * Card — the frame every card is drawn in: `raised` (a soft cloud: articles, panels, plans) or `outline` (a quiet
 * bordered record on its ground: an item in a list, a result in a reply), with token padding. `accent` draws the edge
 * in the accent (one accent moment per view: the recommended plan).
 *
 * Use when: framing a card's parts (CardHeader, MetaLine, ActionBar…) yourself; ItemCard is that composition done.
 * Don't use when: a dashboard panel (Tile), a page section (SettingsSection, a Stack with a heading).
 */
export interface CardProps {
  readonly children: ReactNode;
  readonly as?: 'div' | 'article' | 'li' | 'section';
  readonly padding?: SpaceStep;
  /** Default `raised`. */
  readonly variant?: 'raised' | 'outline';
  readonly accent?: boolean;
  /** Names the card as a group ("Created app Habit tracker"); or point at its heading with `aria-labelledby`. */
  readonly label?: CopyText;
  /** Its content is on its way (`aria-busy`). */
  readonly busy?: boolean;
  readonly 'aria-labelledby'?: string;
}

export interface StepSpec {
  readonly id: string;
  readonly label: CopyText;
  readonly description?: CopyText;
}

/**
 * Stepper — progress through a fixed sequence of steps: an ordered list where steps before `current` are
 * completed (a tick), `current` is marked `aria-current="step"`, and the rest are upcoming. Each step's state is
 * also in words for screen readers. Display only: the flow's own buttons move between steps.
 *
 * Use when: a task has a known, short sequence of steps (onboarding, a multi-page form, setup).
 * Don't use when: the progress is a measure (Meter), the steps are pages of a collection (Pagination), or the
 * user may visit the parts in any order (Tabs).
 */
export interface StepperProps {
  /** Names the list ("Setup progress"). */
  readonly label: CopyText;
  readonly steps: readonly StepSpec[];
  /** Index of the current step (0-based); `steps.length` means every step is complete. */
  readonly current: number;
  /** `horizontal` (default): the steps in a row, labels only. `vertical`: stacked, with their descriptions. */
  readonly orientation?: 'horizontal' | 'vertical';
}

/**
 * A SplitPane size limit: a share of the container (`'25%'`), the width of a layout token (`rail`,
 * `sidebar`, `touch-target`, `content`: `--cc-layout-nav-rail-width`, `--cc-layout-sidebar-width`,
 * `--cc-layout-touch-target`, `--cc-layout-content-max-width`), or a custom property holding a length that the
 * split's own CSS (or an ancestor's) sets (`'--_sidebar-min'` for `--_sidebar-min: 8rem`): a rem length grows with
 * the text size, so 200% text doubles it.
 */
export type SplitPaneLimit = `${number}%` | 'rail' | 'sidebar' | 'touch-target' | 'content' | `--${string}`;

/**
 * SplitPane — two panes and a resizable separator between them (APG window splitter): the separator is a
 * focusable `separator` whose value is the primary pane's share; arrows resize, Home/End go to the limits,
 * Enter collapses the primary pane and restores it; a pointer drags it. On compact layouts the panes stack (or
 * only one shows) and the separator goes away.
 *
 * Use when: two related views share the width and the user benefits from choosing the balance (a list beside
 * its detail, a thread beside the conversation, an editor beside its preview).
 * Don't use when: the layout is fixed (Stack, Inline, Grid), or the second pane is a temporary task (Sheet).
 */
export interface SplitPaneProps {
  /** Names the separator ("Resize the conversation list"). */
  readonly label: CopyText;
  /** The pane the separator sizes (inline-start or top). */
  readonly primary: ReactNode;
  /**
   * The other pane. Null: the primary pane alone, at full size, without a separator (a side panel that is closed);
   * the primary pane keeps its state as the secondary one comes and goes.
   */
  readonly secondary: ReactNode | null;
  /** `horizontal` (default): side by side. `vertical`: one above the other. */
  readonly orientation?: 'horizontal' | 'vertical';
  /** Controlled size of the primary pane, in percent of the container. */
  readonly size?: number;
  /** Starting size when uncontrolled (percent, default 50). Seed it from storage to restore a saved size. */
  readonly defaultSize?: number;
  /** Called with the new size (percent) after each change: persist it here. */
  readonly onSizeChange?: (size: number) => void;
  /** Smallest primary pane (default `'10%'`). */
  readonly min?: SplitPaneLimit;
  /** Largest primary pane (default `'90%'`). */
  readonly max?: SplitPaneLimit;
  /** Enter (or a drag below the minimum) collapses the primary pane completely instead of to `min`. */
  readonly collapsible?: boolean;
  /** Compact layouts: `stack` (default) shows both panes one above the other; `primary`/`secondary` shows one. */
  readonly compact?: 'stack' | 'primary' | 'secondary';
  /**
   * What the split is while `secondary` is null. `fill` (default): the primary pane at the full size, in the split's
   * box. `unwrap`: neither box takes part in layout (`display: contents`), so the primary content lays out as a child
   * of the SplitPane's parent: for a side pane that opens on some layouts or some of the time, where the content must
   * keep its own layout (and its place in the tree, so its state) while there is none.
   */
  readonly withoutSecondary?: 'fill' | 'unwrap';
}

/**
 * CallGrid — lays out a call's tiles: one or two side by side, more in an even grid that fits the window; with a
 * `featured` tile (a shared screen) it takes the stage and the others form a strip beside it (under it on compact).
 *
 * Use when: arranging CallTiles in a call (inside CallStage).
 * Don't use when: laying out cards or images (Grid, ImageVariations).
 */
export interface CallGridProps {
  /** Names the tiles' scrolling region ("Participants"). */
  readonly label: CopyText;
  /** The tiles (CallTile), in order. */
  readonly children: ReactNode;
  /** How many tiles `children` holds (picks the grid's columns). */
  readonly count: number;
  readonly featured?: ReactNode;
}

/**
 * SectionHeader — the head of a section or a column: a heading, an optional count beside it (a neutral CountBadge,
 * described by `countLabel`), an optional line of description, and controls at its end.
 *
 * Use when: a titled group on a page or in a panel (a board column, "Comments 4", "Members").
 * Don't use when: the page's own title (ShellPage draws the h1), a settings group (SettingsSection).
 */
export interface SectionHeaderProps {
  readonly title: CopyText;
  /** Heading level from the page's structure (default 2). */
  readonly level?: 2 | 3 | 4;
  readonly id?: string;
  readonly count?: number;
  /** What the count is ("4 comments"); default the catalog's "{count} items". */
  readonly countLabel?: CopyText;
  readonly description?: CopyText;
  readonly actions?: ReactNode;
}

/** One section of a DetailPanel. */
export interface DetailSectionSpec {
  readonly id: string;
  readonly title: CopyText;
  readonly content: ReactNode;
  readonly count?: number;
  readonly countLabel?: CopyText;
  readonly actions?: ReactNode;
}

/**
 * DetailPanel — one record in full, as a panel's CONTENT (its frame is a Sheet, or a SidePanel beside a list): a
 * CardHeader (an eyebrow — its key —, the title or the field that edits it, badges — its status —, actions at the
 * end), the record's properties (DescriptionList),
 * then titled sections (SectionHeader + content: the description, the delegation, comments, activity). Sections are a
 * list, so a feature adds, drops or reorders them as configuration.
 *
 * Use when: the detail of a task, a ticket, a record opened from a list or a board.
 * Don't use when: a person (ProfileCard), a whole page with its own navigation (ShellPage), a form to submit (Form).
 */
export interface DetailPanelProps {
  readonly eyebrow?: ReactNode;
  /** The record's name (data), or the field that edits it (then `headingLevel` null). */
  readonly title: ReactNode;
  /** Default 2 (the panel's own title); null: the title is not a heading. */
  readonly headingLevel?: 2 | 3 | 4 | null;
  readonly badges?: ReactNode;
  readonly actions?: ReactNode;
  /** The record's fields (a DescriptionList, `properties` layout): a value or the control that edits it. */
  readonly properties?: readonly DescriptionItem[];
  readonly propertiesLabel?: CopyText;
  readonly sections: readonly DetailSectionSpec[];
  /** The level of the sections' headings (default 3: the panel's title is the dialog's heading). */
  readonly sectionLevel?: 2 | 3 | 4;
}

/**
 * CardHeader — the head of a card or panel about one thing: an optional icon tile, an eyebrow line, the title (a
 * heading at `headingLevel`, plain text with `null`, a button that opens the thing with `onOpen`), badges at the end
 * of the title row (they wrap under it when there is no room), a subtitle, the status in words, and a trailing slot (a
 * menu, a switch, people).
 *
 * Use when: the head of any card (ItemCard, PlanCard, PaymentMethodCard…) or of a detail panel about one thing.
 * Don't use when: the head of a page (ShellHeader), of a settings group (SettingsSection) or of a section inside a
 * panel (SectionHeader).
 */
export interface CardHeaderProps {
  /** Copy or data; may be a Link. */
  readonly title: ReactNode;
  /** Id of the title, for `aria-labelledby` / `aria-describedby` elsewhere. */
  readonly titleId?: string;
  /** Default 3; `null`: the title is text, not a heading (a card inside a message). */
  readonly headingLevel?: 2 | 3 | 4 | null;
  /** `sm` in lists and grids of things, `md` (default) for a card that stands alone, `lg` for a featured card. */
  readonly size?: 'sm' | 'md' | 'lg';
  /** A soft tile with the kind of thing it is (decorative). */
  readonly icon?: IconName;
  /** Who it is about or who does it (an agent, a person), instead of the icon. */
  readonly avatar?: AvatarSpec;
  /** A small line above the title ("Current plan", a key). */
  readonly eyebrow?: ReactNode;
  /** Badges at the end of the title row. */
  readonly badges?: ReactNode;
  /** A line under the title (a description, who and when). */
  readonly subtitle?: ReactNode;
  /** The status in words with its dot (a progress bar is the card's StatusLine). */
  readonly status?: StatusSpec;
  /** Makes the title a button that opens the thing (a sheet with its details). */
  readonly onOpen?: () => void;
  /** Read after the title on the open button ("Open details"). */
  readonly openLabel?: CopyText;
  readonly trailing?: ReactNode;
}

/**
 * SidePanel — a panel beside the main content (a SplitPane's secondary pane, or a Sheet's body): a SidePanelHeader
 * on top and a body that scrolls on its own.
 *
 * Use when: a thing opened beside a conversation or a list (an app, a preview).
 * Don't use when: a modal task (Dialog, Sheet's own title bar is enough there).
 */
export interface SidePanelProps {
  readonly header: ReactNode;
  readonly children: ReactNode;
  /** Names the panel's scrolling body (a region). */
  readonly label: CopyText;
}

/**
 * SidePanelHeader — a side panel's title bar: the title (a heading), optional actions and a Close button.
 *
 * Use when: the top of a SidePanel.
 * Don't use when: a page header (ShellHeader) or a dialog's title (Dialog).
 */
export interface SidePanelHeaderProps {
  readonly title: ReactNode;
  readonly headingLevel?: 2 | 3;
  readonly titleRef?: Ref<HTMLHeadingElement>;
  readonly actions?: ReactNode;
  /** Absent: no Close button (a Sheet has its own). */
  readonly onClose?: () => void;
  readonly closeLabel?: CopyText;
}

/**
 * SchemeScope — renders its children in one colour scheme whatever the page's theme: it sets `color-scheme`, so
 * every `light-dark()` colour token inside resolves to that scheme, and paints that scheme's page and ink.
 * (Shadows follow the page's theme: they are not colours.)
 *
 * Use when: showing light and dark side by side (design documentation, a theme preview).
 * Don't use when: theming the app (the theme setting does that), or a dark panel in a light app (use surfaces).
 */
export interface SchemeScopeProps {
  readonly scheme: 'light' | 'dark';
  readonly children: ReactNode;
  /** Names the scope as a group ("Light"). */
  readonly label?: CopyText;
  readonly padding?: SpaceStep;
}

/**
 * ClearSpaceGuide — the brand mark with its clear space drawn around it: a tinted zone a quarter of the mark's box
 * wide on every side, edged with a dashed line, that no text, icon or edge may enter (design bible 07 › Logo).
 *
 * Use when: documenting the logo's clear space (the gallery's Brand sections, a brand guide page).
 * Don't use when: showing the logo in product UI (BrandMark alone).
 */
export interface ClearSpaceGuideProps {
  /** Names the figure ("Clear space around the md mark"). */
  readonly label: CopyText;
  readonly size?: ControlSize;
}

/**
 * ColumnPanel — a titled panel that is one column of a side-by-side comparison: a header (title, status word,
 * MetaLine, ActionBar) over a body that scrolls on its own. A region named by its title, `aria-busy` while busy.
 *
 * Use when: one of several results shown side by side (a model's answer in a comparison). Put them in a CompareGrid.
 * Don't use when: a panel beside the page (SplitPane, Sheet) or a card in a grid (ItemCard).
 */
export interface ColumnPanelProps {
  /** Data (a model's name). */
  readonly title: string;
  readonly status?: StatusSpec;
  readonly meta?: readonly MetaItem[];
  readonly actions?: readonly ActionSpec[];
  readonly actionsLabel?: CopyText;
  /** Content is still arriving (a streaming answer). */
  readonly busy?: boolean;
  readonly children: ReactNode;
  /** `viewport` bounds the body to the screen's height on medium and expanded layouts (default `none`). */
  readonly maxHeight?: 'none' | 'viewport';
}

/**
 * CompareGrid — results side by side: two or three ColumnPanels in equal columns, stacked on compact layouts. A group
 * named by `label`.
 *
 * Use when: comparing a few answers to the same input (models in the Lab).
 * Don't use when: a card grid of any length (Grid), a dashboard (DashboardGrid), or two resizable panes (SplitPane).
 */
export interface CompareGridProps {
  readonly label: CopyText;
  /** ColumnPanel elements. */
  readonly children: ReactNode;
  /** Default 2. */
  readonly columns?: 2 | 3;
}

/**
 * PrintLayout — a print view: the screen-only PrintToolbar (a way back, the print action) over a PrintPage holding
 * the content. Rendered outside the shell, so only the page prints.
 *
 * Use when: a whole route that exists to be printed or saved as PDF (a conversation, a document).
 * Don't use when: printing a part of a page in place (open a print view instead), or a reading view (a page with
 * ShellHeader).
 */
export interface PrintLayoutProps {
  readonly toolbar: PrintToolbarProps;
  /** The page's accessible name ("Print view of “Trip plan”"). */
  readonly label: CopyText;
  readonly children: ReactNode;
}

/** One action of a PrintToolbar. */
export interface PrintToolbarAction {
  readonly id: string;
  readonly label: CopyText;
  readonly icon?: IconName;
  readonly onClick: () => void;
  /** The view's main action (Save as PDF): the primary button. */
  readonly primary?: boolean;
  readonly disabled?: boolean;
}

/**
 * PrintToolbar — the bar over a print view, on screen only (hidden when printing): a back control, a short hint
 * and the actions (Save as PDF). Sticky at the top of the viewport.
 *
 * Use when: inside PrintLayout, or over any other printable route.
 * Don't use when: a page header (ShellHeader) or an editor's toolbar (Toolbar).
 */
export interface PrintToolbarProps {
  readonly back?: { readonly label: CopyText; readonly onClick: () => void };
  /** One line saying how to get a PDF ("Choose Save as PDF as the printer."). */
  readonly hint?: CopyText;
  readonly actions: readonly PrintToolbarAction[];
}

/**
 * PrintPage — the printable sheet: a readable column on screen; in print, the page itself (light scheme, no
 * background or shadow: the library's print stylesheet). A labelled region.
 *
 * Use when: the content of a print view (PrintLayout uses it).
 * Don't use when: on-screen reading (ShellPage and its column).
 */
export interface PrintPageProps {
  /** The region's accessible name. */
  readonly label: CopyText;
  readonly children: ReactNode;
}

/**
 * PrintHeader — the top of a printed page: an eyebrow (what it is: "Conversation"), the title (server data, as
 * given) as the page's h1, and meta lines (when it was exported, how many messages).
 *
 * Use when: the first thing on a PrintPage.
 * Don't use when: an on-screen page title (ShellHeader).
 */
export interface PrintHeaderProps {
  readonly eyebrow?: CopyText;
  /** The thing's title: server data, shown as given. */
  readonly title: CopyText | string;
  /** Short facts, in a row (wrapping). */
  readonly meta?: readonly (CopyText | string)[];
  /** The title's level: 1 (default) as the print view's page heading; 2 inside a page that has its own h1. */
  readonly headingLevel?: 1 | 2;
}

/**
 * PrintMessage — one message of a printed conversation: who wrote it and when (and with which model) over its
 * body, then its parts (PrintBlocks). Breaks across pages between paragraphs, never right after its header.
 *
 * Use when: a conversation on a PrintPage.
 * Don't use when: the live conversation (the chat kit's MessageFrame).
 */
export interface PrintMessageProps {
  /** Who wrote it ("You", "Assistant", a person's name). */
  readonly author: CopyText | string;
  readonly authorKind: 'user' | 'assistant' | 'system';
  /** When, already formatted (formatDate). */
  readonly time?: CopyText | string;
  /** One more fact after the time (the model's name). */
  readonly meta?: CopyText | string;
  /** The message's rendered text. */
  readonly children?: ReactNode;
  /** PrintBlocks for its parts, after the text. */
  readonly parts?: ReactNode;
}

/**
 * PrintBlock — a labelled box inside a printed message: the model's thinking, a tool call and its result, the
 * sources, the attachments. `code` keeps the text's lines and spaces in the mono face (tool input and output).
 * Kept on one page when it fits.
 *
 * Use when: a part of a message on a PrintPage.
 * Don't use when: on screen (the chat kit's thinking, tool call and source parts).
 */
export interface PrintBlockProps {
  readonly label: CopyText;
  /** A short fact after the label ("12 s", "Failed"). */
  readonly meta?: CopyText | string;
  /** `prose` (default) for text; `code` for preformatted text (pass a string). */
  readonly variant?: 'prose' | 'code';
  readonly tone?: 'default' | 'danger';
  readonly children?: ReactNode;
  /** A list after the content (sources, attachments): each entry a line; `ordered` numbers them. */
  readonly items?: readonly PrintBlockItem[];
  readonly ordered?: boolean;
}

/** One entry of a PrintBlock's list. */
export interface PrintBlockItem {
  readonly id: string;
  readonly content: ReactNode;
}

/**
 * ApiReference — an API browser: a FilterBar (search) and the EndpointList beside the selected endpoint's detail on
 * wide layouts, above it on compact ones. The detail is a slot (an EndpointDetail, or anything else per endpoint).
 *
 * Use when: a developer-docs page over an OpenAPI document.
 * Don't use when: one endpoint (EndpointDetail alone), a general split view (SplitPane).
 */
export interface ApiReferenceProps {
  readonly label: CopyText;
  readonly groups: readonly EndpointGroup[];
  readonly selectedId: string | null;
  readonly onSelect: (id: string) => void;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  /** The selected endpoint's documentation (null: nothing selected). */
  readonly detail: ReactNode;
  /** Above the list, after the search (a version, a download link). */
  readonly toolbar?: ReactNode;
}

/**
 * PageFrame — a web page from another origin in a sandboxed frame (scripts, forms, popups, pointer lock; never
 * same-origin), filling its box or at a device's viewport size, shrunk to fit.
 *
 * Use when: showing a live page by URL at a chosen device size (a project's in-app preview), talking to it by
 * `postMessage` through `ref`'s `contentWindow`.
 * Don't use when: running HTML you hold as a string with a bridge (SandboxFrame, AppCodeFrame, PluginFrame); an image
 * or a document file (FilePreview's viewers).
 */
export interface PageFrameProps {
  /** The page's URL. A new value loads the new page (give the frame a `key` to force a fresh window). */
  readonly src: string;
  /** Names the frame. */
  readonly title: CopyText;
  /** The page's viewport in CSS pixels; null: the frame fills its box. */
  readonly size: { readonly width: number; readonly height: number } | null;
  /** Shrink a sized page to fit its box (never enlarge). Default true; false shows it at 100%, scrolling the box. */
  readonly fit?: boolean;
  /** The scale in use, after each change (1 when it fills, fits, or `fit` is off). */
  readonly onScale?: (scale: number) => void;
  /** The frame element (its `contentWindow` is stable across the page's own navigations). */
  readonly ref?: Ref<HTMLIFrameElement>;
}

// @gen:props:layout

/* ───────────────────────────── states ───────────────────────────── */

export interface EmptyStateProps {
  readonly title: CopyText;
  readonly description?: CopyText;
  /** The spot illustration above the title (default `empty`): `noResults` for a search, `offline` for no connection. */
  readonly illustration?: IllustrationName;
  /**
   * A compact empty state for small spaces (a sidebar list, a panel): an icon naming what is missing, in a soft
   * sunken circle, drawn INSTEAD of the illustration.
   */
  readonly icon?: IconName;
  /**
   * The watcher drawn INSTEAD of the illustration (a page-level brand moment: the not-found page's eye looking around
   * for the page): it opens from the logo, looks around once and rests, open (reduced motion: still). Pass it behind
   * `CAPABILITIES.mascot.moments`; `icon` wins in small spaces.
   */
  readonly watcher?: boolean;
  readonly action?: ReactNode;
}

export interface ErrorStateProps {
  readonly error: ApiErrorBody;
  readonly onRetry?: () => void;
  readonly title?: CopyText;
  readonly compact?: boolean;
}

export interface StateViewProps<T> {
  readonly state: AsyncState<T>;
  /** Accessible name of the region (announced with aria-busy while loading). */
  readonly label: CopyText;
  readonly children: (data: T) => ReactNode;
  readonly isEmpty?: (data: T) => boolean;
  readonly empty?: EmptyStateProps;
  readonly loading?: ReactNode;
  readonly errorTitle?: CopyText;
  /**
   * The region grows to fill its flex container (a column): for a page whose content lays out and scrolls itself in
   * panes (Mail's list and reading pane), rather than one scrolling page. Default false.
   */
  readonly fill?: boolean;
}

export interface PageEdgeProps {
  readonly state: 'idle' | 'loading' | 'error' | 'end';
  readonly loadingLabel: CopyText;
  readonly endLabel: CopyText;
  readonly error?: ApiErrorBody;
  readonly onRetry?: () => void;
  /** Always occupy the constant loader height (token) so state changes never shift content. */
  readonly reserveSpace?: boolean;
}

/** The spot illustrations (packages/ui/src/Illustration/spots.ts). */
export type IllustrationName = 'empty' | 'noResults' | 'offline' | 'welcome';

/**
 * Illustration — a spot illustration in the brand's line art (the tag eye over tonal shapes, its iris the red thread).
 *
 * Use when: a page-level empty, no-results, offline or welcome moment needs a picture above its title (EmptyState
 * draws one for you).
 * Don't use when: the space is small (a sidebar list, a table cell: EmptyState with `icon`), the picture would carry
 * information (it is decoration; say it in words), or for a logo (BrandMark).
 */
export interface IllustrationProps {
  readonly name: IllustrationName;
  /** sm 4rem, md 6rem (default), lg 8rem. */
  readonly size?: ControlSize;
  /** Omit when text beside it says what it shows (decorative, the norm); set to make it a named image. */
  readonly label?: CopyText;
}

/**
 * ProgressBar — how far a task has got: a label, the value text ("40%") and a filled track (role progressbar).
 * `value={null}` is indeterminate: a soft segment drifts along the track (it breathes in place under reduced
 * motion) and no value is shown.
 *
 * Use when: a task with a known or expected end (an upload, an import, onboarding steps).
 * Don't use when: a measure against a target that is not a task (use `Meter`), a short wait with nothing to
 * measure (use `Spinner`), or a reply on its way (use `SwellIndicator`).
 */
export interface ProgressBarProps {
  /** Names the bar; drawn above it unless `hideLabel`. */
  readonly label: CopyText;
  readonly hideLabel?: boolean;
  /** Progress from 0 to `max`; `null` while the amount is unknown (indeterminate). */
  readonly value: number | null;
  /** Default 100. */
  readonly max?: number;
  /** Replaces the percentage, shown and read ("3 of 12 files"). */
  readonly valueText?: CopyText;
  /** `sm`: a thin track for dense places (a list row, an attachment). */
  readonly size?: 'sm' | 'md';
}

interface BannerBase {
  readonly description?: CopyText;
  /** Default `accent`; a preset sets its own. */
  readonly tone?: Tone;
  /** Replaces the tone's icon. */
  readonly icon?: IconName;
  readonly action?: { readonly label: CopyText; readonly onClick: () => void };
  /** A second, quieter choice beside `action` (Reload / Overwrite). */
  readonly secondaryAction?: { readonly label: CopyText; readonly onClick: () => void };
  /**
   * Shows the dismiss button. The banner moves focus to the page's main region first (the button disappears with
   * the banner), so the caller only removes it.
   */
  readonly onDismiss?: () => void;
  /** Speak the title when the banner appears: for a banner that comes up while the user is busy (offline). */
  readonly announce?: boolean;
}

/**
 * Banner — a page-level message that stays while its situation lasts or until the user dismisses it: a toned
 * strip with an icon, a title, an optional description and an optional action, as a named region of the page.
 * `preset="offline"` is the connection-lost banner (its copy, tone and icon come from the catalog; `title` and
 * `description` may still override them).
 *
 * Use when: something about the whole page or app the user should know while it lasts (offline, read-only mode,
 * a trial ending).
 * Don't use when: a passing confirmation (use `useToast()`), a note inside the content (use `Callout`), or a
 * field or section error (use the field's `error` or `ErrorState`).
 */
export type BannerProps = BannerBase &
  (
    | { readonly preset: 'offline'; readonly title?: CopyText }
    | { readonly preset?: undefined; readonly title: CopyText }
  );

/**
 * ElapsedTime — how long something has been going, ticking every second ("4:12", "1:02:09"). A `timer` that is not
 * announced as it ticks; `label` names it ("Call length").
 *
 * Use when: a running duration (a call, a recording).
 * Don't use when: a point in time (the message time, a date: Intl through the catalog) or a fixed length (formatted
 * once).
 */
export interface ElapsedTimeProps {
  /** When it started, in epoch milliseconds. */
  readonly since: number;
  readonly label: CopyText;
  /** The clock (tests). Default Date.now. */
  readonly now?: () => number;
}

/**
 * ImagePlaceholder — the room of a picture still on its way: a soft surface of its shape with the watcher
 * watching in its middle (still under reduced motion). Decorative: the region around it is `aria-busy` and says what is coming.
 *
 * Use when: an image is being generated or downloaded (ImageVariations, ImageOption, MediaTile).
 * Don't use when: text or rows are loading (Skeleton), or a task has a known progress (ProgressBar).
 */
export interface ImagePlaceholderProps {
  /** Width over height (default 1). */
  readonly aspect?: number;
}

/**
 * TagEye — the logo, drawn live: at rest the mark exactly as the brand logo draws it (`<•>`: the tags in the line ink,
 * the iris in the red thread), and while `watching` the eye it morphs into: the `<` turns up into a lid over the iris,
 * the `>` turns the other way and flattens into a line under it, and the iris is the pupil, looking around and
 * blinking. It morphs back when the work stops. The colours never change between the two. Always decorative
 * (aria-hidden): the text beside it says what is happening. Reduced motion: the states swap without the morph, the
 * pupil still. Nothing when the host installs no logo.
 *
 * Use when: the mark beside a reply (MessageFrame draws it, watching while the reply streams); the logo in a place
 * that shows whether something works for the person.
 * Don't use when: the logo alone, as an image named by the app (use `BrandMark`); a working indicator with no mark
 * nearby (use `Watcher`, or `SwellIndicator` in a line of text).
 */
export interface TagEyeProps {
  /** BrandMark's sizes: sm, md (default), lg. */
  readonly size?: ControlSize;
  /** Something works for the person: the eye is open and looking. Turning it on or off morphs between the two. */
  readonly watching?: boolean;
  /**
   * `brand` (default): the logo's own inks. `accent`: the whole mark in the accent token; `ink`: in the muted ink
   * (BrandMark's signatures).
   */
  readonly ink?: 'brand' | 'accent' | 'ink';
  /** Swap between the states without motion (a preview of reduced motion; the gallery). */
  readonly still?: boolean;
  /**
   * False: a mark first drawn `watching` shows the eye at once instead of opening from the logo (it was watching before
   * it was drawn: a reply already running when its chat opened). Default true.
   */
  readonly opens?: boolean;
}

/**
 * Watcher — the agent is working: the tag eye watching (TagEye's eye: the lid over the red pupil, the line under it),
 * opening from the logo as it appears, the pupil drifting from side to side and blinking once a cycle. With `label` it
 * is a polite status (the name is announced, visually hidden); without one it is decorative, for a region that
 * already has `aria-busy` and a name. `once`: it looks around a single time and rests, open (a brand moment).
 * Reduced motion: the open eye, the pupil centred.
 *
 * Use when: a whole page or a large panel waits for its first data, or an agent works on something that takes a
 * while; a page-level brand moment (EmptyState's `watcher`).
 * Don't use when: a control, a row or a small region (use `Spinner`), content with a known shape (use `Skeleton`),
 * a task with progress (use `ProgressBar`), a reply on its way in a line of text (use `SwellIndicator`), or a reply
 * whose mark is beside it (its `TagEye` watches).
 */
export interface WatcherProps {
  /** `inline` 1.5em (beside text), sm 4rem, md 6rem (default), lg 8rem. */
  readonly size?: 'inline' | ControlSize;
  /** Announced name; omit when an enclosing region already has aria-busy + a label. */
  readonly label?: CopyText;
  /** Look around once and rest, instead of watching on a loop. */
  readonly once?: boolean;
  /** Hold still, the eye open (a preview of reduced motion; the gallery). */
  readonly still?: boolean;
}

/** Where the intro is: holding the splash, fading it away, or finished. */
export type IntroPhase = 'splash' | 'leaving' | 'done';

/**
 * IntroSequence — the app's opening: a brand splash with the mark (the tag eye) centred covers the UI while it
 * loads; when `ready`, the splash fades away in about 200 ms and the UI underneath is simply there. Any click or
 * key skips it. Reduced motion: the same fade, opacity only.
 *
 * Use when: the app shell's first paint (behind `CAPABILITIES` and the brand's intro setting).
 * Don't use when: a page or panel loading inside the app (use `Watcher` or `StateView`), or a route change.
 */
export interface IntroSequenceProps {
  /** False while the app gets ready (the splash holds); true starts the fade. */
  readonly ready: boolean;
  /** Called once, when the intro has finished or been skipped. */
  readonly onFinish?: () => void;
  /** The UI it reveals. */
  readonly children: ReactNode;
}

/**
 * IntroSplash — the intro's brand screen: the background colour edge to edge with the large wordmark centred, still
 * (the mark alone when the host installed no wordmark); `leaving` fades the screen away. It covers its positioned
 * container.
 *
 * Use when: inside `IntroSequence` (which drives it), or a custom intro built from the same parts.
 * Don't use when: a loading state inside the app (use `Watcher`).
 */
export interface IntroSplashProps {
  readonly phase: IntroPhase;
}

/**
 * LimitNotice — a usage limit coming up or reached, where it matters (above the composer, over an upload area): a
 * compact toned strip — warning or danger — with the message, an optional UsageBar and the action that lifts the
 * limit ("Upgrade"). It announces itself once when it appears (assertively when the limit is reached).
 *
 * Use when: the next action will soon be (or is) refused because of a plan's limit.
 * Don't use when: something about the whole app (use `Banner`) or a note in content (use `Callout`).
 */
export interface LimitNoticeProps {
  readonly level: 'warning' | 'reached';
  readonly title: CopyText;
  readonly description?: CopyText;
  readonly action?: ActionSpec;
  /** Draws the used share under the text. */
  readonly usage?: {
    readonly label: CopyText;
    readonly used: number;
    readonly limit: number;
    readonly valueText?: CopyText;
  };
}

/** One choice on a BlockingScreen. */
export interface BlockingScreenAction {
  readonly label: CopyText;
  readonly onClick: () => void;
  /** Busy: the button shows a spinner and refuses presses (a check in flight). */
  readonly loading?: boolean;
}

/**
 * BlockingScreen — a whole-window message that stands INSTEAD of the app until something changes: the brand mark (or
 * a spot illustration), a focused h1 title, a description, an optional detail line and up to two actions. As a
 * screen it is the page's `main` landmark and fills the viewport; `presentation="inline"` draws the same thing as a
 * section in a frame (a preview, the gallery).
 *
 * Use when: the app cannot be used at all until the user acts or the service changes (an update is required, the
 * app failed to start, a hard maintenance lock-out).
 * Don't use when: the app still works and the user should just know (use `Banner`), one page failed (use
 * `ErrorState`), or there is nothing to show yet (use `EmptyState`).
 */
export interface BlockingScreenProps {
  readonly title: CopyText;
  readonly description?: CopyText;
  /** A quieter line under the description (the version in use, when it should be over). */
  readonly detail?: CopyText;
  /** Content between the text and the actions (the documents to read on AcceptTermsScreen). */
  readonly children?: ReactNode;
  /** A spot illustration instead of the brand mark. */
  readonly illustration?: IllustrationName;
  /** The primary choice. */
  readonly action?: BlockingScreenAction;
  /** A second, quieter choice beside it. */
  readonly secondaryAction?: BlockingScreenAction;
  /**
   * `screen` (default): the window's `main`, full height, its h1 title focused on arrival. `inline`: a section in a
   * frame (a preview, the gallery), titled at `headingLevel`.
   */
  readonly presentation?: 'screen' | 'inline';
  /** The title's level when `inline` (default 2: under the page's own h1). A screen's title is always the h1. */
  readonly headingLevel?: 2 | 3 | 4;
  /**
   * The column's measure: `md` (default) half the content column, a message's; `lg` three quarters of it, for a long
   * title or choices with forms (the welcome inside AutoHUB). A phone's width either way.
   */
  readonly size?: 'md' | 'lg';
}

/** Where an app update stands (UpdateStatus): each kind is one step of check → download → restart. */
export type UpdateStatusState =
  /** Not checked yet (or the last check is stale): the running version and "Check for updates". */
  | { readonly kind: 'idle'; readonly currentVersion: string }
  | { readonly kind: 'checking' }
  | { readonly kind: 'upToDate'; readonly currentVersion: string }
  /** `totalBytes` null while the size is unknown (the bar is indeterminate). */
  | {
      readonly kind: 'downloading';
      readonly version: string;
      readonly loadedBytes: number;
      readonly totalBytes: number | null;
    }
  /** Downloaded and verified: "Restart to update". */
  | { readonly kind: 'ready'; readonly version: string }
  | { readonly kind: 'installing'; readonly version: string }
  /** The check or the download failed: "Check for updates" again. */
  | { readonly kind: 'failed' }
  /** This build cannot update itself (no update feed configured): no action. */
  | { readonly kind: 'unavailable' };

/**
 * UpdateStatus — where an update of the installed app stands, in one line (a polite live region), with a progress
 * bar while it downloads and its one next step: "Check for updates" or "Restart to update". Composes Text,
 * ProgressBar and Button; the wording is the library's own (`ui.updateStatus.*`).
 *
 * Use when: an app's settings or About page shows its own updates (the desktop app's auto-update).
 * Don't use when: announcing a ready update while the user works (a toast: useToast, "Version 2.1 is ready ·
 * Restart"); the service itself is down or this version is no longer supported (Banner, or the full-page gate).
 */
export interface UpdateStatusProps {
  readonly state: UpdateStatusState;
  /** "Check for updates" (idle, up to date, failed). Omit to offer no check (updates run on their own). */
  readonly onCheck?: () => void;
  /** "Restart to update" (ready). */
  readonly onRestart: () => void;
}

/**
 * ContrastBadge — a WCAG contrast ratio against its minimum, with the verdict in an icon AND words ("Passes 7.12:1,
 * min 4.5:1"), never colour alone.
 *
 * Use when: showing a checked colour pair's result (ContrastList, ColorSample, a theme editor).
 * Don't use when: a general status (Badge, StatusIndicator).
 */
export interface ContrastBadgeProps {
  /** The ratio (1–21); shown with two decimals, as `pnpm brand:check` prints it. */
  readonly ratio: number;
  /** The minimum the pair must meet (4.5 for text, 3 for indicators and chart marks). */
  readonly min: number;
}

/**
 * StatusLine — a status in words (StatusIndicator) with an optional detail, and a thin ProgressBar under it while the
 * status has `progress`.
 *
 * Use when: a row or card shows how a background job is doing (indexing, a run).
 * Don't use when: a status alone (StatusIndicator) or a task's progress with its own label (ProgressBar).
 */
export interface StatusLineProps {
  readonly status: StatusSpec;
  /** Words after the status ("3 of 5 steps"). */
  readonly detail?: CopyText | string;
}

/**
 * UnreadDot — a small accent dot that says something is new, with its meaning in words for assistive technology
 * ("New"). A filled circle ringed in the surface colour, so it reads on any fill and keeps its shape in forced colors.
 *
 * Use when: one "there is something new" mark without a number: on an entry point (HelpButton, a settings row), beside
 * a title (a release not read yet).
 * Don't use when: how many new things there are (CountBadge, or a control's `badge`), or a status word (Badge).
 */
export interface UnreadDotProps {
  /**
   * What is new, for assistive technology (default: the catalog's "New"). `null`: decorative, because the control it
   * sits on already says it (a HelpButton's description).
   */
  readonly label?: CopyText | null;
  /** `inline` (default) sits in a line of text; `corner` sits on the top end corner of a positioned parent. */
  readonly placement?: 'inline' | 'corner';
}

/**
 * ConsentBanner — the first-visit privacy question, docked at the window's bottom edge: a title, what is asked, the
 * policy links, and three choices — Reject all and Accept all (the same kind of button, side by side) and Customise.
 * A named region, not a dialog: the app stays usable behind it and nothing traps focus. Announced once, politely.
 *
 * Use when: asking for consent before anything optional runs (analytics, marketing).
 * Don't use when: the full list of categories (ConsentPreferences), or a message about the service (Banner).
 */
export interface ConsentBannerProps {
  readonly title: CopyText;
  readonly description: CopyText;
  /** The policy links under the text (LegalLinks). */
  readonly links?: ReactNode;
  /** The policy changed since the last answer: a line saying so, above the description. */
  readonly notice?: CopyText;
  readonly onAcceptAll: () => void;
  readonly onRejectAll: () => void;
  readonly onCustomise: () => void;
  /** `docked` (default): fixed to the window's bottom edge. `inline`: in place (the gallery, a preview). */
  readonly presentation?: 'docked' | 'inline';
}

/** One thing that stops a deletion, and what resolves it. */
export interface DeletionBlockerItem {
  readonly id: string;
  readonly label: CopyText;
  /** What resolves it ("Open the organisation's settings"). */
  readonly action?: ActionSpec;
}

/**
 * DeletionBlockerList — what must happen before a deletion can go ahead ("Transfer ownership of Acme first"), as a
 * warning callout with one line per blocker and its action.
 *
 * Use when: a deletion is refused until the user acts elsewhere (organisations they alone own).
 * Don't use when: a validation error on a form (ErrorSummary), or a general warning (Callout).
 */
export interface DeletionBlockerListProps {
  readonly title: CopyText;
  readonly items: readonly DeletionBlockerItem[];
}

/** One updated document on an AcceptTermsScreen. */
export interface AcceptTermsDocument {
  readonly id: string;
  readonly title: CopyText;
  readonly version: string;
  /** ISO date the version takes effect. */
  readonly effective: string;
  /** Opens the document (a dialog, a page). */
  readonly onRead: () => void;
}

/**
 * AcceptTermsScreen — the blocking "we updated our terms" screen (a BlockingScreen): what changed, each updated
 * document with its version and a Read action, then Accept and continue, and a quieter way out (Sign out).
 *
 * Use when: the user must accept a new version of a legal document before using the app.
 * Don't use when: a change to announce without acceptance (Banner), or the first agreement at sign-up
 * (TermsAgreementField).
 */
export interface AcceptTermsScreenProps {
  readonly title: CopyText;
  readonly description: CopyText;
  readonly documents: readonly AcceptTermsDocument[];
  readonly onAccept: () => void;
  readonly accepting?: boolean;
  /** The acceptance failed: a line saying so. */
  readonly error?: CopyText;
  /** A quieter way out (Sign out). */
  readonly secondaryAction?: BlockingScreenAction;
  /** As BlockingScreen: `screen` (default) or `inline` (the gallery). */
  readonly presentation?: 'screen' | 'inline';
}

/**
 * ReportReceipt — the confirmation of a report: a success tile, the title ("Thanks for letting us know"), what
 * happens next as a short list, and actions (View your reports). Calm and final; announced by its owner.
 *
 * Use when: after a report was received (ReportDialog shows it), or any "we got it, here is what happens next" step.
 * Don't use when: a passing confirmation (a toast), an empty list (EmptyState), an error (ErrorState).
 */
export interface ReportReceiptProps {
  readonly title: CopyText;
  readonly description?: CopyText;
  /** What happens next, in order. */
  readonly steps?: readonly CopyText[];
  readonly actions?: readonly ActionSpec[];
}

/**
 * ModerationContact — who reviews reports and how to reach them: a line of text, the team's email address as a mail
 * link and, when there is one, the community guidelines. App stores ask an app with user content to publish this.
 *
 * Use when: under a report form, in the safety settings, on a help page.
 * Don't use when: a support form or chat (its own feature), legal pages (Link).
 */
export interface ModerationContactProps {
  readonly text: CopyText;
  /** Data: the address (config/moderation.ts in the app). */
  readonly email: string;
  /** The mail link's words ("Email the safety team"). */
  readonly emailLabel: CopyText;
  /** An https URL. */
  readonly guidelinesUrl?: string;
  readonly guidelinesLabel?: CopyText;
}

/**
 * SoftAsk — the app's own question before a browser or OS permission prompt (the "soft ask"): an icon tile, a title,
 * why it helps, what the user gets (a short list), what happens next ("Your browser asks next"), and two choices —
 * accept (the caller follows it with the real prompt, inside the same click) or not now. `blocked` replaces the
 * choices with how to allow it again, for a permission refused before (the app cannot ask twice).
 *
 * Use when: before asking for a permission the browser or OS asks only once (notifications, location, contacts).
 * Don't use when: a page-level message (Banner), a yes/no about a change (ConfirmDialog), a setting the user flips
 * (SettingRow + Switch).
 */
export interface SoftAskProps {
  readonly icon: IconName;
  readonly title: CopyText;
  readonly description: CopyText;
  /** What the user gets, one short line each (a check before each). */
  readonly benefits?: readonly CopyText[];
  /** What happens after accepting, said above the choices. */
  readonly note?: CopyText;
  readonly acceptLabel: CopyText;
  readonly dismissLabel: CopyText;
  readonly onAccept: () => void;
  readonly onDismiss: () => void;
  /** The permission is being asked for: the accept button shows `loading`. */
  readonly pending?: boolean;
  /** Refused earlier: this text instead of the choices (how to allow it in the browser's settings). */
  readonly blocked?: CopyText;
  /** Default 3. */
  readonly headingLevel?: 2 | 3 | 4;
}

/**
 * PushSoftAsk — the soft ask for push notifications: a SoftAsk with the bell, the library's words (why, what the user
 * gets, "Your browser asks for permission next", Turn on / Not now) and, for a refused permission, how to allow it
 * again. `title` and `description` may replace the library's. The caller asks the browser inside `onAccept`.
 *
 * Use when: offering web push, never on load: where the user meets a reason (the notification settings, after they
 * turned on a notification kind, a first mention).
 * Don't use when: another permission (SoftAsk with its own words), system notifications of the open app (a setting).
 */
export interface PushSoftAskProps {
  readonly onAccept: () => void;
  readonly onDismiss: () => void;
  readonly pending?: boolean;
  /** The browser's permission is `denied`: explain how to allow it instead of asking. */
  readonly blocked?: boolean;
  readonly title?: CopyText;
  readonly description?: CopyText;
  /** Default 3. */
  readonly headingLevel?: 2 | 3 | 4;
}

/** Where an invitation link stands for the person who opened it: one InviteStatusScreen look per kind. */
export type InviteStatusKind =
  /** It can be accepted (signed in as the invited address). */
  | 'pending'
  /** Signed out: sign in, or create an account, to accept. */
  | 'signedOut'
  /** Signed in as another address than the invited one. */
  | 'wrongAccount'
  /** Already in the organisation. */
  | 'alreadyMember'
  /** Accepted just now. */
  | 'joined'
  /** Declined just now (or earlier). */
  | 'declined'
  | 'expired'
  /** Withdrawn by the organisation, or a link that was never valid. */
  | 'revoked'
  /** Already used (a link is single-use). */
  | 'used';

/**
 * InviteStatusScreen — the landing of an invitation link: a spot illustration, a title and a sentence for the
 * status (`INVITE_STATUS_SPECS`, one entry per kind; `title` / `description` override them), the invitation itself
 * (an InviteCard), a notice (signed in as someone else) and the actions from data. As a screen it is the window's
 * `main`, its h1 focused on arrival; `presentation="inline"` draws it as a framed section (the gallery, a preview).
 *
 * Use when: the page an emailed invitation link opens, signed in or out, in each of its states.
 * Don't use when: a pending invitation inside the app (InviteCard in a list), an app-wide lock-out (BlockingScreen).
 */
export interface InviteStatusScreenProps {
  readonly status: InviteStatusKind;
  /** The organisation's name (data), used in the status's words. */
  readonly orgName: string;
  /** Overrides the status's title / sentence. */
  readonly title?: CopyText;
  readonly description?: CopyText;
  /** The invitation (InviteCard's props); absent for a link that shows nothing (never valid). */
  readonly invite?: InviteCardProps;
  /** A notice above the actions (the wrong-account explanation): a Callout's content. */
  readonly notice?: { readonly title?: CopyText; readonly body: CopyText; readonly tone?: Tone };
  readonly actions?: readonly ActionSpec[];
  /** Default `screen`. */
  readonly presentation?: 'screen' | 'inline';
  /** The title's level when `inline` (default 2). */
  readonly headingLevel?: 2 | 3 | 4;
  /** The region is loading its next step (an accept in flight): marked busy. */
  readonly busy?: boolean;
}

/**
 * IntroLanding — where the intro's mark comes to rest: the brand's mark on the first page (the chat welcome's
 * lockup) hidden while the intro's splash is up, then fading in as the splash goes, so the eye is never drawn
 * twice. It plays that arrival once: mounted after the intro (another page, a later visit) it simply shows.
 *
 * Use when: a page the intro can open on shows the brand's mark itself (a hero lockup, a welcome mark).
 * Don't use when: the art is not the mark, or outside the shell's first page (it is inert without an intro).
 */
export interface IntroLandingProps {
  /** The mark (decorative art: a Wordmark, a BrandMark). */
  readonly children: ReactNode;
}

/**
 * SaveStatus — where saving an edited thing stands, in a short line: "Unsaved changes", a spinner and "Saving…",
 * "Saved", "Offline — changes kept", or "Couldn’t save · Retry". Not a live region (it changes with every pause in
 * typing); going offline or failing is announced once, politely. `idle` draws nothing.
 *
 * Use when: an editor saves on its own or with a Save button (the spreadsheet; EditorStatusBar draws it under the
 * DocumentEditor and the RichTextEditor).
 * Don't use when: a one-off action's outcome (a Toast), a form's errors (ErrorSummary).
 */
export interface SaveStatusProps {
  readonly state: DocumentSaveState;
  /** Shows Retry after a failure. */
  readonly onRetry?: (() => void) | undefined;
}

/**
 * SecretReveal — secrets shown once: a warning that they will not be shown again, then each as a CopyField, then
 * an optional slot (non-secret details to keep, such as a client id, or what to do next).
 *
 * Use when: the moment a key, a client secret or a signing secret is created or rotated.
 * Don't use when: a secret's later reads (show its preview as text: it is never shown again), a link (ShareLinkField).
 */
export interface SecretRevealProps {
  readonly secrets: readonly SecretSpec[];
  /** Default: the library's "Copy it now. You won't be able to see it again." */
  readonly warning?: CopyText;
  readonly children?: ReactNode;
}

/**
 * ConsentPanel — what installing or authorizing something means, before the person agrees: the ConsentHeader, an
 * intro line, what it will be able to see and do (ScopeList), notes (where to remove it later, what it never gets),
 * and a slot for settings asked at the same time.
 *
 * Use when: the body of a consent step (ConsentDialog), an install page, an OAuth authorization page.
 * Don't use when: confirming a single action (ConfirmDialog), showing what something already has (ScopeList).
 */
export interface ConsentPanelProps {
  readonly subject: ConsentSubject;
  /** Default: "{name} will be able to:". */
  readonly intro?: CopyText;
  readonly groups: readonly ScopeGroup[];
  /** Short notes after the list, each a line. */
  readonly notes?: readonly CopyText[];
  readonly children?: ReactNode;
  /** The header's heading level. Default 2. */
  readonly headingLevel?: 2 | 3;
}

/** One problem an IssueList shows. */
export interface IssueItem {
  readonly id: string;
  /** Where and what, in words. */
  readonly text: CopyText;
  /** Makes the line a button (select the thing it is about). */
  readonly onSelect?: () => void;
}

/**
 * IssueList — why something is invalid: a danger Callout titled with the count, one line per issue; a line with
 * `onSelect` is a button that goes to the problem.
 *
 * Use when: validating a document or file the person supplied (a plugin manifest, an app document via AppIssueList).
 * Don't use when: a form's field errors (ErrorSummary), one failure (Callout).
 */
export interface IssueListProps {
  readonly title: CopyText;
  readonly issues: readonly IssueItem[];
}

/** Why a sandbox stopped: it never reported ready, or its document navigated away. */
export type SandboxFailure = 'timeout' | 'navigated';

/** How a host talks to a running sandbox (SandboxFrame adds the channel; nothing is sent once it stops). */
export interface SandboxPort {
  readonly post: (message: Readonly<Record<string, unknown>>) => void;
}

/**
 * SandboxFrame — untrusted HTML and scripts in the apps sandbox: a frame with `sandbox="allow-scripts"` only (an
 * opaque origin: no access to the app's DOM, storage, cookies or tokens; no top navigation, popups or forms) under a
 * strict CSP with no network, on the user-content origin's runtime page (`runtimeUrl`) or as `srcdoc` (dev server and
 * tests). It accepts messages only from its own frame's window and origin, handles the runtime's lifecycle (ready,
 * leaving, resize; a spinner while starting; a notice with Try again if it never starts or leaves), and hands every
 * other message to `onMessage`, the caller's bridge, which decides what to answer.
 *
 * Use when: building a bridge of your own over the sandbox (AppCodeFrame and PluginFrame are the two).
 * Don't use when: a code app (AppCodeFrame), a plugin (PluginFrame), or content the app trusts (library components).
 */
export interface SandboxFrameProps {
  /** The content: put after the sandbox runtime in the frame's document, or sent to the runtime page. */
  readonly html: string;
  /** Names the frame. */
  readonly title: CopyText;
  readonly runtimeUrl?: string | null;
  /**
   * Answers one message from the frame (on the sandbox channel, not a lifecycle one). The reply goes to this frame only;
   * `inFlight` counts this frame's unanswered answers. Null: nothing to answer (not counted).
   */
  readonly onMessage: (data: Readonly<Record<string, unknown>>, inFlight: number) => Promise<object | null> | null;
  /** The frame is running: talk to it through the port. */
  readonly onReady?: (port: SandboxPort) => void;
  /** Called once when it stops. */
  readonly onError?: (reason: SandboxFailure) => void;
  /** `framed` (default): a bordered panel. `plain`: no edge (inside a panel). `hidden`: runs out of sight, no notice. */
  readonly appearance?: 'framed' | 'plain' | 'hidden';
  /** The notice of a build that cannot run sandboxed content (what is missing, in the caller's words). */
  readonly unavailableDescription?: CopyText;
  /** The notice's icon. Default `appCode`. */
  readonly icon?: IconName;
}

/** Where the host invokes a plugin's handlers. */
export type PluginInvocationPoint = 'command' | 'messageAction' | 'tool' | 'event';

/**
 * What a plugin's bridge does for it, supplied by the app (src/app/plugins: the plugins API, the toast, the chat
 * composer). PluginFrame calls one only after the manifest's permission check.
 */
export interface PluginBridgeHandlers {
  readonly storageGet: (key: string) => Promise<string | null>;
  readonly storageSet: (key: string, value: string) => Promise<void>;
  readonly storageRemove: (key: string) => Promise<void>;
  readonly storageKeys: () => Promise<readonly string[]>;
  /** Shows the plugin's short notice (data). */
  readonly notify: (text: string) => void | Promise<void>;
  /** Opens one of its declared panels. */
  readonly openPanel: (panelId: string) => void;
  /** Puts text into the chat composer; false when there is none on screen. */
  readonly insertIntoComposer: (text: string) => Promise<boolean>;
  /** The open conversation, if any. */
  readonly conversation: () => { readonly id: string; readonly title: string } | null;
}

/** The host's handle on a running plugin. Rejects `not_declared`, `stopped`, `timeout` or `failed`. */
export interface PluginConnection {
  readonly invoke: (point: PluginInvocationPoint, id: string, payload: unknown) => Promise<unknown>;
}

/**
 * PluginFrame — one plugin running in the apps sandbox (SandboxFrame): the plugin runtime (`window.plugin`) and the
 * plugin's bundle, talking to the app only through the plugin bridge. Every request is checked against the manifest's
 * permissions before a handler runs; every invocation the host makes must be a declared contribution, and its payload
 * is stripped of what the plugin may not read (a message's text without `messages.read`). With `view` it draws one
 * of its declared panels or settings sections, themed with the page's tokens; without, it runs out of sight and only
 * answers invocations.
 *
 * Use when: running an installed (or dev-loaded) plugin; src/app/plugins does it for the app.
 * Don't use when: a code app (AppCodeFrame), trusted content (library components).
 */
export interface PluginFrameProps {
  readonly manifest: import('./contract/app-contract.generated.ts').PluginManifest;
  /** The plugin's bundle (one script). */
  readonly source: string;
  readonly handlers: PluginBridgeHandlers;
  /** Names the frame (the plugin's name, or its panel's title). */
  readonly title: CopyText;
  /** A declared view to draw. Absent: headless. */
  readonly view?: { readonly kind: 'panel' | 'settings'; readonly id: string };
  readonly runtimeUrl?: string | null;
  /** The plugin is running (a connection), or stopped (null). */
  readonly onConnect?: (connection: PluginConnection | null) => void;
  readonly onError?: (reason: SandboxFailure) => void;
}

// @gen:props:feedback

/* ───────────────────────────── forms ───────────────────────────── */

interface FieldBase {
  readonly label: CopyText;
  readonly hideLabel?: boolean;
  readonly description?: CopyText;
  readonly error?: CopyText;
  readonly disabled?: boolean;
  readonly required?: boolean;
  readonly id?: string;
}

export interface TextAreaProps extends FieldBase {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly placeholder?: CopyText;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  readonly onCompositionStart?: () => void;
  readonly onCompositionEnd?: () => void;
  readonly enterKeyHint?: 'enter' | 'send';
  readonly rows?: number;
  /** Auto-grow cap (token name); beyond it the field scrolls. */
  readonly maxHeight?: 'composer';
  /** Code or data (JSON) in the monospace face, without spell checking. */
  readonly mono?: boolean;
  readonly 'aria-keyshortcuts'?: string;
  /** A suggestion list the field drives while it is open (MentionSuggest, through `useMentionSuggest()`). */
  readonly 'aria-controls'?: string;
  readonly 'aria-activedescendant'?: string;
  readonly 'aria-autocomplete'?: 'list';
  readonly ref?: Ref<HTMLTextAreaElement>;
}

/**
 * The composer's message field: a pill (raised fill, hairline edge, soft shadow) holding the text and, inside at
 * its inline end, the controls that act on it (`actions`: e.g. an IconButton, then the ComposerAction). It grows
 * with its text up to the composer max height and becomes a rounded card once the text wraps past one line.
 * The label is visually hidden (the placeholder and the field's place say what it is) but names the textbox.
 */
/**
 * A composer's outline colour: which harness answers the chat, at a glance (2026-12-20: `ember` orange Claude Code,
 * `moss` green Codex, `sky` blue OpenCode; none: this app's own agent, the plain outline). Coloured by the kit's tokens.
 */
export type ComposerAccent = 'ember' | 'moss' | 'sky';

export interface ComposerFieldProps extends Pick<
  TextAreaProps,
  | 'label'
  | 'value'
  | 'onChange'
  | 'placeholder'
  | 'onKeyDown'
  | 'onCompositionStart'
  | 'onCompositionEnd'
  | 'enterKeyHint'
  | 'disabled'
  | 'id'
  | 'aria-keyshortcuts'
  | 'aria-controls'
  | 'aria-activedescendant'
  | 'aria-autocomplete'
  | 'ref'
> {
  /** Controls inside the field at its inline end, in reading order. */
  readonly actions?: ReactNode;
  /**
   * One control inside the field at its inline start, before the text (the composer's Add menu, A2.40). It stays by
   * the last line once the field is a card.
   */
  readonly leading?: ReactNode;
  /**
   * A rich editor in place of the plain text (a RichTextEditor in its `composer` variant: `chat.richComposer`). The
   * pill, its shape and the controls stay; the text props (`value`, `onChange`, the keys and ARIA) are then the
   * editor's own business and not used here.
   */
  readonly editor?: ReactNode;
  /** Its outline colour (`ComposerAccent`), kept while it has focus; absent: the plain outline. */
  readonly accent?: ComposerAccent;
}

export interface TextFieldProps extends FieldBase {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly type?: 'text' | 'search' | 'email' | 'url';
  readonly placeholder?: CopyText;
  /**
   * What browsers and password managers may fill in: `username` for the email of a sign-in form (it pairs with the
   * PasswordField), `email`, `name`; `off` for a field that is not about the user. `username webauthn` also offers
   * the browser's saved passkeys in the field's autofill (passkey sign-in's conditional UI). Default: the browser
   * decides.
   */
  readonly autoComplete?: 'username' | 'username webauthn' | 'email' | 'name' | 'off';
  readonly ref?: Ref<HTMLInputElement>;
}

export interface SelectOption<V extends string> {
  readonly value: V;
  readonly label: CopyText;
  /** Options with the same group, next to each other, are listed under its heading (an `<optgroup>`). */
  readonly group?: CopyText;
}
export interface SelectProps<V extends string> extends FieldBase {
  readonly value: V;
  readonly options: readonly SelectOption<V>[];
  readonly onChange: (value: V) => void;
}

export interface CheckboxProps extends FieldBase {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  /**
   * `hideLabel`: only where headers name the box visibly (a cell of a PermissionMatrix): the label stays its
   * accessible name. Everywhere else the label shows beside the box.
   */
  readonly hideLabel?: boolean;
  /** Some but not all of what it stands for is checked ("select all" over a partial selection): `aria-checked="mixed"`. */
  readonly indeterminate?: boolean;
}

export interface SwitchProps extends Omit<FieldBase, 'hideLabel'> {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}

export interface SegmentedOption<V extends string> {
  readonly value: V;
  readonly label: CopyText;
  readonly icon?: IconName;
}
export interface SegmentedControlProps<V extends string> {
  readonly label: CopyText;
  readonly value: V;
  readonly options: readonly SegmentedOption<V>[];
  readonly onChange: (value: V) => void;
}

export interface TabSpec<V extends string> {
  readonly value: V;
  readonly label: CopyText;
  readonly panel: ReactNode;
  /** A decorative icon before the label. */
  readonly icon?: IconName;
  /** A count after the label (a CountBadge, read with the tab's name: "Updates, 3 unread"). Nothing for 0. */
  readonly badge?: number;
  /** The count in words (default the catalog's "{count} unread"). */
  readonly badgeLabel?: CopyText;
}
export interface TabsProps<V extends string> {
  readonly label: CopyText;
  readonly value: V;
  readonly tabs: readonly TabSpec<V>[];
  readonly onChange: (value: V) => void;
  /** The tabs grow in a flex column and the panel takes the rest (a list that scrolls itself). Default false. */
  readonly fill?: boolean;
}

/**
 * One choice of a RadioGroup.
 */
export interface RadioOption<V extends string> {
  readonly value: V;
  readonly label: CopyText;
  /** A line under the label, read with the option. */
  readonly description?: CopyText;
  readonly disabled?: boolean;
}

/**
 * RadioGroup — pick exactly one of a short list, every option visible with its label (and an optional line of help).
 * Arrow keys move and select within the group; Tab leaves it (WAI-ARIA radio group). `label` names the group.
 *
 * Use when: one answer from two to about six options that each need words (or a description) to be understood.
 * Don't use when: a compact switch between views or modes (SegmentedControl); many options (Select or Combobox);
 * several answers (Checkbox per option); on/off (Switch).
 */
export interface RadioGroupProps<V extends string> extends FieldBase {
  /** The selected option, or null before the user has chosen. */
  readonly value: V | null;
  readonly options: readonly RadioOption<V>[];
  readonly onChange: (value: V) => void;
  /** `vertical` (default) stacks the options; `horizontal` puts short ones in a row that wraps. */
  readonly orientation?: 'vertical' | 'horizontal';
}

/** One thumb's value, or a `[start, end]` pair for a range. */
export type SliderValue = number | readonly [number, number];

/**
 * Slider — choose a number (or a range, with two thumbs) by dragging along a track, with the value written beside
 * the label in the catalog's locale (`format`: a percent, an amount). Arrow keys step, Page Up/Down take large
 * steps, Home/End jump to the ends (WAI-ARIA slider).
 *
 * Use when: the exact number matters less than its place between a minimum and a maximum (volume, a price range).
 * Don't use when: the user needs to type an exact figure (NumberField); a handful of named levels
 * (SegmentedControl or RadioGroup).
 */
export interface SliderProps<V extends SliderValue> extends Omit<FieldBase, 'required'> {
  readonly value: V;
  readonly onChange: (value: V) => void;
  /** Fires once when a drag or key press ends (save then, not on every step). */
  readonly onCommit?: (value: V) => void;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  /** Page Up/Page Down and Shift+arrow step; defaults to a tenth of the range. */
  readonly largeStep?: number;
  /** How the value is written (and announced); a number by default. `percent` reads 0.4 as 40%. */
  readonly format?: NumberFieldFormat;
}

/** How a NumberField or Slider writes its number: plain, as a percent (0.4 = 40%) or an amount of a currency. */
export type NumberFieldFormat = Extract<ValueFormat, { readonly kind: 'number' | 'percent' | 'currency' }>;

/**
 * NumberField — type an exact number, or step it with the − and + buttons, the arrow keys (Shift for large steps)
 * or Page Up/Down. It reads and writes the catalog's locale (grouping, decimal mark, percent, currency) and keeps
 * the value between `min` and `max` (WAI-ARIA spinbutton).
 *
 * Use when: a quantity, an amount or a count the user knows exactly.
 * Don't use when: the number is an identifier that is never counted (a code, a phone number: TextField or
 * OtpField); a rough position in a range (Slider).
 */
export interface NumberFieldProps extends FieldBase {
  /** null while the field is empty. */
  readonly value: number | null;
  readonly onChange: (value: number | null) => void;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly largeStep?: number;
  readonly format?: NumberFieldFormat;
  readonly placeholder?: CopyText;
}

/** One option of a Combobox. */
export interface ComboboxOption {
  /** Stable id, what the Combobox's value holds. */
  readonly value: string;
  /** Data (a person's name from the server) or copy: rendered as given. */
  readonly label: string;
  /** A quieter second line (a role, an email). */
  readonly detail?: string;
  readonly disabled?: boolean;
}

interface ComboboxBase extends FieldBase {
  /**
   * The options to offer. Static: every option, and the Combobox filters them as the user types. Async (with
   * `onQueryChange`): the current results, already filtered by the caller.
   */
  readonly options: readonly ComboboxOption[];
  /**
   * Async search: called with the typed text; load matching options and pass them as `options`. The Combobox then
   * shows `options` as given (no filtering of its own) and keeps the chosen ones even when a new search drops them.
   */
  readonly onQueryChange?: (query: string) => void;
  /** Results are loading: the list says so (`loadingLabel`) and is marked busy. */
  readonly loading?: boolean;
  /** The list's text when nothing matches ("No people match"). Defaults to a generic "No matches". */
  readonly emptyLabel?: CopyText;
  readonly loadingLabel?: CopyText;
  readonly placeholder?: CopyText;
  /** The text field (e.g. a dialog's `initialFocus`). */
  readonly ref?: Ref<HTMLInputElement>;
}

/**
 * Combobox — a text field that suggests options as the user types, from a static list or an async search, with
 * an empty result and a loading state. `multiple` keeps several choices as removable chips inside the field
 * (Backspace removes the last one). Arrow keys move through the list, Enter picks, Escape closes (WAI-ARIA
 * combobox with a listbox popup).
 *
 * Use when: choosing from many options (more than a Select comfortably holds), or from a remote directory.
 * Don't use when: a few fixed options (Select, RadioGroup); free text the user invents (TagInput, TextField).
 */
export type ComboboxProps = ComboboxBase &
  (
    | {
        readonly multiple?: false;
        readonly value: string | null;
        readonly onChange: (value: string | null) => void;
      }
    | {
        readonly multiple: true;
        readonly value: readonly string[];
        readonly onChange: (value: readonly string[]) => void;
        /**
         * Closes the list after each pick (default: it stays open to pick more, unless the pick ended a search). For a
         * list that would cover what follows it (a dialog's form on a phone): the pick shows as a chip, and the field
         * opens the list again for the next one.
         */
        readonly closeOnPick?: boolean;
      }
  );

/**
 * Chip — a compact pill holding one value (a tag, a filter, a recipient), removable with its own × button when
 * `onRemove` is set.
 *
 * Use when: showing a set of short values the user has chosen or can remove one by one.
 * Don't use when: a status or a count (Badge or StatusIndicator); an action (Button); a toggle (IconButton with
 * `pressed`, SegmentedControl).
 */
export interface ChipProps {
  /** Data (a tag the user typed) or copy: rendered as given. */
  readonly label: string;
  readonly icon?: IconName;
  /** Shows the remove button; called when it is pressed. */
  readonly onRemove?: () => void;
  /** Name of the remove button; defaults to "Remove {label}". */
  readonly removeLabel?: CopyText;
  readonly disabled?: boolean;
  /** Why the value is not acceptable (an address that is not one): an error edge and icon, read after the label. */
  readonly invalid?: CopyText;
  /** A quieter line read and shown as the chip's tooltip-free detail (an address behind a name); data. */
  readonly detail?: string;
}

/**
 * TagInput — a field that collects short free-text values as removable chips: Enter or a comma adds what was
 * typed, Backspace in the empty field removes the last chip, and every chip's × removes it. Duplicates are
 * ignored. Adding and removing are announced.
 *
 * Use when: the user invents the values (labels, keywords, email addresses).
 * Don't use when: the values come from a known list (Combobox with `multiple`); one value (TextField).
 */
export interface TagInputProps extends FieldBase {
  readonly value: readonly string[];
  readonly onChange: (value: readonly string[]) => void;
  readonly placeholder?: CopyText;
  /** At most this many; the field stops accepting more and says so. */
  readonly max?: number;
  /**
   * Splits typed or pasted text into values (default: at commas). The last part is what is still being typed: it
   * stays in the input until Enter or the next separator.
   */
  readonly split?: (text: string) => readonly string[];
  /** Checks a value: a reason marks its chip invalid (it stays, so the user can fix it); null when it is fine. */
  readonly validate?: (value: string) => CopyText | null;
  /** What a chip shows for a value (default the value itself); `detail` adds a quieter line (an address). */
  readonly formatValue?: (value: string) => { readonly label: string; readonly detail?: string };
  /**
   * Values to suggest for what is being typed (a contact directory, already filtered for `onQueryChange`'s text):
   * a list under the field (the field keeps focus; Up/Down, Enter or Tab picks, Escape closes). Picking one adds
   * its `value`.
   */
  readonly suggestions?: readonly ComboboxOption[];
  /** Called with the text being typed (load matching `suggestions`). */
  readonly onQueryChange?: (query: string) => void;
  readonly suggestionsLoading?: boolean;
  /** Names the suggestion list (default "Suggestions"). */
  readonly suggestionsLabel?: CopyText;
}

/**
 * PasswordField — a password input with a show/hide toggle at its inline end (a toggle button: its name stays
 * "Show password" and its pressed state says whether the text is visible).
 *
 * Use when: entering or creating a password or another secret the user may want to check.
 * Don't use when: a one-time code (OtpField); anything that is not secret (TextField).
 */
export interface PasswordFieldProps extends FieldBase {
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** `current-password` (sign in, the default) or `new-password` (sign up, change), for password managers. */
  readonly autoComplete?: 'current-password' | 'new-password';
  readonly placeholder?: CopyText;
}

/**
 * OtpField — a one-time code in `length` single-character boxes: typing moves on, Backspace moves back, a pasted
 * or autofilled code (`autocomplete="one-time-code"`) fills every box. `onComplete` fires when the last box fills.
 *
 * Use when: a verification or recovery code of a fixed length.
 * Don't use when: a password (PasswordField); a code of no fixed length (TextField).
 */
export interface OtpFieldProps extends FieldBase {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onComplete?: (value: string) => void;
  /** Number of characters; defaults to 6. */
  readonly length?: number;
  /** `numeric` (default) accepts digits; `alphanumeric` letters and digits (backup codes). */
  readonly characters?: 'numeric' | 'alphanumeric';
}

/**
 * FileDropzone — a drop target and a "Choose files" button for picking files. It checks each file against
 * `accept` and `maxSize`, emits the accepted ones as File[] (it never uploads), shows why any were refused, and
 * announces the result.
 *
 * Use when: the user attaches or imports files.
 * Don't use when: a single image that should preview in place (planned); pasting text (TextArea).
 */
export interface FileDropzoneProps extends Omit<FieldBase, 'hideLabel'> {
  /** Called with the accepted files of each pick or drop. */
  readonly onFiles: (files: readonly File[]) => void;
  /** MIME types (`image/png`, `image/*`) or extensions (`.pdf`); any file when omitted. */
  readonly accept?: readonly string[];
  /** Largest accepted file, in bytes. */
  readonly maxSize?: number;
  /** Several files per pick (default true). */
  readonly multiple?: boolean;
}

/** A calendar date as ISO 8601 `YYYY-MM-DD`: no time, no time zone. What the date components hold and emit. */
export type IsoDate = string;

/** A time of day as `HH:mm` on the 24-hour clock. */
export type IsoTime = string;

/** A span of dates; either end is null until chosen. */
export interface DateRange {
  readonly start: IsoDate | null;
  readonly end: IsoDate | null;
}

/** Limits shared by every date component. */
interface DateLimits {
  /** Earliest selectable date. */
  readonly min?: IsoDate;
  /** Latest selectable date. */
  readonly max?: IsoDate;
  /** Dates that cannot be picked (weekends, booked days); they stay visible and focusable but are marked. */
  readonly isDateDisabled?: (date: IsoDate) => boolean;
  /** The date marked as today; defaults to the user's current date (pass it for stable screenshots and tests). */
  readonly today?: IsoDate;
}

interface CalendarBase extends DateLimits {
  /** Name of the month grid ("Departure date"). */
  readonly label: CopyText;
  /** The month shown first when nothing is selected; defaults to the month of `today`. */
  readonly defaultMonth?: IsoDate;
}

/**
 * Calendar — a month grid for picking a date or a range. The week starts on the locale's first day; today is
 * marked; dates outside `min`/`max` or refused by `isDateDisabled` cannot be picked. Keyboard (WAI-ARIA date
 * picker grid): arrows move by day and week, Home/End to the week's ends, Page Up/Down by month (Shift: by year),
 * Enter or Space picks. In `range` mode the first pick starts a range and the second ends it.
 *
 * Use when: the date is best chosen by seeing it among its neighbours (bookings, schedules), inline on a page or
 * inside DatePicker/DateRangePicker.
 * Don't use when: a date the user knows by heart, like a birthday (DatePicker, whose field takes typing).
 */
export type CalendarProps = CalendarBase &
  (
    | {
        readonly mode?: 'single';
        readonly value: IsoDate | null;
        readonly onChange: (date: IsoDate) => void;
      }
    | {
        readonly mode: 'range';
        readonly value: DateRange;
        readonly onChange: (range: DateRange) => void;
      }
  );

/**
 * DatePicker — a date field that takes typing in the locale's forms ("10/14/2026", "Oct 14, 2026", ISO) and has a
 * calendar button opening a Calendar in a popover. The text is rewritten in the locale's medium form when the
 * field loses focus; text that is not a date, or a date outside the limits, shows an error.
 *
 * Use when: one date in a form.
 * Don't use when: a span of dates (DateRangePicker); a calendar that stays on screen (Calendar).
 */
export interface DatePickerProps extends FieldBase, DateLimits {
  readonly value: IsoDate | null;
  readonly onChange: (date: IsoDate | null) => void;
}

/**
 * TimeField — a time-of-day field that takes typing ("14:30", "2:30 pm", "9") and writes the time the locale's way
 * when it loses focus. ArrowUp/ArrowDown step it by `step` minutes.
 *
 * Use when: a time of day in a form (a reminder, an event start).
 * Don't use when: a duration (NumberField with a unit in the label); a date and a time (DatePicker beside it).
 */
export interface TimeFieldProps extends FieldBase {
  readonly value: IsoTime | null;
  readonly onChange: (time: IsoTime | null) => void;
  /** Minutes per ArrowUp/ArrowDown; defaults to 15. */
  readonly step?: number;
}

/**
 * DateRangePicker — a start and an end date field under one label, with one calendar button opening a range
 * Calendar (first pick: start, second: end). Each field takes typing like DatePicker.
 *
 * Use when: a span of dates (a trip, a report period).
 * Don't use when: two unrelated dates (two DatePickers).
 */
export interface DateRangePickerProps extends FieldBase, DateLimits {
  readonly value: DateRange;
  readonly onChange: (range: DateRange) => void;
  /** Names of the two fields; default "Start date" and "End date". */
  readonly startLabel?: CopyText;
  readonly endLabel?: CopyText;
}

/** A field's validation message for an ErrorSummary: the field's `id` and the same text as its `error`. */
export interface FormFieldError {
  readonly fieldId: string;
  readonly message: CopyText;
}

/**
 * Form — the library's `<form>`: it stops the browser's own validation bubbles, calls `onSubmit` and, when the
 * submit leaves `errors`, shows an ErrorSummary above the fields and moves focus to it.
 *
 * The form pattern (validate on submit):
 *  1. Give every field an `id` and render its message through the field's own `error` prop (TextField, Select,
 *     RadioGroup, DatePicker…): FieldBase links it to the control with `aria-describedby` and `aria-invalid`.
 *  2. In `onSubmit`, validate and set `errors` to one FormFieldError per invalid field, in the fields' order,
 *     with the same message as the field's `error`.
 *  3. The summary lists them as links; each moves focus to its field. Clear a field's error once it is fixed.
 *
 * Use when: a form with more than one field, or any form that validates on submit.
 * Don't use when: a single control that applies at once (Switch, a settings row).
 */
export interface FormProps {
  readonly children: ReactNode;
  readonly onSubmit: () => void;
  /** The current validation errors; the summary shows when this is not empty. */
  readonly errors?: readonly FormFieldError[];
  /** The summary's heading; defaults to "There is a problem". */
  readonly errorTitle?: CopyText;
  /** Names the form (it then is a `form` landmark). */
  readonly label?: CopyText;
  readonly id?: string;
  /** The ErrorSummary's heading level: 2 under a page h1 (default), 3 inside a dialog. */
  readonly summaryHeadingLevel?: 2 | 3;
}

/**
 * ErrorSummary — the list of a form's errors after a submit: a heading and one link per invalid field that moves
 * focus to it. Form renders and focuses it; use it alone only for a form that is not a Form.
 *
 * Use when: inside Form (automatic), or above a hand-built form after a failed submit.
 * Don't use when: one field's error (its `error` prop); an error from the server that is not about a field
 * (Callout with `tone="danger"`, or a toast).
 */
export interface ErrorSummaryProps {
  readonly errors: readonly FormFieldError[];
  readonly title?: CopyText;
  /** 2 under a page h1 (default); 3 inside a dialog. */
  readonly headingLevel?: 2 | 3;
  /** Focus target after a failed submit (the summary is focusable programmatically, never by Tab). */
  readonly ref?: Ref<HTMLDivElement>;
}

/**
 * ColorField — choose an exact colour with the platform's own colour picker: a swatch that opens it, with the hex
 * value written beside it. Label, description and error are wired like every field. The value is an opaque sRGB
 * `#rrggbb` (the native picker has no transparency).
 *
 * Use when: someone picks a precise colour (the dev gallery's tuning panel; a theme or label colour setting).
 * Don't use when: choosing among a few named colours or tones (RadioGroup or SegmentedControl, with words); a colour
 * with transparency or a CSS colour expression (TextField).
 */
export interface ColorFieldProps extends FieldBase {
  /** `#rrggbb` (or `#rgb`); anything else shows as black, like the native control. */
  readonly value: string;
  /** Lowercase `#rrggbb`, as the user picks (most engines report every change while the picker is open). */
  readonly onChange: (value: string) => void;
}

/** Which view a DocumentEditor shows: the markdown source, the source beside its preview, or the preview. */
export type DocumentEditorMode = 'edit' | 'split' | 'preview';

/**
 * What a DocumentEditor's status line says about saving: `idle` nothing (untouched), `unsaved` there are edits to
 * save by hand, `saving` "Saving…", `saved` "Saved", `offline` "Offline — changes kept", `error` "Couldn’t save"
 * (with Retry when `onRetrySave` is given).
 */
export type DocumentSaveState = 'idle' | 'unsaved' | 'saving' | 'saved' | 'offline' | 'error';

/**
 * DocumentEditor — a markdown editor: the source in a plain text field with a formatting Toolbar (bold, italic,
 * strikethrough, heading, lists, quote, code, link; each wraps or prefixes the selection, with Mod+B-style
 * shortcuts exposed as `aria-keyshortcuts` and announced), Edit / Split / Preview views (a SplitPane on medium and
 * expanded; Edit and Preview tabs on compact), a word and character count, and a save status line.
 *
 * It knows nothing about features, the API or markdown rendering. Props:
 *  - `value` / `onChange`: the markdown source (controlled).
 *  - `renderPreview(markdown)`: draws the preview (the app passes its markdown pipeline). Omit it for an editor
 *    with no Preview or Split view.
 *  - `saveState` / `onRetrySave`: the status line; omit `saveState` for none. `actions` adds controls at its end
 *    (an explicit Save button when the host does not autosave).
 *  - `readOnly`: the source can be read and selected but not changed; no toolbar, no shortcuts.
 *  - `toolbar={false}`: no formatting toolbar (the shortcuts still work).
 *  - `mode` / `defaultMode` / `onModeChange`: the view, controlled or not (default `edit`).
 *
 * It fills its container's height: give it a bounded one (a flex child with a minimum size) for Split view.
 *
 * Use when: someone writes or reads longer markdown text: a document, a note, a canvas beside a chat.
 * Don't use when: a message to send (ComposerField), a short multi-line answer in a form (TextArea), or showing
 * finished markdown without editing it (render it directly).
 */
export interface DocumentEditorProps {
  /** Names the editor and its source field ("Document body"). */
  readonly label: CopyText;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Draws the preview of the current source. Without it there is only the source. */
  readonly renderPreview?: (markdown: string) => ReactNode;
  /** Controlled view. On compact, `split` shows the source (there is no room for both). */
  readonly mode?: DocumentEditorMode;
  /** Starting view when uncontrolled (default `edit`). */
  readonly defaultMode?: DocumentEditorMode;
  readonly onModeChange?: (mode: DocumentEditorMode) => void;
  /** The save status shown in the status line; omit for none. */
  readonly saveState?: DocumentSaveState;
  /** Shows a Retry button beside "Couldn’t save". */
  readonly onRetrySave?: () => void;
  readonly readOnly?: boolean;
  /** The formatting toolbar (default true; never shown when `readOnly`). */
  readonly toolbar?: boolean;
  /** Controls at the status line's end (a Save button). */
  readonly actions?: ReactNode;
  /** Shown in the empty source field. */
  readonly placeholder?: CopyText;
  /** The source field (to focus it, or read its selection). */
  readonly ref?: Ref<HTMLTextAreaElement>;
}

/** Whether an assistant may use a tool: without asking, after asking, or never. */
export type PermissionValue = 'allow' | 'ask' | 'deny';

/**
 * PermissionControl — Allow / Ask / Never for one tool or action: a SegmentedControl with the catalog's words.
 *
 * Use when: a per-tool permission (ToolPermissionList uses it).
 * Don't use when: on/off (Switch) or a choice that needs descriptions (RadioGroup).
 */
export interface PermissionControlProps {
  readonly value: PermissionValue;
  readonly onChange: (value: PermissionValue) => void;
  /** Names the group ("Permission for Search issues"). */
  readonly label: CopyText;
  /** While true, a pick is ignored (a change is being saved). */
  readonly disabled?: boolean;
  /** Other words for the options. */
  readonly labels?: Partial<Record<PermissionValue, CopyText>>;
}

/** One switch of a ToggleGroupList. */
export interface ToggleItem {
  readonly id: string;
  readonly label: CopyText | string;
  readonly description?: CopyText | string;
  readonly checked: boolean;
  readonly disabled?: boolean;
}

export interface ToggleGroupSpec {
  readonly id: string;
  readonly title: CopyText;
  readonly items: readonly ToggleItem[];
  /** Shown when the group has no item. */
  readonly empty?: CopyText;
}

/**
 * ToggleGroupList — groups of on/off switches under headings: what one conversation may use (memory, connectors,
 * knowledge bases). Each switch applies at once.
 *
 * Use when: a short popover or panel of sources to switch on or off.
 * Don't use when: settings in the settings dialog (SettingsSection with SettingRow), a three-way permission
 * (PermissionControl), or picking several items in a form (Checkbox).
 */
export interface ToggleGroupListProps {
  readonly groups: readonly ToggleGroupSpec[];
  readonly onToggle: (groupId: string, itemId: string, checked: boolean) => void;
  /** Default 3. */
  readonly headingLevel?: 3 | 4;
}

/** One language of a `LocalePicker`: its id and its name, written in that language (copy: an endonym). */
export interface LocaleOption<V extends string> {
  readonly value: V;
  readonly label: CopyText;
}

/**
 * LocalePicker — the language choice: a Select of the languages (each named in its own language), "System
 * default" first, with a description that says what changing it does (the app reloads in the new language).
 *
 * Use when: the language setting (settings, onboarding).
 * Don't use when: other one-of-many choices (use `Select` or `RadioGroup`).
 */
export interface LocalePickerProps<V extends string> {
  readonly label: CopyText;
  readonly description?: CopyText;
  readonly value: V;
  readonly options: readonly LocaleOption<V>[];
  readonly onChange: (value: V) => void;
  readonly disabled?: boolean;
}

/**
 * ReviewPrompt — a request to review someone's work, answered in place: its title and description, Approve, and
 * Request changes, which opens a note field ("What should change?") that must not be empty; then Send. The pending
 * decision's button shows its loading state.
 *
 * Use when: an agent or a teammate asks for review (a delegated task, a draft, a change).
 * Don't use when: a yes/no confirmation of the user's own action (ConfirmDialog), a comment without a decision
 * (CommentComposer).
 */
export interface ReviewPromptProps {
  readonly title: CopyText;
  readonly description?: CopyText;
  readonly onApprove: () => void;
  /** With the note the user wrote (trimmed, never empty). */
  readonly onRequestChanges: (note: string) => void;
  readonly pending?: 'approve' | 'request_changes' | null;
  readonly disabled?: boolean;
  /** Defaults from the catalog (ui.work.review.*). */
  readonly approveLabel?: CopyText;
  readonly requestChangesLabel?: CopyText;
  readonly noteLabel?: CopyText;
}

/** A file picked for a comment, while it uploads or once it has (an AttachmentChip). */
export interface ComposerFileData extends Omit<AttachmentChipProps, 'onRemove' | 'onRetry'> {
  readonly id: string;
}

/**
 * CommentComposer — writing a comment: a growing text field, Send (Mod+Enter sends too), and, with `files`, an
 * Attach toggle that shows a FileDropzone and the picked files as AttachmentChips (progress, retry, remove).
 *
 * Use when: adding a comment to a task, a document, a record.
 * Don't use when: a chat message (ComposerField), a long document (DocumentEditor), a review decision (ReviewPrompt).
 */
export interface CommentComposerProps {
  readonly label: CopyText;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onSubmit: () => void;
  readonly placeholder?: CopyText;
  /** Default the catalog's "Comment". */
  readonly submitLabel?: CopyText;
  readonly pending?: boolean;
  readonly disabled?: boolean;
  readonly files?: {
    readonly items: readonly ComposerFileData[];
    readonly onAdd: (files: readonly File[]) => void;
    readonly onRemove: (id: string) => void;
    readonly onRetry?: (id: string) => void;
    readonly accept?: readonly string[];
    readonly maxSize?: number;
  };
}

/** What an InviteForm submits. */
export interface InviteSubmission {
  readonly emails: readonly string[];
  readonly roleId: string;
}

/**
 * InviteForm — invite people by email: the addresses as chips (TagInput: Enter, comma or paste several), the role
 * they will get (Select), and Send invitations. Validates on submit with the form pattern (each malformed address is
 * named), then hands the list over; `error` shows the server's answer as a Callout.
 *
 * Use when: inviting people to an organisation, a team, a project.
 * Don't use when: sharing a link (ShareDialog), adding existing members (Combobox `multiple`).
 */
export interface InviteFormProps {
  readonly roles: readonly SelectOption<string>[];
  readonly defaultRoleId: string;
  readonly onSubmit: (invite: InviteSubmission) => void;
  readonly pending?: boolean;
  /** At most this many addresses at once (default 50). */
  readonly max?: number;
  readonly error?: CopyText | null;
  /** Shown under the form after a send ("Invited 2 people"). */
  readonly result?: CopyText | null;
}

/** One control of a FilterBar. */
export type FilterSpec =
  | {
      readonly kind: 'search';
      readonly id: string;
      readonly label: CopyText;
      readonly placeholder?: CopyText;
      readonly value: string;
      readonly onChange: (value: string) => void;
    }
  | {
      readonly kind: 'select';
      readonly id: string;
      readonly label: CopyText;
      readonly options: readonly SelectOption<string>[];
      readonly value: string;
      readonly onChange: (value: string) => void;
    }
  | {
      /** A few mutually exclusive views of the list ("All", "Installed"): a SegmentedControl. */
      readonly kind: 'segmented';
      readonly id: string;
      readonly label: CopyText;
      readonly options: readonly SegmentedOption<string>[];
      readonly value: string;
      readonly onChange: (value: string) => void;
    }
  | {
      readonly kind: 'dateRange';
      readonly id: string;
      readonly label: CopyText;
      readonly value: DateRange;
      readonly onChange: (value: DateRange) => void;
    }
  | {
      /** Two NumberFields, "{label} from" and "{label} to" (an amount, a size); `null` ends are open. */
      readonly kind: 'numberRange';
      readonly id: string;
      readonly label: CopyText;
      readonly value: NumberRange;
      readonly onChange: (value: NumberRange) => void;
      readonly format?: NumberFieldFormat;
      readonly step?: number;
    };

/** A range of numbers with open ends (`null`), as a FilterBar's `numberRange` filter holds it. */
export interface NumberRange {
  readonly min: number | null;
  readonly max: number | null;
}

/**
 * FilterBar — the filters above a list or table, built from a list of `FilterSpec`s (search, select, segmented
 * choice, date range) in a wrapping row, a named group, with an optional Clear filters button, actions at its end
 * (Export, Submit yours) and a polite count of what is shown ("6 integrations").
 *
 * Use when: filtering a log, a table, a collection; a browsable directory or reference with search and a filter.
 * Don't use when: one search field on its own (TextField `type="search"`), a view switch (SegmentedControl).
 */
export interface FilterBarProps {
  /** Names the group ("Filter the audit log"). */
  readonly label: CopyText;
  readonly filters: readonly FilterSpec[];
  readonly onClear?: () => void;
  readonly clearLabel?: CopyText;
  readonly actions?: ReactNode;
  /** What is shown now ("6 integrations"): a quiet line under the filters, announced politely as it changes. */
  readonly summary?: CopyText;
}

/**
 * CopyField — a value to copy (a link, a code, a key): a labelled read-only field holding it (it selects its text on
 * focus) and a Copy button that writes it to the clipboard through the platform host, says "Copied" for a moment and
 * announces it. The library's one copy behaviour, shared with CopyButton, CodeBlock and MessageActions.
 *
 * Use when: a share link, an invite link, an API key shown once.
 * Don't use when: one short value shown in a sentence or a table cell (CopyButton beside it), copying a message or
 * a code block (MessageActions, CodeBlock), editable text (TextField).
 */
export interface CopyFieldProps {
  readonly label: CopyText;
  /** Data. */
  readonly value: string;
  readonly hideLabel?: boolean;
  readonly description?: CopyText;
  /** The button's word (default "Copy"). */
  readonly copyLabel?: CopyText;
  /** Announced after a copy (default "Copied"): say what was copied ("Link copied"). */
  readonly copiedMessage?: CopyText;
}

/**
 * PromptComposer — write a prompt and send it to be generated: a TextArea, an options slot under it (Selects: how
 * many, which shape) and the submit Button (Mod+Enter too). `pending` keeps focus on the busy button.
 *
 * Use when: a generation prompt (images, a document) outside the chat.
 * Don't use when: a chat message (ComposerField) or a form field (TextArea in a Form).
 */
export interface PromptComposerProps {
  readonly label: CopyText;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly placeholder?: CopyText;
  readonly submitLabel: CopyText;
  readonly submitIcon?: IconName;
  readonly onSubmit: () => void;
  readonly pending?: boolean;
  readonly options?: ReactNode;
  /** A message at the field ("Describe the picture first"). */
  readonly error?: CopyText;
  readonly id?: string;
}

/**
 * HelpSearch — the help center's search: a search field and, while it holds a query, the matching articles as a
 * HelpArticleList, a polite live count ("3 articles") and a "nothing matches" line. Matching is the caller's
 * (`results` for `query`: local files or a server), so the field only reports what is typed.
 *
 * Use when: searching help articles (the help center, a support page).
 * Don't use when: searching the app's own records (the command palette, a FilterBar).
 */
export interface HelpSearchProps {
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  /** The matches for `query`, best first (ignored while the query is blank). */
  readonly results: readonly HelpArticleSummary[];
  readonly onOpen: (id: string) => void;
  /** The field's label (default: the catalog's "Search help"). */
  readonly label?: CopyText;
  /** Results for the latest query are on the way (a server search): the count waits. */
  readonly busy?: boolean;
  readonly ref?: Ref<HTMLInputElement>;
}

/** One kind of feedback FeedbackForm offers (a bug, an idea…). */
export interface FeedbackCategoryOption<V extends string> {
  readonly value: V;
  readonly label: CopyText;
  readonly description?: CopyText;
}

/** What FeedbackForm holds; the caller owns it (controlled). */
export interface FeedbackFormValue<V extends string> {
  readonly category: V | null;
  readonly message: string;
  readonly includeDiagnostics: boolean;
}

/**
 * FeedbackForm — Send feedback: what kind it is (a radio group from `categories`), the message, an optional
 * attachment slot (a screenshot uploader: the caller's), and "Include diagnostics" — a switch that shows exactly what
 * would be sent (`diagnostics`, a DiagnosticsPreview) while it is on. Validates on submit (the form pattern: a kind and
 * a message are required) and calls `onSubmit` only when both are there; the caller sends.
 *
 * Use when: asking people what they think or what went wrong (a feedback dialog, a support page).
 * Don't use when: rating one reply (FeedbackButtons), a settings form (SettingRow), reporting content (a report flow).
 */
export interface FeedbackFormProps<V extends string> {
  readonly value: FeedbackFormValue<V>;
  readonly onChange: (value: FeedbackFormValue<V>) => void;
  readonly categories: readonly FeedbackCategoryOption<V>[];
  readonly onSubmit: () => void;
  /** Below the message: the screenshot uploader. */
  readonly attachment?: ReactNode;
  /** The DiagnosticsPreview shown while "Include diagnostics" is on; absent: no switch at all. */
  readonly diagnostics?: ReactNode;
  /** Sending: the submit button shows it and the fields stay as they are. */
  readonly submitting?: boolean;
  /** The form's id, for a submit button outside it (a dialog footer: `form={id}`). */
  readonly id?: string;
  /** Leave out the form's own submit button (a dialog footer has it). */
  readonly hideSubmit?: boolean;
}

/** The control of an AccessibilityOption: on/off, or one of a few named choices. */
export type AccessibilityOptionControl =
  | { readonly kind: 'switch'; readonly checked: boolean; readonly onChange: (checked: boolean) => void }
  | {
      readonly kind: 'choice';
      readonly value: string;
      readonly options: readonly SegmentedOption<string>[];
      readonly onChange: (value: string) => void;
    };

/**
 * AccessibilityOption — one accessibility setting as a row: an icon, its name, what it changes, and its control (a
 * Switch for on/off, a SegmentedControl for a choice like System / Reduce / Full). Rows are data, so a section is a
 * list of specs. `status` says what applies while the system decides ("Your device asks for less motion").
 *
 * Use when: a setting about how the app looks, reads or moves for one person (Settings › Accessibility).
 * Don't use when: a server-backed setting (SettingRow with a Switch), a text size (TextSizeControl), a theme
 * (ThemePicker).
 */
export interface AccessibilityOptionProps {
  readonly icon?: IconName;
  readonly label: CopyText;
  readonly description?: CopyText;
  readonly control: AccessibilityOptionControl;
  readonly status?: CopyText;
}

/** One step of a TextSizeControl. */
export interface TextSizeStep<V extends string> {
  readonly value: V;
  /** Its name for assistive technology and the tooltip ("Larger"). */
  readonly label: CopyText;
  /** How much bigger than the brand's text (1 = as designed). */
  readonly scale: number;
}

/**
 * TextSizeControl — text size as a row of letters that grow (a radio group: arrow keys move and choose, each step
 * named), with a sample line drawn at the chosen size, so the change is visible before settings close.
 *
 * Use when: choosing how big the app's text is (Settings › Accessibility).
 * Don't use when: a zoom level (Select of levels), a number to type (NumberField), any other choice (RadioGroup).
 */
export interface TextSizeControlProps<V extends string> {
  readonly label: CopyText;
  readonly value: V;
  readonly steps: readonly TextSizeStep<V>[];
  readonly onChange: (value: V) => void;
  readonly description?: CopyText;
  /** The sample line (default: the catalog's pangram). */
  readonly sample?: CopyText;
}

/**
 * ThemeCard — one theme as a card: its light and dark previews side by side (ThemePreview), its name and an optional
 * line about it, and a check while it is the chosen one. Presentational: ThemePicker makes it a radio.
 *
 * Use when: inside ThemePicker, or to show a theme on its own (documentation, an onboarding step).
 * Don't use when: picking from a few plain words (SegmentedControl, RadioGroup).
 */
export interface ThemeCardProps {
  readonly theme: string;
  /** Copy for the themes the app names, else data (the variant's file name). */
  readonly name: CopyText | string;
  readonly description?: CopyText;
  readonly selected?: boolean;
}

/** One theme ThemePicker offers. */
export interface ThemeOption {
  /** `default` or a selectable variant's name. */
  readonly id: string;
  /** Copy for the themes the app names, else data (the variant's file name). */
  readonly name: CopyText | string;
  readonly description?: CopyText;
}

/**
 * ThemePicker — the themes a person may choose, as a radio group of ThemeCards (arrow keys move and choose; each card
 * is named by its theme). A grid that is one column on phones.
 *
 * Use when: choosing the app's theme (Settings › Appearance).
 * Don't use when: light / dark / system (SegmentedControl), any other choice (RadioGroup).
 */
export interface ThemePickerProps {
  readonly label: CopyText;
  readonly value: string;
  readonly themes: readonly ThemeOption[];
  readonly onChange: (id: string) => void;
  readonly description?: CopyText;
}

/**
 * SecretKeyField — a secret to type into another app (an authenticator's set-up key): its label, the value in mono
 * grouped in fours for reading and typing, and Copy (the raw value, without the spaces). No Show / Hide (like
 * CopyField and SecretReveal).
 *
 * Use when: a key, code or token the user copies or types elsewhere once (a TOTP secret, a pairing code).
 * Don't use when: a value to hand on with its label that is not secret (CopyField), a password the user types
 * (PasswordField).
 */
export interface SecretKeyFieldProps {
  readonly label: CopyText;
  /** The secret as the other app takes it (data, no spaces). */
  readonly value: string;
  readonly description?: CopyText;
  /** Characters per group (default 4; 0 does not group). */
  readonly groupSize?: number;
  /** Announced after Copy (default "Copied"). */
  readonly copiedMessage?: CopyText;
}

/** What a CAPTCHA vendor's widget needs from the page: a place to draw itself. */
export interface CaptchaWidgetHost {
  /** Draws the widget into `element` (the vendor's render call); returns how to remove it. */
  mount(element: HTMLElement): () => void;
}

/**
 * CaptchaSlot — the place a CAPTCHA vendor's widget draws itself in a form (Turnstile, hCaptcha, reCAPTCHA through
 * the app's `CaptchaProvider`): a named group, the widget, the vendor's note under it, and an error when the check
 * failed. Invisible widgets draw nothing; the note still says the form is protected.
 *
 * Use when: a sign-up, sign-in or reset form is protected by a CAPTCHA.
 * Don't use when: any other check (a Checkbox is not a CAPTCHA), or a rate limit the server enforces alone.
 */
export interface CaptchaSlotProps {
  /** Names the group ("Human check"). */
  readonly label: CopyText;
  readonly widget: CaptchaWidgetHost;
  /** Under the widget: the vendor's privacy note. */
  readonly description?: CopyText;
  readonly error?: CopyText;
}

/** One category of a consent choice (ConsentPreferences, ConsentCategoryRow). */
export interface ConsentCategory {
  readonly id: string;
  readonly title: CopyText;
  readonly description: CopyText;
  /** What the app needs to work: always on, no switch. */
  readonly required?: boolean;
  /** Why it is off and cannot be turned on here (the browser sends Global Privacy Control). */
  readonly lockedReason?: CopyText;
}

/**
 * ConsentCategoryRow — one consent category in a list of privacy choices: its name, what it is for, and its switch.
 * A required category (what the app needs to work) has no switch but an "Always on" badge; a locked one (Global
 * Privacy Control) shows its switch off and disabled, with the reason under it. Nothing is on until `granted`.
 *
 * Use when: one category of a consent choice (ConsentPreferences lists them).
 * Don't use when: an ordinary on/off setting (a Switch in a SettingRow).
 */
export interface ConsentCategoryRowProps {
  readonly category: ConsentCategory;
  readonly granted: boolean;
  readonly onChange: (granted: boolean) => void;
}

/**
 * ConsentPreferences — every consent category with its switch (ConsentCategoryRow), a status line, then the choices:
 * Reject all and Accept all (the same kind of button, side by side: neither is favoured) and Save choices. Nothing
 * optional is pre-ticked: the switches show `choices` as given, all off before the first answer.
 *
 * Use when: the "Customise" step of a consent banner, and the privacy choices in settings.
 * Don't use when: the first-visit question (ConsentBanner), or ordinary settings (SettingsSection).
 */
export interface ConsentPreferencesProps {
  /** Names the list of categories. */
  readonly label: CopyText;
  readonly categories: readonly ConsentCategory[];
  /** Each optional category's answer, by id (absent: off). */
  readonly choices: Readonly<Record<string, boolean>>;
  readonly onChoicesChange: (choices: Readonly<Record<string, boolean>>) => void;
  /** Saves `choices` as they are. */
  readonly onSave: () => void;
  /** Grants every optional category that is not locked, and saves. */
  readonly onAcceptAll: () => void;
  /** Refuses every optional category, and saves. */
  readonly onRejectAll: () => void;
  /** A save is in flight: the actions wait. */
  readonly saving?: boolean;
  /** A line above the actions ("Last chosen on 1 Oct 2026"). */
  readonly status?: CopyText;
  /**
   * On a raised card of its own (default true: a dialog). False inside a SettingsSection, whose card it shares.
   */
  readonly framed?: boolean;
}

/**
 * DeletionConfirmForm — the last step of an irreversible deletion: a phrase to type exactly, then the danger
 * button, with the re-authentication inline when the app asks for it there (the password, or another method in the
 * `reauth` slot). Without either, a server-side gate asks on submit (the app's ReauthDialog). Submitting checks what
 * the form holds and lists what is missing (ErrorSummary); `error` shows the server's refusal.
 *
 * Use when: confirming the deletion of an account, an organisation or anything else that cannot be undone.
 * Don't use when: an ordinary confirmation (ConfirmDialog).
 */
export interface DeletionConfirmFormProps {
  /** Names the form. */
  readonly label: CopyText;
  /** What the user types to confirm ("delete my account"), compared exactly (case and spaces trimmed). */
  readonly phrase: CopyText;
  readonly typed: string;
  readonly onTypedChange: (value: string) => void;
  /**
   * An inline password field (with `onPasswordChange`), required on submit. Leave both out when the server's
   * re-authentication gate asks instead (the app's `useReauth` and ReauthDialog).
   */
  readonly password?: string;
  readonly onPasswordChange?: (value: string) => void;
  /** Another inline re-authentication instead of the password field (a passkey button); `password` is ignored. */
  readonly reauth?: ReactNode;
  readonly submitLabel: CopyText;
  readonly onSubmit: () => void;
  readonly submitting?: boolean;
  /** The server refused: shown on the password field when there is one, else as a danger Callout above the button. */
  readonly error?: CopyText;
  /** Something blocks the deletion: the button is disabled. */
  readonly disabled?: boolean;
}

/**
 * RetentionPolicyRow — how long one kind of data is kept: its name and description, and a Select of periods ("Keep
 * forever", "30 days", …). When a policy above the user's decides (the organisation's), the row shows that value
 * read-only, with who set it.
 *
 * Use when: one data type of a retention policy (chat history, files, recordings, logs).
 * Don't use when: any other choice among a few options (a Select in a SettingRow).
 */
export interface RetentionPolicyRowProps {
  readonly title: CopyText;
  readonly description?: CopyText;
  readonly value: string;
  readonly options: readonly SelectOption<string>[];
  readonly onChange: (value: string) => void;
  /** Set above the user ("Set by Acme"): the value is shown as text with this note, without the Select. */
  readonly lockedBy?: CopyText;
  /** A change is being saved. */
  readonly pending?: boolean;
}

/**
 * TermsAgreementField — the agreement on a sign-up form: an unticked checkbox ("I agree to the Terms of Service and
 * the Privacy Policy") with the documents as links under it (LegalLinks), and the error when the form is sent
 * without it.
 *
 * Use when: a form must record that the user accepted legal documents (sign-up).
 * Don't use when: consent to optional processing (ConsentPreferences), or an ordinary option (Checkbox).
 */
export interface TermsAgreementFieldProps {
  readonly label: CopyText;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  /** The documents' links. */
  readonly links: readonly LegalLinkSpec[];
  readonly error?: CopyText;
  /** The checkbox's id (a form's ErrorSummary links to it). */
  readonly id?: string;
}

/**
 * ReasonPicker — choose why something is reported: a RadioGroup of reasons, each with its words and an optional line
 * of help, in the order of the caller's registry (config/moderation.ts in the app). Arrow keys move and select; the
 * field's `error` says a reason is missing.
 *
 * Use when: the reason step of a report (ReportDialog uses it), or any one-of-a-list reason with help per option.
 * Don't use when: a short list without help (RadioGroup), a reason among many (Select), several reasons (Checkboxes).
 */
export interface ReasonPickerProps {
  readonly label: CopyText;
  readonly reasons: readonly ReportReasonOption[];
  /** The chosen reason id, or null before a choice. */
  readonly value: string | null;
  readonly onChange: (id: string) => void;
  readonly description?: CopyText;
  readonly error?: CopyText;
  readonly required?: boolean;
  readonly id?: string;
}

/** One delivery channel of a NotificationMatrix (a column): in-app, push, email… */
export interface NotificationChannelSpec {
  readonly id: string;
  readonly label: CopyText;
  /** The whole channel is off here (push not set up on this device): its cells are disabled, named "Not available". */
  readonly unavailable?: boolean;
}

/** One kind of notification of a NotificationMatrix (a row): its words and, per channel id, on or off. */
export interface NotificationKindSpec {
  readonly id: string;
  readonly label: CopyText;
  readonly description?: CopyText;
  readonly icon?: IconName;
  /** Per channel id: on or off (a channel missing here reads off). */
  readonly channels: Readonly<Record<string, boolean>>;
  /** Channels being saved: their cells show the asked-for value, busy. */
  readonly pending?: readonly string[];
  /** Channels that cannot change for this kind (an announcement always shows in the app). */
  readonly locked?: readonly string[];
}

/** A titled group of kinds (chat, work, account). */
export interface NotificationKindGroup {
  readonly id: string;
  readonly label?: CopyText;
  readonly kinds: readonly NotificationKindSpec[];
}

/**
 * NotificationMatrix — where each kind of notification reaches the user: a table with a row per kind (grouped under
 * headed rows; NotificationMatrixRow) and a column per channel (in-app, push, email…), each cell a ChannelToggle
 * named "{channel} for {kind}". Channels and kinds are data, so a product adds a channel (SMS) or a feature's kinds
 * without new UI. Scrolls sideways in its named region when the channels outgrow the width.
 *
 * Use when: notification preferences per kind and channel.
 * Don't use when: one on/off setting (SettingRow + Switch), role permissions (PermissionMatrix).
 */
export interface NotificationMatrixProps {
  readonly label: CopyText;
  readonly channels: readonly NotificationChannelSpec[];
  readonly groups: readonly NotificationKindGroup[];
  readonly onToggle: (kindId: string, channelId: string, on: boolean) => void;
  /** Every cell read-only (saving is not possible right now). */
  readonly disabled?: boolean;
}

/**
 * NotificationMatrixRow — one kind's row of a NotificationMatrix: the kind's icon, name and description as the row
 * header, then a ChannelToggle per channel. A table row: it renders only inside a NotificationMatrix (or a table of
 * the same columns).
 *
 * Use when: composing a matrix of your own from the parts (NotificationMatrix is that composition done).
 * Don't use when: anywhere outside a table.
 */
export interface NotificationMatrixRowProps {
  readonly kind: NotificationKindSpec;
  readonly channels: readonly NotificationChannelSpec[];
  readonly onToggle: (kindId: string, channelId: string, on: boolean) => void;
  readonly disabled?: boolean;
}

/**
 * ChannelToggle — one cell of a preferences matrix: a checkbox without visible words (its column and row headers say
 * what it is; its accessible name says both, "Push for Mentions"), busy while saving (it keeps the asked-for value)
 * and `unavailable` (disabled, "Not available" to assistive technology).
 *
 * Use when: a cell of NotificationMatrix, or of a similar grid of on/off choices under headers.
 * Don't use when: a choice with its own words (Checkbox, Switch).
 */
export interface ChannelToggleProps {
  /** The accessible name: the channel and the kind ("Push for Mentions"). */
  readonly label: CopyText;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  readonly pending?: boolean;
  /** The channel cannot be used here: disabled, and said so. */
  readonly unavailable?: boolean;
}

/** One person a MemberPicker offers (data). */
export interface MemberPickerPerson {
  readonly id: string;
  readonly name: string;
  /** A quieter second line: an email. */
  readonly detail?: string;
}

/** What a MemberPicker hands back: the chosen people and the role they get. */
export interface MemberPickerSubmission {
  readonly ids: readonly string[];
  readonly roleId: string;
}

/**
 * MemberPicker — add people to a group with one role: an async people search (a Combobox, `multiple`: chips, arrows,
 * Enter), the role they get (a Select) and Add; validated on submit with the form pattern (nobody chosen). The
 * search is the caller's (`onQueryChange` → `people`); the chosen ones stay as chips across searches.
 *
 * Use when: adding existing members of an organisation to a project, a team or a channel, with a role.
 * Don't use when: inviting by email someone who is not a member yet (InviteForm), picking one assignee (Combobox).
 */
export interface MemberPickerProps {
  /** The search field's label ("People in Acme"). */
  readonly label: CopyText;
  /** The current results of the search (already filtered by the caller). */
  readonly people: readonly MemberPickerPerson[];
  readonly onQueryChange: (query: string) => void;
  /** The search is running. */
  readonly loading?: boolean;
  /**
   * The roles offered. With one (or none) there is nothing to choose: no role field, and everyone added gets
   * `defaultRoleId` (a machine assigned to people, where there is no role).
   */
  readonly roles: readonly SelectOption<string>[];
  readonly defaultRoleId: string;
  readonly onSubmit: (submission: MemberPickerSubmission) => void;
  readonly pending?: boolean;
  /** A refused add, in words (a toast is the usual place; this keeps it by the form). */
  readonly error?: CopyText | null;
  /** The submit button's words (default "Add"). */
  readonly submitLabel?: CopyText;
  /** The text field (a dialog's `initialFocus`). */
  readonly ref?: Ref<HTMLInputElement>;
}

/* ── Rich text (packages/ui/src/RichText): the shared rich-text editor and its parts ── */

/** The editor instance a command or extension acts on: Tiptap's `Editor` (its open-source core, MIT). */
export type RichTextEditorInstance = TiptapEditor;
/** A Tiptap extension (open-source `@tiptap/*` only: Pro extensions are banned by `pnpm check:licenses`). */
export type RichTextExtension = TiptapAnyExtension;

/**
 * What a value becomes in the editor: a document (markdown, parsed off the main thread) or HTML the editor's schema
 * parses (only enabled nodes, marks and safe URLs survive).
 */
export type RichTextContent =
  { readonly kind: 'doc'; readonly doc: RichTextDocJson } | { readonly kind: 'html'; readonly html: string };

/**
 * An output format: how the editor's value (a string) becomes its document and back. `createMarkdownFormat(parse)`
 * (GFM, parsed by the app's markdown worker) and `createHtmlFormat()` (sanitized HTML) build the two built-in ones.
 */
export interface RichTextFormat {
  /** `markdown`, `html`, or a custom format's id. */
  readonly id: string;
  /** The value → the editor's content. A rejection opens the source view instead (with a notice). */
  readonly parse: (value: string) => Promise<RichTextContent>;
  /**
   * The editor's document → the value (synchronous: `onChange` always carries what is on screen). The built-in
   * formats leave it out: the editor's own chunk brings their serialisers (`markdown`, with `markdownOptions`, and
   * `html`), so a page with an editor never downloads them twice. A custom format sets it.
   */
  readonly serialize?: (doc: RichTextDocJson) => string;
  /** The built-in markdown serialiser's options (custom marks and nodes an extension adds). */
  readonly markdownOptions?: MarkdownSerializeOptions;
  /** Plain text pasted into the editor that reads as this format becomes rich content (markdown pasted as text). */
  readonly parsePastedText?: (text: string) => Promise<RichTextDocJson> | null;
  /** The source view's name ("Markdown", "HTML"). */
  readonly sourceLabel: CopyText;
}

/** What a command's `run` gets: the editor, and the editor's own flows a command may open. */
export interface RichTextActionContext {
  readonly editor: RichTextEditorInstance;
  /** Opens the link editor on the selection (the toolbar's Link, Mod+K). */
  readonly openLinkEditor: () => void;
  /** Opens the file picker for an image (needs `images.upload`). */
  readonly pickImage: () => void;
  /** Opens the "Cite a source" dialog at the selection (needs `citations`). */
  readonly openCitationEditor?: () => void;
}

/** What a toolbar item's `isVisible` may consider besides the editor. */
export interface RichTextToolbarContext {
  /** `images.upload` is set: images can be added. */
  readonly canUploadImages: boolean;
  /** The editor keeps its own undo history (no collaboration binding owns it). */
  readonly history: boolean;
  /** `citations` is on: sources can be cited. */
  readonly citations?: boolean;
}

/** One toolbar button of the RichTextEditor (a registry entry: `richTextToolbar()` is the default list). */
export interface RichTextToolbarItem {
  readonly id: string;
  /** Its group (`text`, `blocks`, `insert`, `table`, `history` or a custom one); groups keep their first order. */
  readonly group: string;
  /** A custom group's name (the built-in groups are named by the library). */
  readonly groupLabel?: CopyText;
  readonly label: CopyText;
  readonly icon: IconName;
  /** Its chord in the app's syntax ('Mod+B'): shown as `aria-keyshortcuts` (binding it is the extension's job). */
  readonly shortcut?: string;
  /** Hidden when this mark or block is not enabled. */
  readonly requires?: RichTextMarkName | RichTextBlockName;
  readonly run: (context: RichTextActionContext) => void;
  /** A toggle's state (bold on here); omit for a plain action. */
  readonly isActive?: (editor: RichTextEditorInstance) => boolean;
  /** False: shown but unavailable here (`aria-disabled`, it keeps its place in the roving focus). */
  readonly isEnabled?: (editor: RichTextEditorInstance) => boolean;
  /** False: not shown now (the table tools outside a table). */
  readonly isVisible?: (editor: RichTextEditorInstance, context: RichTextToolbarContext) => boolean;
  /** Shown on compact layouts too (a phone's toolbar keeps a short row; the rest is in the "/" menu). */
  readonly compact?: boolean;
}

/** One entry of the "/" menu (a registry entry: `richTextSlashCommands()` is the default list). */
export interface RichTextSlashCommand {
  readonly id: string;
  readonly label: CopyText;
  /** One line under the label. */
  readonly description: CopyText;
  readonly icon: IconName;
  /** More words the query matches (data, lower case). */
  readonly keywords?: readonly string[];
  readonly requires?: RichTextMarkName | RichTextBlockName;
  /** Runs after the "/query" text is removed. */
  readonly run: (context: RichTextActionContext) => void;
  readonly isAvailable?: (context: RichTextToolbarContext) => boolean;
}

/** A keyboard shortcut of the editor, as the keyboard-shortcuts help lists it. */
export interface RichTextShortcut {
  readonly id: string;
  /** The app's chord syntax ('Mod+B'). */
  readonly chord: string;
  readonly label: CopyText;
}

/** Images in the editor: where they upload, how they load. */
export interface RichTextImages {
  /**
   * Uploads a dropped, pasted or picked image; resolves with its URL (the app's uploads: `ApiClient.upload`), or
   * null when it was cancelled. A rejection is announced and nothing is inserted. Without it images cannot be
   * added (existing ones still show).
   */
  readonly upload?: (file: File, signal: AbortSignal) => Promise<{ readonly src: string } | null>;
  /** Loads an image for display (the media proxy: `ApiClient.fetchImage`), shown from a `blob:` URL. */
  readonly load?: (src: string, signal: AbortSignal) => Promise<Blob>;
  /**
   * Which images load without asking (default: only the ones uploaded in this editor). Others show their alt text
   * and a "Load image" button, like images in messages (no tracking pixel loads on its own).
   */
  readonly autoLoad?: (src: string) => boolean;
  /** The image types accepted (default `image/*`). */
  readonly accept?: readonly string[];
  /** The largest file accepted, in bytes. */
  readonly maxBytes?: number;
}

/** What the RichTextEditor's `sourceEditor` slot gets: the value as text, to edit as text. */
export interface RichTextSourceEditorProps {
  /** Names the field (the editor's label). */
  readonly label: CopyText;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly readOnly: boolean;
  readonly placeholder: CopyText | undefined;
}

/** The two views: the rich text, or its source (the format's text) in the `sourceEditor` slot. */
export type RichTextView = 'rich' | 'source';

/** What a ref to a RichTextEditor can do. */
export interface RichTextEditorHandle {
  /** Puts the caret in the text (the source field in the source view). */
  readonly focus: () => void;
}

/**
 * RichTextEditor — the shared rich-text (WYSIWYG) editor on Tiptap's open-source core / ProseMirror, in its own lazy
 * chunk (a skeleton holds its place while it loads). A labelled multi-line textbox with:
 *  - a formatting toolbar (Toolbar: one tab stop, arrows rove; Alt+F10 moves there, Escape back) built from a
 *    registry (`toolbar`, default `richTextToolbar()`), with toggle states and shortcuts;
 *  - a "/" menu of blocks (SlashCommandMenu; `slashCommands`), "@" mentions (MentionSuggest; `mentions`), a link
 *    editor (RichTextLinkEditor; Mod+K, or clicking a link), images dropped, pasted or picked (`images`);
 *  - a paste sanitiser (Word, Google Docs and web pages → clean content) and markdown pasted as text becoming
 *    rich content;
 *  - an optional source view (`sourceEditor`: the app's text or code editor) behind a Rich text / source switch;
 *  - a status line (EditorStatusBar: counts, `saveState`, `actions`), not in the `composer` variant.
 *
 * Configure it by data: `format` (the value's format: `createMarkdownFormat()` or `createHtmlFormat()`), `marks` and
 * `blocks` (what may be used; default all), the registries, `extensions` (more Tiptap extensions). `collaboration`
 * is the seam for a y-prosemirror binding (Wave 5G): its extensions own the document and its undo history.
 *
 * Styles come from its stylesheet and brand tokens only: Tiptap's injected CSS is off and nothing writes a `style`
 * attribute (CSP `style-src 'self'`).
 *
 * Use when: someone writes formatted text: a document, the canvas beside a chat, an email, a long comment.
 * Don't use when: the text is markdown source on purpose (DocumentEditor), a short plain answer (TextArea), or a
 * chat message by default (ComposerField; `chat.richComposer` switches the composer to this editor).
 */
export interface RichTextEditorProps {
  /** Names the textbox (and the editor's group). */
  readonly label: CopyText;
  /** The value in `format` (markdown or HTML). Changes from outside (a reload) replace the document. */
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly format: RichTextFormat;
  /** Enabled marks (default all: bold, italic, strike, code, link, math). */
  readonly marks?: readonly RichTextMarkName[];
  /** Enabled blocks (default all). Paragraphs, text and hard breaks are always on. */
  readonly blocks?: readonly RichTextBlockName[];
  /** The toolbar's items (default `richTextToolbar()`); false: no toolbar (the shortcuts still work). */
  readonly toolbar?: readonly RichTextToolbarItem[] | false;
  /** The "/" menu's entries (default `richTextSlashCommands()`); false: "/" is plain text. */
  readonly slashCommands?: readonly RichTextSlashCommand[] | false;
  /** People "@" suggests (filtered by what is typed); inserts "@handle". Omit for no mentions. */
  readonly mentions?: readonly MentionCandidate[];
  readonly images?: RichTextImages;
  /** Opens a link (the link editor's Open, Mod+click); omit to offer no Open. */
  readonly onOpenLink?: (href: string) => void;
  /**
   * Footnote-style citations (markdown format): `[^1]` references whose `[^1]: [Title](url)` definition is one link
   * show as superscript numbers with the source's title and link, renumbered in reading order, and "Cite a source"
   * joins the toolbar and the "/" menu. Off (default): footnotes stay as written (raw chips), nothing is lost.
   */
  readonly citations?: boolean;
  /** More Tiptap extensions (open-source `@tiptap/*` or your own). */
  readonly extensions?: readonly RichTextExtension[];
  /**
   * A collaboration binding (y-prosemirror, e.g. `@tiptap/extension-collaboration`, MIT): its extensions hold the
   * shared document, so `value` only seeds an empty one and the binding owns undo (the editor's history is off).
   */
  readonly collaboration?: { readonly extensions: readonly RichTextExtension[] };
  /** The source view's editor (the value as text); with it, a Rich text / source switch shows. */
  readonly sourceEditor?: (props: RichTextSourceEditorProps) => ReactNode;
  readonly view?: RichTextView;
  readonly defaultView?: RichTextView;
  readonly onViewChange?: (view: RichTextView) => void;
  readonly placeholder?: CopyText;
  readonly readOnly?: boolean;
  /** `document` (default): fills its container, with the status line. `composer`: grows with its text up to the composer's height, no status line, Enter calls `onSubmit`. */
  readonly variant?: 'document' | 'composer';
  /** The composer variant: Enter (without Shift) submits. */
  readonly onSubmit?: () => void;
  readonly saveState?: DocumentSaveState;
  readonly onRetrySave?: () => void;
  /** Controls at the end of the status line (a Save button). */
  readonly actions?: ReactNode;
  /**
   * The editable text element (the contenteditable root): focus it, or compare it with `document.activeElement` (a
   * composer's focus moves). Null while the editor loads or is in the source view.
   */
  readonly textRef?: RefObject<HTMLElement | null>;
  /** The editor instance once created (null when it goes): tests, plugins, a collaboration binding's cursor UI. */
  readonly onEditor?: (editor: RichTextEditorInstance | null) => void;
  readonly ref?: Ref<RichTextEditorHandle>;
}

/** One RichTextToolbar button's live state. */
export interface RichTextToolbarItemState {
  readonly pressed?: boolean;
  readonly disabled?: boolean;
}

/**
 * RichTextToolbar — the rich-text editor's formatting toolbar: registry items (`RichTextToolbarItem`) drawn as a
 * Toolbar, grouped by `group` in first-seen order, each with its live state from `state` (pressed, disabled) and its
 * shortcut as `aria-keyshortcuts`. The editor builds `state` from the selection; the toolbar only draws.
 *
 * Use when: a toolbar for a RichTextEditor-like surface (the editor uses it itself).
 * Don't use when: any other set of commands (Toolbar with `ToolbarGroupSpec`s).
 */
export interface RichTextToolbarProps {
  /** Names the toolbar ("Formatting"). */
  readonly label: CopyText;
  /** The visible items, in order. */
  readonly items: readonly RichTextToolbarItem[];
  /** Each item's state by id (absent: a plain, enabled action). */
  readonly state?: Readonly<Record<string, RichTextToolbarItemState>>;
  /** An item was pressed. */
  readonly onRun: (item: RichTextToolbarItem) => void;
  /** The toolbar's root, for the editor's Alt+F10 (focus) and Escape (back to the text). */
  readonly ref?: Ref<HTMLDivElement>;
  /** Escape in the toolbar (the editor puts the caret back in the text). */
  readonly onEscape?: () => void;
}

/**
 * SlashCommandMenu — the list of blocks that opens while the user types "/" in a rich-text editor: icon, name and a
 * line of description per entry. Focus stays in the text (the list is its `aria-activedescendant`); built on
 * SuggestionPopup, positioned at the caret.
 *
 * Use when: inserting or turning the current line into a block from the keyboard (RichTextEditor's "/").
 * Don't use when: completing a saved prompt (PromptSuggest), a person (MentionSuggest) or jumping anywhere
 * (CommandPalette).
 */
export interface SlashCommandMenuProps {
  readonly open: boolean;
  /** The matching entries, best first. */
  readonly commands: readonly RichTextSlashCommand[];
  readonly activeIndex: number;
  readonly listId: string;
  readonly onSelect: (command: RichTextSlashCommand) => void;
  readonly onClose: () => void;
  readonly anchor: MentionAnchor;
}

/**
 * RichTextLinkEditor — a small non-modal popover at the selection to add, change, open or remove a link: the address
 * field (focused on open; Enter applies, Escape closes), Apply, Open (with `onOpen`) and Remove (on an existing
 * link). An address without a scheme gets `https://`; anything but a web, email, relative or in-page address is
 * refused with an inline error.
 *
 * Use when: editing a link in a RichTextEditor (Mod+K, the toolbar's Link, clicking a link).
 * Don't use when: a URL field in a form (TextField with `type="url"`).
 */
export interface RichTextLinkEditorProps {
  readonly open: boolean;
  /** Where it opens: the selection's or the link's box. */
  readonly anchor: MentionAnchor;
  /** The current address ('' for a new link). */
  readonly href: string;
  readonly onApply: (href: string) => void;
  /** Removes the link (shown for an existing one). */
  readonly onRemove?: () => void;
  /** Opens the address (shown with an address). */
  readonly onOpen?: (href: string) => void;
  /** Closed without a change (Escape, a press outside): the caller puts the caret back. */
  readonly onClose: () => void;
}

/**
 * EditorStatusBar — the line under an editor: its word and character counts (of `text`), where saving stands
 * (`saveState`: "Saving…", "Saved", "Offline — changes kept", "Couldn’t save · Retry"; going offline or failing is
 * announced once) and controls at its end (`actions`).
 *
 * Use when: under a writing surface (DocumentEditor and RichTextEditor draw it).
 * Don't use when: a form's footer (FormDialog), a page's status (StatusLine).
 */
export interface EditorStatusBarProps {
  /** The text counted (the source, or the rich text's plain text); omit for no counts. */
  readonly text?: string;
  readonly saveState?: DocumentSaveState;
  /** Retry after a failed save (shown with `saveState="error"`). */
  readonly onRetry?: () => void;
  readonly actions?: ReactNode;
}

/**
 * ExportFormatPicker — the file formats something can be exported to: a RadioGroup whose options say what each
 * file holds. The formats are data (a registry), so a format is added or removed in one list.
 *
 * Use when: choosing an export format (ExportDialog uses it; a bulk export in settings can too).
 * Don't use when: any other one-of-many choice (RadioGroup, SegmentedControl, Select).
 */
export interface ExportFormatPickerProps<F extends string> {
  readonly label: CopyText;
  readonly formats: readonly ExportFormatSpec<F>[];
  readonly value: F;
  readonly onChange: (format: F) => void;
  readonly disabled?: boolean;
}

/** One part of a split in a SplitEditor: an unsigned amount in minor units (the total's sign applies). */
export interface SplitDraft {
  readonly id: string;
  readonly categoryId: string;
  /** `null` while the field is empty. */
  readonly amountMinor: number | null;
  readonly note: string;
}

/**
 * SplitEditor — split one amount into parts: a row per part (category Select, amount NumberField in the currency, a
 * note, Remove), Add a part, and what is left to assign in words ("$12.40 left to assign", "Fully assigned").
 *
 * Use when: dividing a transaction between categories, a bill between people.
 * Don't use when: one category (Select), a list of free text (TagInput).
 */
export interface SplitEditorProps {
  /** Names the group of parts. */
  readonly label: CopyText;
  /** The amount to split (its sign is the parts' sign). */
  readonly total: MoneyValue;
  readonly categories: readonly SelectOption<string>[];
  readonly parts: readonly SplitDraft[];
  readonly onChange: (parts: readonly SplitDraft[]) => void;
  /** A new part's id (the caller owns ids). */
  readonly newId: () => string;
  /** A message for the whole split ("Assign all of it"), shown under the parts. */
  readonly error?: CopyText;
  readonly disabled?: boolean;
}

/** One field a ColumnMapper maps a file column to. */
export interface ColumnMapperField {
  readonly id: string;
  readonly label: CopyText;
  readonly description?: CopyText;
  /** A required field shows "Choose the column for {field}" when unmapped and the form is checked. */
  readonly required?: boolean;
  readonly error?: CopyText;
}

/**
 * ColumnMapper — say which column of an imported file holds which field: a Select per field (the file's column
 * headers, or "Not in this file"), then a preview table of the first rows as they will be read.
 *
 * Use when: importing a CSV or spreadsheet whose columns vary (bank exports, contacts).
 * Don't use when: a fixed file format (parse it directly), choosing one file (FileDropzone).
 */
export interface ColumnMapperProps {
  /** Names the group. */
  readonly label: CopyText;
  /** The file's column headers (data), by index. */
  readonly columns: readonly string[];
  readonly fields: readonly ColumnMapperField[];
  /** Field id → column index (`null`: not mapped). */
  readonly mapping: Readonly<Record<string, number | null>>;
  readonly onChange: (mapping: Readonly<Record<string, number | null>>) => void;
  /** The first rows of the file (cells by column index, data). */
  readonly previewRows: readonly (readonly string[])[];
  /** Names the preview table. */
  readonly previewLabel: CopyText;
  /** Writes a mapped cell for the preview (a parsed date, an amount); default: the cell as is. */
  readonly formatPreview?: (fieldId: string, cell: string) => string;
}

/** One secret a SecretReveal hands over. */
export interface SecretSpec {
  readonly id: string;
  readonly label: CopyText;
  readonly value: string;
  readonly description?: CopyText;
}

/** One choice of a CheckboxGroup. */
export interface CheckboxOption<V extends string> {
  readonly value: V;
  readonly label: CopyText;
  readonly description?: CopyText;
  /** A short tag after the label ("Sensitive"). */
  readonly badge?: { readonly label: CopyText; readonly tone?: Tone };
  /** The label is a machine name (`message.created`): monospace. */
  readonly mono?: boolean;
  readonly disabled?: boolean;
}

/** A titled run of choices in a CheckboxGroup. */
export interface CheckboxOptionGroup<V extends string> {
  readonly id: string;
  /** Absent: the group has no sub-heading (a single group). */
  readonly title?: CopyText;
  readonly options: readonly CheckboxOption<V>[];
}

/**
 * CheckboxGroup — several choices from a list, as one named group: a label, a description, the choices in groups (each
 * with a sub-heading and, with `groupToggle`, a "Select all" / "Clear" button), each a
 * Checkbox with its description; the error under the label, describing the group.
 *
 * Use when: picking any number of things from a known list (API scopes, webhook events, notification kinds).
 * Don't use when: one yes/no (Checkbox), one of a few (RadioGroup, SegmentedControl), many with search (Combobox
 * `multiple`), switches that apply at once (ToggleGroupList).
 */
export interface CheckboxGroupProps<V extends string> {
  readonly label: CopyText;
  readonly description?: CopyText;
  readonly groups: readonly CheckboxOptionGroup<V>[];
  readonly value: readonly V[];
  readonly onChange: (value: readonly V[]) => void;
  readonly error?: CopyText;
  readonly required?: boolean;
  readonly disabled?: boolean;
  /** A "Select all" per titled group. */
  readonly groupToggle?: boolean;
  /** Default 1; 2 sets the choices side by side where there is room. */
  readonly columns?: 1 | 2;
  /** The group's id: an ErrorSummary links to it and focuses it. */
  readonly id?: string;
}

/** One setting ConfigFields draws. Labels and options are data or catalog text. */
export type ConfigFieldSpec =
  | {
      readonly kind: 'text';
      readonly id: string;
      readonly label: CopyText;
      readonly description?: CopyText;
      readonly required?: boolean;
      readonly placeholder?: CopyText;
      /** A TextArea of this many rows (default: a one-line TextField). */
      readonly rows?: number;
    }
  | {
      readonly kind: 'select';
      readonly id: string;
      readonly label: CopyText;
      readonly description?: CopyText;
      readonly required?: boolean;
      readonly options: readonly SelectOption<string>[];
    }
  | { readonly kind: 'switch'; readonly id: string; readonly label: CopyText; readonly description?: CopyText };

export type ConfigFieldValue = string | boolean;

/**
 * ConfigFields — fields drawn from a spec (a text field or text area, a select, a switch per entry), with their values
 * and errors: a server-described form (an integration's settings) without code per field. The library's one
 * spec-driven field renderer: FieldsDialog draws its fields with it.
 *
 * Use when: the fields come from data (an integration's `configFields`, a plugin's options, a FieldsDialog's fields).
 * Don't use when: a form you write by hand (compose TextField, Select, Switch in Form), app documents (AppPropertiesPanel).
 */
export interface ConfigFieldsProps {
  readonly fields: readonly ConfigFieldSpec[];
  readonly values: Readonly<Record<string, ConfigFieldValue>>;
  readonly onChange: (id: string, value: ConfigFieldValue) => void;
  readonly errors?: Readonly<Record<string, CopyText>>;
  readonly disabled?: boolean;
  /** Prefixes each field's id (two forms on a page). */
  readonly idPrefix?: string;
}

/** A trust policy as TrustPolicyEditor edits it (the fields a create or update request sends). */
export interface TrustPolicyDraft {
  readonly level: TrustLevel;
  readonly toolOverrides: readonly { readonly tool: string; readonly level: TrustLevel }[];
  readonly spendCap: { readonly amountMicros: number; readonly currency: string } | null;
  readonly rateCap: { readonly count: number; readonly perMinutes: number } | null;
  readonly quietHours: { readonly start: string; readonly end: string; readonly timeZone: string } | null;
}

/**
 * TrustPolicyEditor — how much one subject (everyone, a model, an agent, a tool) may do unasked: the trust level
 * (autonomous / ask for risky / ask for everything / dry run, each explained), per-tool overrides, a spend cap, a rate
 * cap and quiet hours. Controlled; the caller saves.
 *
 * Use when: editing a trust policy (Settings › Approvals).
 * Don't use when: a coding session's mode (PermissionModeSelect: its modes map onto these levels), a tool's
 * permission in an assistant (ToolPermissionList).
 */
export interface TrustPolicyEditorProps {
  /** Names the editor ("Default for everyone", "Llama 3.1 8B (local)"). */
  readonly label: CopyText;
  readonly value: TrustPolicyDraft;
  readonly onChange: (value: TrustPolicyDraft) => void;
  /** The organisation's policy and the user is not an admin: shown, not editable. */
  readonly readOnly?: boolean;
  /** Tools to offer for an override (free text is accepted too). */
  readonly tools?: readonly string[];
}

/** One person or role approvals can be routed to. */
export interface ApprovalRouteTarget {
  readonly kind: 'user' | 'role';
  readonly id: string;
  readonly name: string;
}

/** The routing as ApprovalRoutingEditor edits it (`ApprovalRouting` of the approvals API). */
export interface ApprovalRoutingDraft {
  readonly escalateAfterMinutes: number | null;
  readonly escalateTo: ApprovalRouteTarget | null;
  readonly delegate: { readonly to: ApprovalRouteTarget; readonly until: string } | null;
  readonly defaultExpiryMinutes: number;
  readonly lowRiskOneTap: boolean;
}

/**
 * ApprovalRoutingEditor — where approval requests go and what happens when nobody answers: escalate after N minutes to
 * a person or role, hand new requests to someone while away (until a date), how long a request waits before it expires
 * (rejected by default), and whether low-risk requests can be approved in one tap. Controlled.
 *
 * Use when: the user's approval routing (Settings › Approvals).
 * Don't use when: who may see or do what (roles: the admin console), notification channels (NotificationPreferences).
 */
export interface ApprovalRoutingEditorProps {
  readonly value: ApprovalRoutingDraft;
  readonly onChange: (value: ApprovalRoutingDraft) => void;
  /** The people and roles to escalate or delegate to. */
  readonly targets: readonly ApprovalRouteTarget[];
  readonly disabled?: boolean;
}

// @gen:props:forms

/* ───────────────────────────── overlays ───────────────────────────── */

export interface DialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: CopyText;
  readonly hideTitle?: boolean;
  readonly description?: CopyText;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
  readonly size?: 'sm' | 'md' | 'lg' | 'wide' | 'full';
  /**
   * 'drawer' slides from the inline-start edge (shell navigation on medium/compact); 'sheet' rises from the bottom
   * edge, full width (compact overflow lists, like the bottom tabs' "More"). `size` applies to 'center' only.
   */
  readonly presentation?: 'center' | 'drawer' | 'sheet';
  readonly initialFocus?: RefObject<HTMLElement | null>;
}

export type MenuItemSpec =
  | {
      readonly id: string;
      readonly label: CopyText;
      readonly onSelect: () => void;
      readonly icon?: IconName;
      readonly disabled?: boolean;
      readonly danger?: boolean;
      readonly chord?: string;
      /**
       * A setting the item turns on or off (`menuitemcheckbox`): a tick at its end while on, and `aria-checked`.
       * `onSelect` flips it; the menu closes. Absent: an action.
       */
      readonly checked?: boolean;
    }
  | {
      readonly id: string;
      readonly separator: true;
      /**
       * A separator with words: instead of a line, a group's heading, naming the items after it up to the next
       * separator (one `role="group"`, labelled by it). Words only, never focused nor chosen: arrows and typeahead pass
       * it by. A separator still to whatever reads items without groups (a compact sheet, a native menu).
       */
      readonly heading?: CopyText;
    };

export interface MenuProps {
  readonly label: CopyText;
  readonly icon?: IconName;
  readonly items: readonly MenuItemSpec[];
  readonly align?: 'start' | 'end';
  readonly variant?: 'ghost' | 'secondary';
  /** Open when it mounts: its trigger was pressed before the menu loaded (ActionBar's on-demand More menu). */
  readonly defaultOpen?: boolean;
}

export interface TooltipProps {
  readonly content: CopyText;
  readonly children: ReactElement;
  readonly side?: 'top' | 'bottom' | 'start' | 'end';
}

export interface PopoverProps {
  readonly trigger: {
    readonly icon?: IconName;
    readonly label: CopyText;
    /** A count on an icon trigger (as IconButton/NavAction `badge`: described as "3 unread", never in the name). */
    readonly badge?: number;
    /**
     * An icon trigger's look (IconButton's `variant`; default ghost). `secondary` for a control that floats over
     * content (a transcript's corner), so the text under it never shows through.
     */
    readonly variant?: 'secondary' | 'ghost';
    /**
     * `rail`: the trigger is a NavAction in the navigation rail (glyph over `railLabel`, named by `label`), and the
     * popup opens beside the rail, toward the page. Needs `icon`.
     */
    readonly appearance?: 'button' | 'rail';
    /** The short visible label under the glyph of a `rail` trigger (default: `label`). */
    readonly railLabel?: CopyText;
  };
  readonly title?: CopyText;
  readonly children: ReactNode;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
}

export interface ToastSpec {
  readonly title: CopyText;
  readonly description?: CopyText;
  readonly tone?: Tone;
  readonly action?: { readonly label: CopyText; readonly onClick: () => void };
  /**
   * A deadline the toast counts down to (epoch ms: an undo-send window): the seconds left tick beside the text
   * (for sight only: say the window in `description`), and the toast closes itself when it runs out, even with an
   * action (the action means nothing after it: a real-time exception to WCAG 2.2.1).
   */
  readonly countdownUntil?: number;
}

/**
 * Sheet — a modal panel that slides in from a screen edge: `end` (full height from the inline-end edge) or
 * `bottom` (full width, as tall as its content). It behaves exactly like Dialog (focus trapped and returned,
 * Escape and the backdrop close it); it is Dialog's own edge surface.
 *
 * Use when: a side task or detail should keep the page visible behind it (filters, a thread on a phone, a
 * selected row's details), or a short list of choices on a phone (`bottom`).
 * Don't use when: the task needs the user's full attention (Dialog), the panel belongs to one control
 * (Popover), or the side content should stay open beside the page on wide screens (SplitPane).
 */
export interface SheetProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: CopyText;
  readonly hideTitle?: boolean;
  readonly description?: CopyText;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
  /** `end` (default): from the inline-end edge, full height. `bottom`: from the bottom edge, full width. */
  readonly edge?: 'end' | 'bottom';
  readonly initialFocus?: RefObject<HTMLElement | null>;
  /**
   * `false`: a non-modal sheet. No backdrop; the page behind stays visible and usable while it is open (a tool
   * panel you work beside, like the gallery's tuning panel). Only Escape or Close dismisses it. Default `true`.
   */
  readonly modal?: boolean;
}

/** What a confirmation asks: `useConfirm()` takes these, ConfirmDialog takes them as props. */
export interface ConfirmOptions {
  /** The question, as a short title ("Delete this conversation?"). */
  readonly title: CopyText;
  /** What happens if they confirm ("It is removed for everyone. This cannot be undone."). */
  readonly description?: CopyText;
  /** The confirming action, a verb ("Delete"). */
  readonly confirmLabel: CopyText;
  /** The safe action; defaults to the catalog's "Cancel". */
  readonly cancelLabel?: CopyText;
  /** `danger`: the confirming action destroys something (a danger button). */
  readonly tone?: 'default' | 'danger';
}

/**
 * ConfirmDialog — asks the user to confirm one consequential action (an alert dialog: role `alertdialog`, the
 * backdrop does not dismiss it, Escape cancels). Focus starts on the SAFE action (Cancel), so a stray Enter
 * never confirms a destructive action. For a one-off question from an event handler, `useConfirm()` returns a
 * promise instead and needs no state.
 *
 * Use when: an action is destructive or hard to undo (delete, leave a group, discard a draft) and an undo toast
 * is not possible.
 * Don't use when: the action can be undone (do it, then offer Undo in a toast), or the user must enter data
 * (Dialog with a form).
 */
export interface ConfirmDialogProps extends ConfirmOptions {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /**
   * Runs on the confirming action, then the dialog closes. Return a promise to keep it open while the action
   * runs (the confirm button shows its loading state): it closes when the promise resolves and stays open,
   * for the caller to show the error, when it rejects.
   */
  readonly onConfirm: () => void | Promise<void>;
}

/**
 * ContextMenu — the actions for whatever is under the pointer or focus, opened by a right click, a long press
 * on touch, or Shift+F10 / the Menu key while focus is inside its area (Base UI ContextMenu). Its items are the
 * same `MenuItemSpec`s as Menu, and focus returns where it was when the menu closes.
 *
 * Use when: items in a list or canvas have actions that power users reach in place (a message, a file, a
 * tree node), in addition to a visible way to reach them.
 * Don't use when: it would be the only way to reach the actions (add a Menu button too: a context menu is
 * invisible), or for a single action (IconButton).
 */
export interface ContextMenuProps {
  /** Names the menu by what it acts on ("Message actions"). */
  readonly label: CopyText;
  readonly items: readonly MenuItemSpec[];
  /** The area that opens the menu; its focusable content takes the keyboard path. */
  readonly children: ReactNode;
  readonly disabled?: boolean;
}

/** One command in a CommandPalette. */
export interface CommandPaletteItem {
  readonly id: string;
  /** Copy or data (a conversation's title); the default filter matches it. */
  readonly title: string;
  /** Secondary text after the title (a section, a path); the default filter matches it too. */
  readonly hint?: string;
  readonly icon?: IconName;
  /** Its keyboard shortcut, shown as a Kbd ('Mod+N'). */
  readonly shortcut?: string;
  /** More words the default filter matches, not shown (synonyms: "preferences" for Settings). */
  readonly keywords?: readonly string[];
  readonly disabled?: boolean;
}

/** A titled group of commands ("Go to", "Actions", "Conversations"). Empty groups are not shown. */
export interface CommandPaletteGroup {
  readonly id: string;
  /** Copy or data. */
  readonly label: string;
  readonly items: readonly CommandPaletteItem[];
}

/** Decides whether an item matches what the user typed (the query is never empty when it is called). */
export type CommandPaletteFilter = (item: CommandPaletteItem, query: string) => boolean;

/**
 * CommandPalette — a modal search box over a grouped list of commands (Base UI Dialog + Autocomplete, the
 * APG combobox with a listbox popup inline): typing filters, Up/Down move the highlight, Enter runs the
 * highlighted command, Escape closes. It shows an empty state when nothing matches and a loading state while
 * an async source is fetching. Items in, `onSelect` out: the palette knows nothing of what a command does.
 *
 * Use when: a global "jump to anything / run any command" surface (the app's ⌘K), or a searchable picker over
 * many actions.
 * Don't use when: the choices are a few (Menu), the value is a form field (Select, or a combobox field), or the
 * list is the page's main content (VirtualList with a TextField filter).
 */
export interface CommandPaletteProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Names the dialog and the search field ("Command palette"). */
  readonly label: CopyText;
  readonly groups: readonly CommandPaletteGroup[];
  /** The user picked a command; the palette closes itself afterwards. */
  readonly onSelect: (item: CommandPaletteItem) => void;
  readonly placeholder?: CopyText;
  /** Controlled query (an async source fetches on change); omit to let the palette keep its own. */
  readonly query?: string;
  readonly onQueryChange?: (query: string) => void;
  /**
   * Which items match: the default is a forgiving fuzzy match (the query's characters in order) over the
   * title, hint and keywords. `null` shows `groups` unfiltered: an async source that filtered them already.
   */
  readonly filter?: CommandPaletteFilter | null;
  /** An async source is fetching: a loading row shows (and is announced) above whatever is listed. */
  readonly loading?: boolean;
  /** Shown when nothing matches; defaults to the catalog's "No matching commands". */
  readonly emptyLabel?: CopyText;
  /**
   * The highlighted command changed (arrow keys, the pointer, or the first match highlighted as the user types),
   * or none is highlighted (null): the user may be about to run it. The app prefetches a "Go to" destination.
   */
  readonly onHighlight?: (item: CommandPaletteItem | null) => void;
}

/**
 * HoverCard — a link that previews where it goes in a floating card, on hover (after a short delay) or keyboard
 * focus (Base UI PreviewCard). The card is supplementary: everything in it must also be reachable by following
 * the link, since touch has no hover.
 *
 * Use when: a name or reference in running content benefits from a quick look (a message author's
 * ProfileCard, a linked document's summary).
 * Don't use when: the content is needed to act (Popover, which opens on a click and holds controls), or it only
 * names a control (Tooltip).
 */
export interface HoverCardProps {
  /** In-app path from `paths.*`: where the link goes. */
  readonly to: string;
  /** The link text (data or copy). */
  readonly label: ReactNode;
  /** The card's content, e.g. a ProfileCard. */
  readonly children: ReactNode;
  readonly side?: 'top' | 'bottom';
}

/** One picture in a Lightbox. */
export interface LightboxImage {
  readonly id: string;
  /** An already-resolved URL: a blob: URL from `ApiClient.fetchImage`, or a same-origin path. */
  readonly src: string;
  /** Alternative text (data or copy). */
  readonly alt: string;
  /** Shown under the picture. */
  readonly caption?: ReactNode;
}

/**
 * Lightbox — a full-screen image viewer (a modal dialog): Previous/Next buttons and arrow keys move through
 * `images`, zoom by buttons, `+`/`-`/`0`, the wheel or a pinch, and drag to pan a zoomed picture. Escape
 * closes and focus returns to the opener. It never fetches: pass resolved URLs.
 *
 * Use when: the user opens a picture to look at it closely (an attachment, a gallery of uploads).
 * Don't use when: the picture is part of the content flow (render it in place), or it is an avatar (Avatar).
 */
export interface LightboxProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly images: readonly LightboxImage[];
  /** Index of the picture shown. */
  readonly index: number;
  readonly onIndexChange: (index: number) => void;
  /** Names the viewer; defaults to the catalog's "Image viewer". */
  readonly label?: CopyText;
}

/**
 * DropOverlay — makes an area a drop target for files: while files are dragged over it, a calm overlay covers it
 * and says what a drop does; the files dropped go to `onFiles` (it never uploads). Dropping is a pointer shortcut
 * only: the overlay is hidden from assistive technology, so the page MUST also offer a button path (an Upload
 * button opening a FileDropzone) and announce what it did with the files.
 *
 * Use when: a whole page or panel should accept dropped files (Files, a document's attachments).
 * Don't use when: a form field for files (FileDropzone, which has its own drop area and Choose files button).
 */
export interface DropOverlayProps {
  /** The area that accepts dropped files (the page's content). */
  readonly children: ReactNode;
  /** What a drop does, shown while files are over the area ("Drop files to upload them to Brand assets"). */
  readonly label: CopyText;
  readonly onFiles: (files: readonly File[]) => void;
  /** Accepts nothing and shows nothing (the user cannot add files here). */
  readonly disabled?: boolean;
}

/**
 * CoverSurface — a modal surface that covers the whole window (safe-area aware): a header with the title, extra
 * header controls and Close, a body that fills the rest, and an optional footer row. Focus moves in and is trapped,
 * Escape closes it, and focus returns to what opened it. `tone` picks the backdrop: `calm` (the sunken surface, for
 * voice mode) or `stage` (the deepest surface, for video).
 *
 * Use when: one immersive task takes over the app for a while (a voice conversation, a call), and the rest of the
 * app is not needed meanwhile.
 * Don't use when: the task fits a window (Dialog), sits beside the content (Sheet), or must leave the app usable
 * (a CallDock, a Sheet with `modal={false}`).
 */
export interface CoverSurfaceProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Names the surface (and shows in its header unless `hideTitle`). */
  readonly title: CopyText;
  readonly hideTitle?: boolean;
  /** A quieter line under the title (a status, a timer), a slot. */
  readonly detail?: ReactNode;
  /** Controls in the header before Close (Minimise, a settings menu). */
  readonly headerActions?: ReactNode;
  readonly children: ReactNode;
  /** The row at the bottom (the main controls). */
  readonly footer?: ReactNode;
  readonly tone?: 'calm' | 'stage';
  /** The name of the Close control (default: "Close"). Say what closing does when it is not plain closing. */
  readonly closeLabel?: CopyText;
  readonly initialFocus?: RefObject<HTMLElement | null>;
}

/**
 * IncomingCall — a call ringing: an alert dialog with the caller (CallerIdentity) and Decline and Accept (and, for a
 * video call, "Accept without video"). Focus moves to Accept; Escape declines. It does not ring by itself: the app
 * plays a sound and the system notification if it wants them.
 *
 * Use when: someone calls the user.
 * Don't use when: confirming an action (ConfirmDialog) or showing a call in progress (CallDock, CallStage).
 */
export interface IncomingCallProps {
  readonly open: boolean;
  /** Data: the caller's name, or the group's title. */
  readonly title: string;
  readonly people: readonly CallPerson[];
  readonly media: 'audio' | 'video';
  readonly onAccept: () => void;
  readonly onDecline: () => void;
  /** Video calls: answer with the camera off. */
  readonly onAcceptAudio?: () => void;
}

/** One choice group of a ShareDialog (what holders may do; who may open it). */
export interface ShareChoice {
  readonly label: CopyText;
  readonly options: readonly RadioOption<string>[];
  readonly value: string;
  readonly onChange: (value: string) => void;
}

/**
 * ShareDialog — share one thing by link: who may open it and what they may do (RadioGroups from `choices`, each
 * option may be disabled with a reason), then Create link; once shared, the link in a CopyField with its facts, Stop
 * sharing, and Update link when `onUpdate` is given (apply changed choices, refresh a snapshot). While the current
 * link loads (`link` undefined), a busy placeholder; a refusal shows as a danger Callout. The actions are the
 * Dialog's footer.
 *
 * Use when: sharing a conversation, a document, an app by link.
 * Don't use when: inviting people into an organisation (InviteForm), exporting a file (a Menu action), one link to
 * copy on a page (CopyField).
 */
export interface ShareDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** "Share Habit tracker" (default "Share"). */
  readonly title?: CopyText;
  /** What sharing means here ("Anyone with the link can use it and add data, not change it"). */
  readonly description?: CopyText;
  /** The live link, null when not shared, undefined while loading. `meta`: its facts (views, snapshot date). */
  readonly link: { readonly url: string; readonly meta?: readonly MetaItem[] } | null | undefined;
  /** Who may open it, what they may do (none: a link is all there is to it). */
  readonly choices?: readonly ShareChoice[];
  /** Create the link. */
  readonly onShare: () => void;
  /** Update the live link (absent: no Update link; Stop sharing is then a plain secondary action). */
  readonly onUpdate?: () => void;
  readonly onRevoke: () => void;
  /** Which change is on its way: its button is loading and the other disabled. */
  readonly pending?: 'share' | 'revoke' | null;
  readonly error?: CopyText | null;
}

/**
 * TourStepCard — the content of one coach mark: "Step 2 of 4", a title, the text, and Back / Next (Done on the last
 * step) with Skip tour. Content only: `Tour` puts it in an anchored popup; on its own it is a static tip.
 *
 * Use when: inside `Tour`, or a single tip that explains a control in place.
 * Don't use when: a hint on hover (use `Tooltip`) or a page-level message (use `Banner`).
 */
export interface TourStepCardProps {
  readonly title: CopyText;
  readonly body: CopyText;
  /** 0-based. */
  readonly index: number;
  readonly count: number;
  readonly onNext: () => void;
  readonly onBack?: () => void;
  readonly onSkip: () => void;
  /** Id for the title (names the tour's popup). */
  readonly titleId?: string;
  /** The Next / Done button (Tour moves focus to it on every step). */
  readonly nextRef?: Ref<HTMLButtonElement>;
}

/**
 * TourAnchor — marks what a tour step points at: wraps the element without a box of its own (`display: contents`)
 * and gives it the anchor id a `TourStep` names. Adds nothing a user can see or reach.
 *
 * Use when: a control or region a tour explains (the shell's rail, the chat composer).
 * Don't use when: anything else; it is only a pointer for `Tour`.
 */
export interface TourAnchorProps {
  /** Unique on the page: `<area>.<thing>` (`shell.nav`, `chat.composer`). */
  readonly id: string;
  readonly children: ReactNode;
}

/** One step of a `Tour`: the anchor it points at (a `TourAnchor` id) and its words. */
export interface TourStep {
  readonly id: string;
  readonly anchor: string;
  readonly title: CopyText;
  readonly body: CopyText;
  /** Which side of the anchor the popup prefers (default `bottom`; it flips when there is no room). */
  readonly side?: 'top' | 'bottom' | 'inline-start' | 'inline-end';
}

/**
 * Tour — coach marks: a non-modal popup anchored to each step's TourAnchor in turn (a TourStepCard, an arrow at the
 * anchor). Focus moves into each step; Escape or Skip ends it (`skipped`), Done on the last step completes it
 * (`completed`); Back and Next step; a step whose anchor is not on the page (a switched-off capability, another
 * layout) is left out. Remembering who saw it is the app's (src/app/tours).
 *
 * Use when: a first-run walk through a few controls (at most five steps).
 * Don't use when: one tip (use `TourStepCard` in a `Popover`), or instructions people need every time (write them
 * into the page).
 */
export interface TourProps {
  /** Names the tour for assistive technology ("Welcome tour"). */
  readonly label: CopyText;
  readonly steps: readonly TourStep[];
  readonly open: boolean;
  readonly onClose: (reason: 'completed' | 'skipped') => void;
}

/**
 * FormDialog — a Dialog holding a Form: the fields, the validate-on-submit pattern (an ErrorSummary at heading level
 * 3 that takes focus after a failed submit) and the actions in the dialog's footer (Cancel, then the submit button,
 * which belongs to the form, so Enter in a field submits too). While `pending` the submit button shows `loading`
 * (still focusable) and a second submit is ignored.
 *
 * Use when: creating or editing a thing in a modal (a new connector, an assistant, a prompt).
 * Don't use when: a yes/no question (ConfirmDialog, useConfirm), a form on a page (Form), a panel beside the page
 * (Sheet).
 */
export interface FormDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: CopyText;
  readonly description?: CopyText;
  /** The submit button's words ("Add connector", "Save"). */
  readonly submitLabel: CopyText;
  /** Default "Cancel". */
  readonly cancelLabel?: CopyText;
  readonly onSubmit: () => void;
  /** The current validation errors (the form pattern: one per invalid field, in field order). */
  readonly errors?: readonly FormFieldError[];
  /** The submit is running: `loading` on its button; another submit is ignored. */
  readonly pending?: boolean;
  /** Default `md`. */
  readonly size?: 'sm' | 'md' | 'lg';
  /** `danger` makes the submit a danger button (a destructive edit). */
  readonly tone?: 'default' | 'danger';
  /** The fields. */
  readonly children: ReactNode;
  readonly initialFocus?: RefObject<HTMLElement | null>;
}

/** One field of a FieldsDialog, described by data: a text field, a text area (`rows`) or a choice (`options`). */
export interface FieldsDialogField<K extends string> {
  /** The value's key in `onSubmit`'s record (and the field's id suffix). */
  readonly key: K;
  readonly label: CopyText;
  readonly description?: CopyText;
  /** The message shown when the field is blank on submit; omit for an optional field. */
  readonly required?: CopyText;
  /** A TextArea of this many rows (default: a one-line TextField). */
  readonly rows?: number;
  /** A Select of these choices instead of text (its value starts at `initial`, else the first option). */
  readonly options?: readonly SelectOption<string>[];
}

/**
 * FieldsDialog — a FormDialog whose fields are text fields or choices described by data (`fields`): it holds their values,
 * checks the required ones on submit (the form pattern: field errors and the summary, cleared as each is fixed) and
 * hands back the values. Mount it while open: its fields start from `initial`.
 *
 * Use when: a create or edit dialog made of text fields and choices (a space, a knowledge base, a project, a task).
 * Don't use when: the form has other controls (compose FormDialog with them), or a yes/no question (ConfirmDialog).
 */
export interface FieldsDialogProps<K extends string> {
  /** Prefix of the fields' ids (`<idPrefix>-<key>`), unique on the page. */
  readonly idPrefix: string;
  readonly title: CopyText;
  readonly description?: CopyText;
  readonly submitLabel: CopyText;
  readonly fields: readonly FieldsDialogField<K>[];
  readonly initial?: Partial<Readonly<Record<K, string>>>;
  /** The submit is running (the submit button's `loading`; another submit is ignored). */
  readonly pending: boolean;
  readonly onSubmit: (values: Readonly<Record<K, string>>) => void;
  /** Cancel, Escape, the close button or the backdrop. */
  readonly onClose: () => void;
}

/** A way to prove who you are again (the contract's `ReauthMethod`). */
export type ReauthMethodValue = 'password' | 'passkey' | 'totp';

/**
 * ReauthDialog — "Confirm it's you" before a sensitive action: the ways the account offers (a choice when there are
 * several: password, passkey, authenticator code), the matching field, and Confirm. A full code submits by itself;
 * an empty field is a field error (the form pattern); a refused try shows `error` above the fields, said once.
 *
 * Use when: the server asked for a fresh proof of identity (`reauth_required`) before a sensitive action.
 * Don't use when: signing in (the sign-in pages), a yes/no question (ConfirmDialog).
 */
export interface ReauthDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The ways offered, in order (the first is chosen first). Never empty. */
  readonly methods: readonly ReauthMethodValue[];
  /** Why it asks ("Confirm it's you to turn off two-factor sign-in."); default a general line. */
  readonly description?: CopyText;
  readonly onPassword: (password: string) => void;
  /** An authenticator app's 6-digit code. */
  readonly onCode: (code: string) => void;
  readonly onPasskey: () => void;
  /** A try is running: `loading` on Confirm; another submit is ignored. */
  readonly pending?: boolean;
  /** Why the last try failed. */
  readonly error?: CopyText;
}

/**
 * ReportDialog — the report flow in one dialog: a reason (ReasonPicker), details (a TextArea, required for the
 * reasons the caller names), "also block" (a Checkbox, offered when the target is a person's), who reviews reports
 * (`contact`), then Report. Validation follows the form pattern (field errors and the summary). After a successful
 * report the caller passes `receipt` and the dialog shows the ReportReceipt with Done (focus moves to it; the receipt
 * is announced), so the user is told what happens next without leaving the dialog.
 *
 * Use when: reporting a message, a person, an app, a file or a conversation.
 * Don't use when: a yes/no question (ConfirmDialog), feedback on a reply's quality (FeedbackButtons), a support
 * request (a form of its own).
 */
export interface ReportDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** "Report message", "Report Sam Rivera". */
  readonly title: CopyText;
  readonly description?: CopyText;
  readonly reasons: readonly ReportReasonOption[];
  /** Reason ids whose details are required ("other"). */
  readonly detailsRequiredFor?: readonly string[];
  /** Most characters of the details. */
  readonly detailsMax?: number;
  /** The "also block" checkbox's words ("Also block Sam Rivera"); omit to offer none. */
  readonly blockLabel?: CopyText;
  readonly pending?: boolean;
  /** Why the last submit failed (catalog words). */
  readonly error?: CopyText | null;
  readonly onSubmit: (report: ReportSubmission) => void;
  /** The confirmation after a successful report: shown instead of the form. */
  readonly receipt?: ReportReceiptProps | null;
  /** Under the form: who reviews reports and how to reach them (a ModerationContact). */
  readonly contact?: ReactNode;
}

/**
 * AddMembersDialog — add people to a project, a team or a space, in a modal dialog with two ways in: people already in
 * the organisation (a MemberPicker) and, when `invite` is given, people who are not yet, by email (an InviteForm). A
 * SegmentedControl switches between them; focus starts in the active form's first field.
 *
 * Use when: a members editor's "Add members" (people of the organisation, or invitations by email).
 * Don't use when: the admin console's invitations (InviteForm on the page), one person (a Combobox in a FieldsDialog).
 */
export interface AddMembersDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** "Add people to Website relaunch". */
  readonly title: CopyText;
  readonly description?: CopyText;
  /** The organisation's people (MemberPicker's props). */
  readonly people: Omit<MemberPickerProps, 'ref'>;
  /** Invitations by email (InviteForm's props); absent: people of the organisation only. */
  readonly invite?: InviteFormProps;
  /** Which way in is shown first (default `people`). */
  readonly defaultMode?: AddMembersMode;
}

/** AddMembersDialog's two ways in. */
export type AddMembersMode = 'people' | 'email';

/** What an ExportDialog's submit button does for the chosen format. */
export interface ExportActionSpec {
  /** "Download", "Copy", "Open print view". */
  readonly label: CopyText;
}

/** One thing an export may include (ExportDialog's `options`): a CheckboxGroup choice with its state. */
export interface ExportOptionItem<K extends string> {
  readonly id: K;
  readonly label: CopyText;
  readonly description?: CopyText;
  readonly checked: boolean;
  readonly disabled?: boolean;
}

/**
 * ExportDialog — export one thing (a conversation, a document) as a file: the format (ExportFormatPicker), what
 * to include for it (CheckboxGroup), and the action that makes it (Download, Copy, Open print view). While the
 * content loads the action waits (`status: 'loading'`); a failure shows its message with Try again.
 *
 * Use when: an "Export…" menu item or button.
 * Don't use when: sharing by link (ShareDialog), downloading one file as it is (a Download action), importing
 * (FileDropzone in a dialog).
 */
export interface ExportDialogProps<F extends string, O extends string> {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: CopyText;
  readonly description?: CopyText;
  readonly formatLabel: CopyText;
  readonly formats: readonly ExportFormatSpec<F>[];
  readonly format: F;
  readonly onFormatChange: (format: F) => void;
  /** What the chosen format can include; empty or absent: no choices are shown. */
  readonly options?: readonly ExportOptionItem<O>[];
  readonly optionsLabel?: CopyText;
  readonly onOptionChange?: (id: O, checked: boolean) => void;
  readonly action: ExportActionSpec;
  readonly onSubmit: () => void;
  /** `loading`: the content is still being fetched (the action waits); `error`: `error` and Try again. */
  readonly status?: 'ready' | 'loading' | 'error';
  /** Shown while `status` is `loading` ("Preparing your export…"). */
  readonly loadingLabel?: CopyText;
  readonly error?: CopyText;
  readonly onRetry?: () => void;
  /** The action is running (a render, a save). */
  readonly pending?: boolean;
}

/**
 * SecretDialog — the dialog that hands over a just-created secret: a title, an optional description, the
 * SecretReveal, and one button that closes it ("Done"). Escape and the close button close it too; it is never shown
 * again, so the caller forgets the secret on close.
 *
 * Use when: after a create or rotate request answers a secret.
 * Don't use when: asking before rotating (ConfirmDialog), a form (FormDialog).
 */
export interface SecretDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: CopyText;
  readonly description?: CopyText;
  readonly secrets: readonly SecretSpec[];
  /** Below the secrets (non-secret details to keep). */
  readonly children?: ReactNode;
  /** Default "Done". */
  readonly doneLabel?: CopyText;
}

/**
 * ConsentDialog — the consent step as a dialog: the ConsentPanel, then Cancel and Allow (Allow is not the default
 * focus: Cancel is), Allow busy while `pending`, a refusal shown above the buttons.
 *
 * Use when: installing an integration or a plugin, granting an app scopes.
 * Don't use when: a destructive confirm (ConfirmDialog), a settings form (FormDialog).
 */
export interface ConsentDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onAllow: () => void;
  readonly subject: ConsentSubject;
  readonly groups: readonly ScopeGroup[];
  readonly notes?: readonly CopyText[];
  /** Default: "Allow {name}?". */
  readonly title?: CopyText;
  /** Default: "Allow". */
  readonly allowLabel?: CopyText;
  readonly pending?: boolean;
  /** Why the last attempt failed. */
  readonly error?: CopyText;
  /** Settings asked at the same time (ConfigFields). */
  readonly children?: ReactNode;
}

/* ── Overlay kit v2: the shared foundation's types (packages/ui/src/Overlay), Popout and Modal ── */

/** A box in viewport coordinates (CSS pixels), like a DOMRect. */
export interface OverlayRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A point in viewport coordinates (CSS pixels): where a pointer was. */
export interface OverlayPoint {
  readonly x: number;
  readonly y: number;
}

/** Anything with a viewport box: a `Range`, a caret anchor, a box you compute (a graph node's). */
export interface VirtualAnchor {
  getBoundingClientRect(): DOMRect;
}

/**
 * What an overlay is positioned against: an element (a button, a tab, a nav item, a table cell), a ref to one, a
 * virtual box (a text range, the caret, a canvas region), a point (a context-click), or a function returning one at
 * position time. `anchorFromRect()` / `anchorFromPoint()` make the virtual ones.
 */
export type OverlayAnchor =
  Element | RefObject<Element | null> | VirtualAnchor | OverlayPoint | (() => Element | VirtualAnchor | null);

/** Logical sides: `start`/`end` follow the writing direction, so right-to-left pages mirror for free. */
export type OverlaySide = 'top' | 'bottom' | 'start' | 'end';
export type OverlayAlign = 'start' | 'center' | 'end';
/**
 * `flip-shift`: the other side when it does not fit (never a perpendicular side), sliding along the edge to stay on
 * screen; `flip`: the other side, or the other alignment; `shift`: slide only; `none`: overflow if it must.
 */
export type OverlayCollision = 'flip-shift' | 'flip' | 'shift' | 'none';

export interface OverlayPlacement {
  /** Default `bottom`. */
  readonly side?: OverlaySide;
  /** Default `center`. */
  readonly align?: OverlayAlign;
  /** Default: flip on the side axis, flip then shift on the align axis. */
  readonly collision?: OverlayCollision;
}

/** Which light-dismiss gestures close a non-intrusive overlay (a Close button and the program always can). */
export interface PopoutDismiss {
  /** A press outside the popup (and its trigger). */
  readonly outside: boolean;
  readonly escape: boolean;
  /** Focus moving out of the popup and its trigger. */
  readonly blur: boolean;
}

/** How a popout opens. `manual`: only the program (`usePopout()`, the imperative handle, `open`). */
export type PopoutTrigger = 'click' | 'hover' | 'focus' | 'long-press' | 'context' | 'manual';

/** Pinning: torn off into a floating panel, docked to the inline-end edge, either, or not at all. */
export type PopoutPin = 'none' | 'float' | 'dock' | 'float-dock';

/**
 * The Base UI part behind a preset: `popover` (a non-modal dialog), `menu` (MenuItemSpecs: arrow keys, typeahead),
 * `tooltip` (a text hint, never interactive), `preview` (a link's card), `suggest` (a list under a caret that never
 * takes focus).
 */
export type PopoutEngine = 'popover' | 'menu' | 'tooltip' | 'preview' | 'suggest';

/** A Popout preset: everything about how a kind of non-intrusive overlay behaves (packages/ui/src/Popout/presets.ts). */
export interface PopoutConfig {
  readonly engine: PopoutEngine;
  readonly triggers: readonly PopoutTrigger[];
  readonly placement: OverlayPlacement;
  /** The FloatingArrow pointing at the anchor. */
  readonly arrow: boolean;
  /** `auto`: as wide as its content, up to the sidebar width; `sm`/`md`/`lg`: fixed widths (capped by the screen). */
  readonly size: 'auto' | 'sm' | 'md' | 'lg';
  readonly dismiss: PopoutDismiss;
  /** Focus moves into the popup when it opens (`false`: it stays where it was: hints, AI output). */
  readonly initialFocus: boolean;
  /** Focus goes back to the trigger when it closes. */
  readonly returnFocus: boolean;
  /** A Close button in the header (touch and screen-reader users' way out). */
  readonly closeButton: boolean;
  /** On the compact layout: `sheet` shows it as a bottom Sheet, `popout` keeps it anchored. */
  readonly phone: 'sheet' | 'popout';
  readonly pin: PopoutPin;
  /** Hover intent: how long the pointer rests on the trigger before it opens (ms). */
  readonly hoverDelay: number;
  /** How long it stays after the pointer leaves (ms); the safe triangle toward the popup keeps it meanwhile. */
  readonly hoverCloseDelay: number;
  /** How long a touch must press before a `long-press` trigger opens it (ms). */
  readonly longPressMs: number;
  /** The popup's `data-ui` stamp. */
  readonly ui: string;
}

/** Opens and closes a Popout from code: `usePopout()`, or `<Popout ref>`. */
export interface PopoutHandle {
  /** Opens it, at `anchor` when given (else at its trigger or its `anchor` prop). */
  open(anchor?: OverlayAnchor): void;
  close(): void;
  toggle(anchor?: OverlayAnchor): void;
  readonly isOpen: boolean;
}

/** A trigger described by data, drawn like Popover's: an IconButton (with `icon`), else a Button. */
export interface PopoutTriggerSpec {
  readonly label: CopyText;
  readonly icon?: IconName;
  readonly badge?: number;
  readonly variant?: 'ghost' | 'secondary';
}

/** The registry's preset names (packages/ui/src/Popout/presets.ts). */
export type PopoutPresetName =
  | 'popover'
  | 'tooltip-rich'
  | 'info'
  | 'menu'
  | 'context-menu'
  | 'form'
  | 'preview'
  | 'coachmark'
  | 'from-tab'
  | 'from-rail'
  | 'ai-result'
  | 'tooltip'
  | 'hover-card'
  | 'suggest';

/**
 * Popout — the NON-INTRUSIVE overlay: anchored to a trigger, an element, a box or a point, the page stays usable
 * (no scrim). One component for every kind, picked by `preset` (a config object: packages/ui/src/Popout/presets.ts) and
 * overridable field by field (`config`): `tooltip-rich`, `info`, `menu` (with `items`), `context-menu`, `form`,
 * `preview`, `coachmark`, `from-tab`, `from-rail`, `ai-result`, and Popover's `popover`. Triggers: click, hover
 * (intent delay + safe triangle), keyboard focus, long press, context-click, or the program (`usePopout()`, `ref`).
 * Slots: `title`/`header`, body (`children`), `footer`, `actions`. Light dismiss per preset. A pinnable preset tears
 * off into a floating, draggable panel or docks to the inline-end edge. On phones a `phone: 'sheet'` preset becomes
 * a bottom Sheet. Nested popouts stack.
 *
 * Use when: content belongs to a place on the page and the page should stay usable: help, a rich hint, a quick
 * form, a preview, a menu of actions, a tip, the output of an inline AI action.
 * Don't use when: the user must decide before going on (Modal); a plain name for a control (Tooltip); a long task
 * (Dialog or Sheet).
 */
export interface PopoutProps {
  /** A preset name, or a config made with `definePopoutPreset()`. Default `popover`. */
  readonly preset?: PopoutPresetName | PopoutConfig;
  /** Overrides over the preset, field by field (`placement` merges too). */
  readonly config?: Partial<PopoutConfig>;
  /**
   * The trigger: a library control (Button, IconButton, NavItem, NavAction, Chip…: anything that takes a ref and
   * spreads its props), or a spec drawn like Popover's. Omit it for a programmatic popout (`anchor`, `handle`).
   */
  readonly trigger?: ReactElement | PopoutTriggerSpec;
  /** Where it points when there is no trigger, or instead of it (a cell, a graph node, a selection). */
  readonly anchor?: OverlayAnchor;
  /** Names the popup (and the trigger, for a spec); the title names it instead when given. */
  readonly label: CopyText;
  /** The visible title (copy or data). */
  readonly title?: ReactNode;
  /** Controls beside the title. */
  readonly header?: ReactNode;
  /** The body. */
  readonly children?: ReactNode;
  /** Quiet text under the body (a source, a timestamp). */
  readonly footer?: ReactNode;
  /** Buttons at the end (a form's Save, an AI result's Insert). */
  readonly actions?: ReactNode;
  /** The menu's items, for a `menu`-engine preset (`menu`, `context-menu`). */
  readonly items?: readonly MenuItemSpec[];
  readonly open?: boolean;
  readonly defaultOpen?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  /** From `usePopout()`: open, close and toggle it from code. */
  readonly handle?: PopoutHandle;
  /** The same methods as a handle, imperatively. */
  readonly ref?: Ref<PopoutHandle>;
  /** Takes focus on open (default: the preset's `initialFocus`: the first focusable element, or none). */
  readonly initialFocus?: RefObject<HTMLElement | null>;
}

/**
 * How an intrusive overlay may be dismissed: `any` (Escape, the backdrop, Close), `explicit` (Close or one of its
 * actions only), `required` (one of its actions only: no Escape, no backdrop, no Close; role `alertdialog`).
 */
export type ModalDismiss = 'any' | 'explicit' | 'required';

/** A dismiss mode spelled out (ConfirmDialog's: an alert dialog Escape cancels). */
export interface ModalDismissPolicy {
  readonly escape: boolean;
  readonly backdrop: boolean;
  readonly closeButton: boolean;
  readonly role: 'dialog' | 'alertdialog';
}

/** A blocking modal's place in the queue: `critical` before `high` before `normal`; equal ones in order. */
export type OverlayPriority = 'normal' | 'high' | 'critical';

/**
 * Modal — the INTRUSIVE overlay: centred over a brand scrim (`--cc-color-overlay`), the page behind inert, focus
 * trapped inside and returned to the opener. `dismiss` says how it may close (`any`, `explicit`, `required`). A
 * `required` modal is BLOCKING: one shows at a time, the rest wait in a queue by `priority`. From an event handler,
 * `useModal().open(preset | config)` shows one without state and resolves with the user's choice.
 *
 * Use when: a decision or task must block work until it is done (a required choice, a critical alert, accepting
 * terms, confirming who you are, a typed confirmation of a destructive act), or a focused task (Dialog's job).
 * Don't use when: the page should stay usable (Popout, Sheet with `modal={false}`); a yes/no question (ConfirmDialog
 * or useConfirm); anything an AI or agent starts (never `required`: use approvals or a Popout).
 */
export interface ModalProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: CopyText;
  readonly hideTitle?: boolean;
  readonly description?: CopyText;
  readonly children?: ReactNode;
  /** The actions, at the end (a `required` modal's only way out). */
  readonly footer?: ReactNode;
  readonly size?: 'sm' | 'md' | 'lg' | 'wide' | 'full';
  /** Default `any`. */
  readonly dismiss?: ModalDismiss | ModalDismissPolicy;
  /** A `required` modal's place in the blocking queue. Default `normal`. */
  readonly priority?: OverlayPriority;
  readonly initialFocus?: RefObject<HTMLElement | null>;
}

/** One action of an imperative modal: a button that resolves it with `value`, or submits its form. */
export type ModalAction<R> = {
  readonly id: string;
  readonly label: CopyText;
  /** Default `secondary`; one `primary` (or `danger`) action at most. */
  readonly variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  /** Focus starts here (the safe choice of a destructive question). */
  readonly focus?: boolean;
  /** Disabled until the content says it is ready (a typed phrase matches, the terms are agreed). */
  readonly needsReady?: boolean;
} & ({ readonly value: R } | { readonly submit: true });

/** What a modal's `content` component gets. */
export interface ModalContentProps<R> {
  /** Unique per modal: prefix the content's field ids with it. */
  readonly id: string;
  /** The id of the form a `submit` action submits (render a `Form` with it). */
  readonly formId: string;
  /** Settles the modal with a value (a form's submit). */
  readonly resolve: (value: R) => void;
  /** Enables or disables the `needsReady` actions. */
  readonly setReady: (ready: boolean) => void;
}

/** An imperative modal, for `useModal().open(config)`; the presets build these (packages/ui/src/Modal/presets.ts). */
export interface ModalConfig<R> {
  readonly title: CopyText;
  readonly description?: CopyText;
  /** Static content (text, a Callout). */
  readonly body?: ReactNode;
  /** Content with state (a field, a form): a component, lazy or not. */
  readonly content?: ComponentType<ModalContentProps<R>>;
  readonly actions: readonly ModalAction<R>[];
  /** Default `explicit`. */
  readonly dismiss?: ModalDismiss | ModalDismissPolicy;
  /** What it resolves with when it is dismissed (Escape, backdrop, Close) or replaced. */
  readonly dismissValue: R;
  /** Its place in the blocking queue. Default `normal`. */
  readonly priority?: OverlayPriority;
  readonly size?: 'sm' | 'md' | 'lg';
  /**
   * Requests with the same key replace each other: a new one resolves the earlier one (shown or waiting) with its
   * `dismissValue` (useConfirm: a second question answers the first one `false`).
   */
  readonly key?: string;
  /** `data-ui` stamp. Default `modal`. */
  readonly ui?: string;
}

/** Who asks for a modal: an AI or agent may never open a `required` one (docs/design-bible/10-patterns.md › Overlays). */
export interface ModalOpenOptions {
  readonly origin?: 'user' | 'agent';
  /** The app's policy lets agents open `required` modals (capability `overlays.agentRequiredModals`). */
  readonly allowAgentRequired?: boolean;
}

/** `useModal()`: shows a modal from an event handler and resolves with the choice. */
export interface ModalApi {
  open<P extends keyof ModalPresetMap>(
    preset: P,
    params: ModalPresetMap[P]['params'],
    options?: ModalOpenOptions,
  ): Promise<ModalPresetMap[P]['result']>;
  open<R>(config: ModalConfig<R>, options?: ModalOpenOptions): Promise<R>;
}

/** A choice of a `decision` modal. */
export interface ModalChoice {
  readonly value: string;
  readonly label: CopyText;
  readonly variant?: 'primary' | 'secondary' | 'danger';
}

/** The modal presets by name: their parameters and what they resolve with (packages/ui/src/Modal/presets.ts). */
export interface ModalPresetMap {
  /** useConfirm's question: true on the confirming action. */
  readonly confirm: { readonly params: ConfirmOptions; readonly result: boolean };
  /** A required decision: the value of one of `choices` (no way out but choosing). */
  readonly decision: {
    readonly params: {
      readonly title: CopyText;
      readonly description?: CopyText;
      readonly choices: readonly ModalChoice[];
      readonly priority?: OverlayPriority;
    };
    readonly result: string;
  };
  /** A blocking form of text fields and choices; `null` when cancelled (only with `cancelLabel`). */
  readonly 'blocking-form': {
    readonly params: {
      readonly title: CopyText;
      readonly description?: CopyText;
      readonly fields: readonly FieldsDialogField<string>[];
      readonly initial?: Readonly<Record<string, string>>;
      readonly submitLabel: CopyText;
      /** Offers Cancel (the form becomes `explicit`); without it the form is `required`. */
      readonly cancelLabel?: CopyText;
      readonly priority?: OverlayPriority;
    };
    readonly result: Readonly<Record<string, string>> | null;
  };
  /** A critical alert to acknowledge (`required`). */
  readonly 'critical-alert': {
    readonly params: {
      readonly title: CopyText;
      readonly description: CopyText;
      readonly acknowledgeLabel?: CopyText;
      readonly priority?: OverlayPriority;
    };
    readonly result: 'acknowledged';
  };
  /** Terms or a policy to accept (`required`): Accept waits for the agreement box; Decline when offered. */
  readonly terms: {
    readonly params: {
      readonly title: CopyText;
      readonly description?: CopyText;
      /** The text to accept (a LegalDocument, a summary with links). */
      readonly document: ReactNode;
      /** The agreement checkbox's label ("I have read and accept the terms"). */
      readonly agreeLabel: CopyText;
      readonly acceptLabel?: CopyText;
      /** Offers Decline (resolves false). */
      readonly declineLabel?: CopyText;
      readonly priority?: OverlayPriority;
    };
    readonly result: boolean;
  };
  /** "Confirm it's you" with a password; `null` when cancelled. Several ways (passkey, code): ReauthDialog. */
  readonly reauth: {
    readonly params: {
      readonly title?: CopyText;
      readonly description?: CopyText;
      readonly confirmLabel?: CopyText;
    };
    readonly result: { readonly password: string } | null;
  };
  /** A destructive act confirmed by typing a phrase (the item's name); true when confirmed. */
  readonly 'destructive-typed': {
    readonly params: {
      readonly title: CopyText;
      readonly description?: CopyText;
      /** What must be typed, exactly (data: a project's name). */
      readonly phrase: string;
      /** The field's label ("Type {phrase} to confirm"). */
      readonly fieldLabel: CopyText;
      readonly confirmLabel: CopyText;
    };
    readonly result: boolean;
  };
}

/** One destination of a WorkbenchNav: a link to a section of a workbench. */
export interface WorkbenchNavItem {
  /** Unique across the nav (`currentId` matches it). */
  readonly id: string;
  /** Its name, from the copy catalog. */
  readonly label: CopyText;
  /** An in-app path (`paths.*`). */
  readonly to: string;
  readonly icon: IconName;
  /** One line under the name: the `list` layout shows it (what the section is for, or where it lives now). */
  readonly description?: CopyText;
}

/** A titled group of WorkbenchNav items. */
export interface WorkbenchNavGroup {
  readonly id: string;
  /** The group's heading, from the copy catalog. */
  readonly title: CopyText;
  /** A group without items is not shown. */
  readonly items: readonly WorkbenchNavItem[];
}

/**
 * WorkbenchNav — the grouped navigation of a workbench page (the Lab's sections under Build, Knowledge, Observe…):
 * a `<nav>` of headed link lists, the current section marked `aria-current="page"`. `sidebar` rows (icon and name)
 * fit a side column; the `list` layout is a phone's section list (full-width rows with a description and a chevron)
 * that leads to one section at a time. Links, so each section has its own address: Tab moves through them, Enter
 * follows one.
 *
 * Use when: a page holds many sections, grouped, each at its own URL (the Lab; links to where things now live).
 * Don't use when: the primary navigation between tabs (`NavItem`); panels of one view (`Tabs`); a hierarchy to
 * browse (`Tree`); a list of records (`RowList`).
 */
export interface WorkbenchNavProps {
  /** The nav landmark's accessible name, from the copy catalog. */
  readonly label: CopyText;
  readonly groups: readonly WorkbenchNavGroup[];
  /** The item on screen (`aria-current="page"`), if any. */
  readonly currentId?: string | null | undefined;
  /** `sidebar` (default): compact rows for a side column. `list`: a phone's section list with descriptions. */
  readonly layout?: 'sidebar' | 'list';
  /** The group headings' level (default 2: the page's h1 is above). */
  readonly headingLevel?: 2 | 3;
}

// @gen:props:overlays

/* ───────────────────────────── scrolling & lists ───────────────────────────── */

export interface ScrollAreaProps {
  readonly children: ReactNode;
  readonly orientation?: 'vertical' | 'horizontal' | 'both';
  /** Scrollable regions that receive keyboard focus need a name. */
  readonly label?: CopyText;
  readonly focusable?: boolean;
  /**
   * The first child is a sticky header of --cc-layout-header-height: keyboard scroll-into-view keeps focused
   * content below it instead of under it (WCAG 2.4.11 Focus Not Obscured).
   */
  readonly stickyHeader?: boolean;
  readonly ref?: Ref<HTMLDivElement>;
  readonly onScroll?: (event: UIEvent<HTMLDivElement>) => void;
}

/**
 * The scroller element handed to virtualizers (react-virtuoso `components.Scroller`). The ONLY public
 * UI type that accepts `style`, because the virtualizer must position its scroller; it is allowed only
 * in packages/ui/src and features/chat/timeline/ChatTimeline (lint: restrict/scroll-viewport-imports). It takes
 * the event handlers a virtualizer's owner needs (scroll, wheel, touch, pointer, key, focus) but no
 * restyle or re-role hooks: no `className`, `role`, `onClick` or `dangerouslySetInnerHTML`.
 */
export interface ScrollAreaViewportProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'className' | 'role' | 'onClick' | 'dangerouslySetInnerHTML'
> {
  readonly ref?: Ref<HTMLDivElement>;
  /**
   * Overscroll at the scroll edges. 'contain' (default) stops scroll chaining into the page; 'none' also
   * drops the bounce/glow, for scrollers that write scrollTop themselves (WebKit discards a scrollTop
   * write made during a rubber-band bounce).
   */
  readonly overscroll?: 'contain' | 'none';
  /**
   * A keyboard-scrollable named region (ScrollBase's): a transcript whose scroller is the region it is. Absent: no
   * role (a virtualizer's scroller whose rows are focusable).
   */
  readonly regionLabel?: CopyText;
}

export interface VirtualListHandle {
  scrollToKey(key: string, align?: 'start' | 'center' | 'end'): void;
  focusKey(key: string): void;
  /** The row holding the list's tab stop (the focused one, else the selected or current one), or null. */
  activeKey(): string | null;
}

export interface VirtualListProps<T> {
  readonly items: readonly T[];
  readonly getKey: (item: T) => string;
  /** `current`: the row is `currentKey` (navigation lists), e.g. to set its title in the semibold weight. */
  readonly renderItem: (
    item: T,
    state: { readonly focused: boolean; readonly selected: boolean; readonly current: boolean },
  ) => ReactNode;
  readonly label: CopyText;
  readonly selectedKey?: string | null;
  /**
   * Navigation lists: the row for the page/view currently shown (`aria-current="page"`, the selected
   * look). Independent of `selectedKey`; it also seeds the tab stop when nothing is selected.
   */
  readonly currentKey?: string | null;
  /**
   * Paginated lists: more items exist beyond `items` (pages left to load). Options then report an unknown
   * set size (`aria-setsize="-1"`) instead of the loaded count; pass false (default) once the list is complete.
   */
  readonly hasMore?: boolean;
  readonly onActivate?: (item: T) => void;
  readonly onEndReached?: () => void;
  readonly footer?: ReactNode;
  readonly header?: ReactNode;
  readonly estimateItemHeight?: number;
  /**
   * Groups consecutive rows under a small heading ("Today", "This week"): the label of an item's group. A row
   * whose label differs from the previous row's starts a group and shows the label above it. The label is
   * drawn for sighted users only (a listbox holds options, not headings), so each row must also say what puts
   * it in its group, e.g. its date in visually hidden text.
   */
  readonly sectionOf?: (item: T) => CopyText;
  /**
   * The non-colour cue of the selected/current row. `tick` (default): a short accent tick at its inline start.
   * `content`: the row content shows its state itself, without colour (e.g. a semibold title against regular
   * ones), so the list draws no tick.
   */
  readonly selectionCue?: 'tick' | 'content';
  /**
   * Rows that open something (a navigation list): makes a row's intent handlers from its key, like UiProvider's
   * `linkIntent` does for a link's path (pointer resting, focus, a touch or a press), so the app can prefetch what
   * the row opens. The conversation sidebar passes the app's `useRowIntent(…)`. None: rows report nothing.
   */
  readonly rowIntent?: LinkIntent | undefined;
  /**
   * Multiple selection (a mail list's checked threads): the selected rows' keys. With `onSelectedKeysChange` the list
   * is `aria-multiselectable` and each row's `aria-selected` (and its render `selected` state) says whether it is in
   * the set, while `currentKey` marks the open row. Keys: Space toggles the focused row, Shift+ArrowUp/Down extend,
   * Mod+A selects every loaded row; Enter still activates. A click on an element inside the row marked
   * `data-list-toggle` (a SelectionCheck) toggles the row instead of activating it, Shift+click the range from the last
   * toggled row. `selectedKey` is ignored in this mode.
   */
  readonly selectedKeys?: ReadonlySet<string>;
  readonly onSelectedKeysChange?: (keys: ReadonlySet<string>) => void;
  readonly ref?: Ref<VirtualListHandle>;
}

/* ───────────────────────────── dashboards & charts ───────────────────────────── */

/**
 * How a figure is written (locale-aware, from the catalog's locale): `number` (grouped digits), `compact` (12.4K),
 * `percent` (the value is a fraction: 0.42 → 42%), `currency` (ISO 4217 code), `duration` (the value is seconds).
 * Axes write `number` and `currency` compactly.
 */
export type ValueFormat =
  | { readonly kind: 'number' }
  | { readonly kind: 'compact' }
  | { readonly kind: 'percent' }
  | { readonly kind: 'currency'; readonly currency: string }
  | { readonly kind: 'duration' };

/**
 * One named row of numbers. Chart labels are DATA (server text, rendered as-is), not catalog copy. A chart's n-th
 * series takes the brand's n-th chart color (`--color-chart-<n>`), wrapping after the last.
 */
export interface ChartSeriesData {
  readonly id: string;
  readonly label: string;
  /** One value per category, aligned with the chart's `categories`. */
  readonly values: readonly number[];
}

/** One part of a whole (a donut slice, a ranked bar). */
export interface ChartPart {
  readonly id: string;
  readonly label: string;
  readonly value: number;
}

/**
 * Every chart draws its marks for sighted users (aria-hidden) and carries the same figures as a visually hidden
 * data table for assistive technology, named by the enclosing Tile's title.
 */
interface ChartBase {
  readonly format?: ValueFormat;
}

/** Values across ordered categories (usually time). */
export interface CartesianChartProps extends ChartBase {
  /** Category names along the x axis (already formatted, e.g. "Sep 30"), one per value. */
  readonly categories: readonly string[];
  readonly series: readonly ChartSeriesData[];
  /** Header of the category column in the data table ("Date"); defaults to a generic "Period". */
  readonly categoryLabel?: CopyText;
}

export interface LineChartProps extends CartesianChartProps {
  /** `area` fills under each line with a soft fade of its color. */
  readonly variant?: 'line' | 'area';
}

export interface BarChartProps extends CartesianChartProps {
  /** One bar per category with the series stacked, instead of side by side. */
  readonly stacked?: boolean;
}

export interface DonutChartProps extends ChartBase {
  readonly parts: readonly ChartPart[];
  /** Caption under the total in the middle; defaults to "Total". */
  readonly totalLabel?: CopyText;
}

/** Ranked horizontal bars with the label on the bar and the value at its end (top pages, top items). */
export interface BarListProps extends ChartBase {
  readonly parts: readonly ChartPart[];
}

/** A small trend line with no axes. Decorative: the figure it accompanies says what it means. */
export interface SparklineProps {
  readonly values: readonly number[];
  /** Series slot (1-based) for the line color; defaults to 1. */
  readonly series?: number;
}

/** Which way is good news for a figure: a rise (revenue), a fall (errors) or neither (volume). */
export type ChangeIntent = 'increase' | 'decrease' | 'neutral';

/** A headline figure: the value, its change against a previous period and an optional sparkline. */
export interface StatProps {
  readonly value: number;
  readonly format?: ValueFormat;
  /** Fractional change (0.12 = +12%); omit when there is nothing to compare with. */
  readonly change?: number;
  readonly changeIntent?: ChangeIntent;
  /** What the change compares with ("vs previous 30 days"); defaults to "vs previous period". */
  readonly changeLabel?: CopyText;
  readonly trend?: readonly number[];
}

/**
 * A labelled measure towards a target (role meter): label, "value of target" and a filled track. With a `percent`
 * format the text is the share of `max` instead ("25%").
 */
export interface MeterProps {
  /** Data or copy. */
  readonly label: ReactNode;
  readonly value: number;
  readonly max: number;
  readonly format?: ValueFormat;
}

export interface ActivityItemData {
  readonly id: string;
  /** Data or copy. */
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  /** ISO-8601 timestamp; shown as a short date and time in the catalog's locale. */
  readonly at: string;
  readonly tone?: Tone;
}

/** A short feed of events, newest first: a toned dot on a quiet line, the title, an optional detail and the time. */
export interface ActivityListProps {
  readonly items: readonly ActivityItemData[];
}

/** A highlighted message: an insight, a tip, a warning (an icon follows the tone unless `icon` is set). */
export interface CalloutProps {
  readonly children: ReactNode;
  readonly title?: ReactNode;
  readonly tone?: Tone;
  readonly icon?: IconName;
}

/**
 * Relative width of a Tile in a DashboardGrid: a quarter, half, three quarters or the whole row on wide layouts;
 * medium and compact layouts have two columns (`sm` takes one, every other size the whole row).
 */
export type TileSize = 'sm' | 'md' | 'lg' | 'full';

/**
 * One dashboard widget: a raised panel with a title (its section heading), an optional description and an
 * action at the inline end, then its content. Charts inside are named by the title.
 */
export interface TileProps {
  /** Data or copy. */
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly children: ReactNode;
  readonly size?: TileSize;
  /** Heading level of the title (2 under a page h1). */
  readonly headingLevel?: 2 | 3 | 4;
  /** A control at the title's inline end (a Menu, an IconButton). */
  readonly action?: ReactNode;
  /**
   * `neutral` (default): the raised panel. Any other tone tints the tile with that tone's subtle fill (an
   * information bubble: an insight, a warning) and shows its icon before the title; text keeps the regular ink.
   */
  readonly tone?: Tone;
  /** Replaces the tone's icon (a toned tile shows one by default; a neutral tile shows one only when set). */
  readonly icon?: IconName;
}

/** The dashboard layout: Tiles flow in reading order across responsive columns (see TileSize). */
export interface DashboardGridProps {
  readonly children: ReactNode;
  readonly 'aria-label'?: CopyText;
}

/**
 * A server-composed widget (src/api/contract: `DashboardWidget`) rendered as a Tile: the widget's `kind` picks
 * the library component (stat → Stat, timeseries → Line/BarChart, breakdown → Donut/BarList, goals → Meters,
 * activity → ActivityList, table → Table, note → toned text), its `size` the Tile width. Put it in a
 * DashboardGrid. A new kind is a contract type plus one renderer entry in packages/ui/src/Widget.
 */
export interface WidgetProps {
  readonly widget: DashboardWidget;
}

/* ───────────────────────────── chat kit ───────────────────────────── */
/*
 * Conversation parts (packages/chat-ui/src), shared by the assistant chat and messenger mode. They are presentational: data
 * arrives as props shaped like the contract (src/api/contract messages, conversations, people) and every action is
 * a callback. Names, handles and message text are DATA, rendered as given; every other word is catalog copy.
 */

/** Someone as the chat kit draws them. */
export interface ChatPerson {
  readonly id: string;
  /** Display name: data, rendered as given. */
  readonly name: string;
  /** A picture (a blob: or same-origin URL, e.g. from `ApiClient.fetchImage`); the initials show until it loads. */
  readonly avatarSrc?: string;
  /** Shown when there is no picture. Default: the first letter of the name. */
  readonly initials?: string;
}

/**
 * How a message row looks. Pick it from the conversation kind and the author: in an `assistant` conversation,
 * `assistant` for model output and `user` for the person's words; in `direct`/`group`/`channel` conversations,
 * `incoming` for other people (and bots) and `outgoing` for the signed-in user.
 */
export type MessageFrameVariant = 'assistant' | 'user' | 'incoming' | 'outgoing';

/** `compact` takes less space between and inside messages (the `compactMessages` setting). */
export type MessageDensity = 'comfortable' | 'compact';

/**
 * MessageFrame — the row shell every message uses. `assistant`: open on the page like a letter, the small mark
 * beside its first line. `user`: a soft bubble at the inline end. `incoming` / `outgoing`: messenger bubbles at the
 * start (with the author's avatar and name on the first message of a group) or at the end. Under the body sit the
 * attachments, the reactions and one bar: the `footer` (a status: DeliveryStatus, what a streaming reply is doing, a
 * failure with Retry), the `actions`, then the time.
 *
 * The author is the message's heading (visually hidden where the bubble or the mark already says who wrote
 * it), so it names an enclosing `<article>` (`authorId`) and heading navigation stops at each message. The time is
 * in the DOM in every state, so it can describe the article (`timeId`); `showTimestamp={false}` only hides it from
 * view. Cheap by design for virtualized timelines: no context, no effects, no state.
 *
 * Use when: rendering one message of a conversation, in any kind of conversation.
 * Don't use when: showing a message outside its thread (a search hit, a notification: use Text or ActivityList), or
 * quoting one inside another message (use QuotedMessage).
 */
export interface MessageFrameProps {
  readonly variant: MessageFrameVariant;
  /** Who wrote it: the message's heading and accessible name ("You", the assistant, a person's name). */
  readonly author: CopyText;
  /** Id of the author heading (an enclosing article's `aria-labelledby`). */
  readonly authorId?: string;
  /** 2 (default) under the conversation's h1; 3 inside a thread panel whose title is the h2. */
  readonly headingLevel?: 2 | 3;
  /** When it was written (ISO-8601): the time today, the date and time before today. */
  readonly time?: string;
  /** Id of the `<time>` (an enclosing article's `aria-describedby`). */
  readonly timeId?: string;
  /** false: the time stays in the DOM for assistive technology but is not shown (the `showTimestamps` setting). */
  readonly showTimestamp?: boolean;
  readonly density?: MessageDensity;
  /**
   * `assistant` only: the mark beside the reply (a `TagEye`: the logo, which watches while the reply is `busy`).
   * `brand` (the logo's own colours: the tags in the line ink, the red iris) or `accent` is the view's one accent
   * moment, so give it to the latest reply only; `ink` (default) everywhere else; `none` hides it; `space` hides it
   * but keeps its column, so a reply that follows another assistant message (the mark appears once per run) lines up
   * with the first. A reply without its mark shows its own working sign in the `footer` (SwellIndicator).
   */
  readonly mark?: 'brand' | 'accent' | 'ink' | 'none' | 'space';
  /** Messenger variants: the first message of a group shows the avatar (`incoming`) and the visible name. Default true. */
  readonly groupStart?: boolean;
  /** `incoming`: the author's picture or initials beside the first message of a group (decorative: the name says it). */
  readonly avatar?: Pick<AvatarProps, 'src' | 'initials' | 'icon' | 'tone'>;
  /**
   * The message itself (rendered markdown or text). Marked `data-message-content`. Omit (or null) for a message
   * without text, such as a voice message alone: no empty bubble is drawn, only its attachments.
   */
  readonly children?: ReactNode;
  /** The message this one replies to (a QuotedMessage), above the body. */
  readonly quote?: ReactNode;
  /** Files sent with it, under the body. */
  readonly attachments?: ReactNode;
  /** A ReactionBar, and a ThreadSummaryChip if the message starts a thread. */
  readonly reactions?: ReactNode;
  /** The status at the start of the bar: DeliveryStatus, the streaming watcher, a failure with Retry. */
  readonly footer?: ReactNode;
  /** Actions on the message (small IconButtons), after the footer. */
  readonly actions?: ReactNode;
  /**
   * `quiet`: with a mouse, the bar shows only while the message (or the element around it) is hovered or holds
   * focus, keeping its space; touch screens always show it. Default `always`.
   */
  readonly barVisibility?: 'always' | 'quiet';
  /**
   * In progress (a streaming reply): the mark watches (morphing into the eye and back when it ends), the bar holds
   * the footer only and the time is visually hidden.
   */
  readonly busy?: boolean;
  /**
   * False: a `busy` row's mark shows the eye at once instead of opening from the logo: the reply was running before the
   * row was drawn (a chat opened mid-reply), so nothing starts. Default true.
   */
  readonly markOpens?: boolean;
  /** `glide`: the row rises in as it arrives. Only for genuinely new messages, never for a remounted row. */
  readonly entrance?: 'none' | 'glide';
}

/** One message as MessageGroup sees it. */
export interface MessageGroupItem {
  readonly id: string;
  /** Who wrote it (`MessageAuthor.id`). */
  readonly authorId: string;
  /** ISO-8601. */
  readonly time: string;
}

/**
 * MessageGroup — consecutive messages from one author within a few minutes, drawn as one group: tighter spacing
 * inside, the usual space between groups. It tells each message whether it starts or ends its group, so the frame
 * shows the avatar and the name once. For a virtualized timeline (one row per message) use `startsMessageGroup()`
 * per row instead.
 *
 * Use when: a short, non-virtualized list of messenger messages (a thread panel, a preview).
 * Don't use when: the list is virtualized (use `startsMessageGroup()`), or the conversation is with the assistant
 * (each reply stands alone).
 */
export interface MessageGroupProps<T extends MessageGroupItem> {
  readonly items: readonly T[];
  /** Two messages from one author belong to one group when they are at most this far apart. Default 5. */
  readonly withinMinutes?: number;
  readonly density?: MessageDensity;
  /** Renders one message (a MessageFrame), told where it sits in its group. */
  readonly children: (item: T, place: { readonly groupStart: boolean; readonly groupEnd: boolean }) => ReactNode;
}

/**
 * DaySeparator — a quiet line with the day between messages: "Today", "Yesterday", the weekday within the past
 * week, otherwise the date (from Intl, in the catalog's locale). A `separator` named by that day.
 *
 * Use when: the messages of a conversation cross midnight; put one before the first message of each day.
 * Don't use when: separating unread messages (use UnreadDivider) or sections of a page (use space and headings).
 */
export interface DaySeparatorProps {
  /** Any moment of the day (ISO-8601), read in the user's time zone. */
  readonly date: string;
  /** "Now", for the relative words. Default: the current time. */
  readonly now?: Date;
}

/**
 * UnreadDivider — "New messages" (or "3 new messages") in the accent ink, before the first unread message. A
 * `separator` named by its words.
 *
 * Use when: a conversation opens with unread messages, before the first of them (from `lastReadMessageId`).
 * Don't use when: marking days (use DaySeparator) or counting unread conversations (use Badge in the list).
 */
export interface UnreadDividerProps {
  /** How many messages are unread; omit to say "New messages". */
  readonly count?: number;
}

/**
 * TypingIndicator — who is writing right now: the watcher (compact) and "Robin is typing…" or "3 people are
 * typing…". Renders nothing when nobody is. Not a live region: typing changes too often to announce.
 *
 * Use when: realtime `typing` events say other people are writing in the open conversation.
 * Don't use when: a reply from the assistant is streaming (the reply's own mark watches: MessageFrame's `busy`).
 */
export interface TypingIndicatorProps {
  /** The names of who is typing (data), most recent first. */
  readonly people: readonly string[];
}

/** One emoji's reactions, with who reacted when the server says. */
export interface ReactionData extends ReactionSummary {
  /** Display names of the people who reacted (data), without the signed-in user (`reactedByMe` adds "You"). */
  readonly reactors?: readonly string[];
}

/**
 * ReactionBar — the reactions under a message: one pill per emoji with its count, pressed when you reacted
 * (pressing toggles yours), and a button that opens the EmojiPicker to add one. A toolbar: one tab stop, arrow keys
 * move between the pills. Each pill's name says the emoji, the count and who reacted.
 *
 * Use when: a message has reactions, or reacting is offered.
 * Don't use when: rating a reply (FeedbackButtons (planned)) or choosing one of a few options (SegmentedControl).
 */
export interface ReactionBarProps {
  /** Most used first (the contract's order). */
  readonly reactions: readonly ReactionData[];
  /** Adds or removes the signed-in user's reaction with this emoji. */
  readonly onToggle: (emoji: string) => void;
  /** Adds a reaction picked in the EmojiPicker. Omit to hide the add button. */
  readonly onAdd?: (emoji: string) => void;
  /** The picker's "Recently used" row (the app persists it). */
  readonly recentEmoji?: readonly string[];
}

/**
 * EmojiPicker — a curated set of common emoji in categories, with search by name and a "Recently used" category.
 * The names and keywords are copy (they are announced) but live in a lazily loaded catalog module, so they never
 * weigh on the main bundle. The emoji form a grid: arrow keys, Home/End and Ctrl+Home/End move; Enter picks.
 * ArrowDown in the search field moves into the grid.
 *
 * Use when: the user picks one emoji (a reaction; inserting one into the composer).
 * Don't use when: choosing among a few fixed reactions (use buttons) or picking an icon (icons are not content).
 */
export interface EmojiPickerProps {
  readonly onSelect: (emoji: string) => void;
  /** Recently used emoji, most recent first. The app keeps the list: update it in `onSelect`. */
  readonly recent?: readonly string[];
  /** Focus the search field when it mounts (inside a popover). */
  readonly autoFocus?: boolean;
}

/** Someone who can be mentioned. */
export interface MentionCandidate extends ChatPerson {
  /** The handle without the "@" (data). */
  readonly handle: string;
}

/**
 * Where MentionSuggest opens: an element (the field), or a virtual element such as `useCaretAnchor()` returns (the
 * caret's box in a text area).
 */
export type MentionAnchor = RefObject<Element | null> | (() => { getBoundingClientRect: () => DOMRect } | null);

/**
 * MentionSuggest — the list of people that opens while the user types "@" in a TextArea or ComposerField: avatar,
 * name and handle. Focus stays in the field (the list is its `aria-activedescendant`); `useMentionSuggest()` gives
 * the field its keyboard (Up/Down, Enter or Tab to pick, Escape to close) and ARIA, and `findMentionQuery()` finds
 * the "@query" before the caret. The caller filters `candidates` by the query.
 *
 * Use when: completing a mention in a message field.
 * Don't use when: picking from a list in a form (Select; a Combobox (planned)) or searching people (a page).
 */
export interface MentionSuggestProps {
  readonly open: boolean;
  /** The people matching the query, best first (at most about 8). */
  readonly candidates: readonly MentionCandidate[];
  /** The highlighted candidate (`useMentionSuggest().activeIndex`). */
  readonly activeIndex: number;
  /** The listbox id (`useMentionSuggest().listId`). */
  readonly listId: string;
  readonly onSelect: (candidate: MentionCandidate) => void;
  /** Closes it (a press outside, Escape). */
  readonly onClose: () => void;
  readonly anchor: MentionAnchor;
  /** Results are on their way: "Searching…" instead of "No one matches". */
  readonly loading?: boolean;
}

/**
 * EditingBar — above the composer while a message of yours is edited: an edit mark, a title ("Editing your
 * message"), one line on what Send will do, and Cancel.
 *
 * Use when: the composer holds a sent message's words to send again (every chat's Edit).
 * Don't use when: replying to a message (use ReplyPreview).
 */
export interface EditingBarProps {
  /** "Editing your message". */
  readonly title: CopyText;
  /** What Send will do here: it depends on the chat (a version kept, the chat taken back, saved for everyone). */
  readonly description: CopyText;
  /** The Cancel button's words. */
  readonly cancelLabel: CopyText;
  readonly onCancel: () => void;
}

/** Where a chat's voice turn is (VoiceBar). `waiting`: between turns while the reply is written. */
export type VoiceBarPhase = 'starting' | 'listening' | 'transcribing' | 'waiting' | 'speaking' | 'ready';

/**
 * VoiceBar — above a chat's composer while the person talks instead of typing: a microphone mark, where the turn is
 * ("Listening" with its clock and level, "Writing down what you said…", "Reading the reply aloud"), the one action
 * that phase needs (Send, Stop reading, Talk), Cancel while a turn is open, the read-aloud toggle and Close. A
 * problem with the last turn (the microphone refused, nothing heard) shows in place of the status, and Talk stays.
 *
 * Use when: a chat's voice turns (the words become an ordinary message).
 * Don't use when: recording a voice message to send as audio (VoiceRecorder), or a full voice conversation
 * (VoiceStage).
 */
export interface VoiceBarProps {
  readonly phase: VoiceBarPhase;
  /** Names the bar ("Voice"). */
  readonly label: CopyText;
  /** Where the turn is, in words ("Listening", "Reading the reply aloud"). */
  readonly status: CopyText;
  /** Why the last turn was not sent; shown instead of `status` (null or absent: none). */
  readonly problem?: CopyText | null;
  /** When the recording started (`Date.now()`), while listening: the clock counts from it. */
  readonly startedAt?: number | null;
  /** The microphone's level now (0…1), read once per animation frame while listening. */
  readonly level?: () => number;
  readonly sendLabel: CopyText;
  readonly onSend: () => void;
  readonly cancelLabel: CopyText;
  readonly onCancel: () => void;
  readonly talkLabel: CopyText;
  readonly onTalk: () => void;
  readonly stopReadingLabel: CopyText;
  readonly onStopReading: () => void;
  /** The read-aloud toggle; absent where the device cannot speak. */
  readonly readAloud?: { readonly label: CopyText; readonly on: boolean; readonly onChange: (on: boolean) => void };
  readonly closeLabel: CopyText;
  readonly onClose: () => void;
}

/**
 * ReplyPreview — above the composer while the user writes a reply: "Replying to Robin", a line of the quoted
 * message, and a button that cancels the reply.
 *
 * Use when: the composer is in reply mode (messenger quote-reply).
 * Don't use when: showing the quote inside a sent message (use QuotedMessage).
 */
export interface ReplyPreviewProps {
  /** The quoted message's author (data). */
  readonly author: string;
  /** Plain text of the quoted message (data); shown on one line. */
  readonly excerpt: string;
  readonly onCancel: () => void;
}

/**
 * QuotedMessage — the message a reply quotes, inside the reply: its author and up to two lines. With `onJump` the
 * quote is a button that goes to the original message.
 *
 * Use when: a message has `replyToId` (put it in MessageFrame's `quote`).
 * Don't use when: the composer is preparing a reply (use ReplyPreview).
 */
export interface QuotedMessageProps {
  readonly author: string;
  readonly excerpt: string;
  /** Goes to the original message. Omit when it is gone or cannot be reached. */
  readonly onJump?: () => void;
}

/**
 * ThreadSummaryChip — the replies hanging off a message: participants' avatars, "3 replies · last reply 5 min.
 * ago", as a button that opens the thread.
 *
 * Use when: a message has a `thread` (put it in MessageFrame's `reactions` slot, after the ReactionBar).
 * Don't use when: showing a reply count without a way to open the thread (use Text).
 */
export interface ThreadSummaryChipProps {
  readonly thread: ThreadSummary;
  /** Some of the people who replied (up to three are drawn). */
  readonly participants?: readonly ChatPerson[];
  readonly onOpen: () => void;
  /** "Now", for the relative time. Default: the current time. */
  readonly now?: Date;
}

/** Where a sent message is. */
export type DeliveryState = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';

/**
 * DeliveryStatus — where the user's own message is: an icon and a word ("Sending…", "Sent", "Delivered", "Read"
 * with the readers' avatars, "Not sent" with Retry). Never colour alone.
 *
 * Use when: the footer of an `outgoing` message in messenger mode.
 * Don't use when: a reply from the assistant failed (the chat's failure badge and Retry) or a job's status
 * (StatusIndicator).
 */
export interface DeliveryStatusProps {
  readonly status: DeliveryState;
  /** `read`: who has read it (up to three avatars, then "+N"). */
  readonly readBy?: readonly ChatPerson[];
  /** `failed`: sends it again. */
  readonly onRetry?: () => void;
}

/**
 * AudioPlayer — a voice message or audio file: play/pause, a seek slider drawn as the waveform (or a plain track),
 * the elapsed and total time, and the playback speed (1×, 1.5×, 2×).
 *
 * Use when: an audio attachment or a recorded voice message is shown in a conversation.
 * Don't use when: the user is recording (use VoiceRecorder) or for video.
 */
export interface AudioPlayerProps {
  /** A blob: or same-origin URL. */
  readonly src: string;
  /** Names the player, e.g. "Voice message from Robin". */
  readonly label: CopyText;
  /** Length in seconds, when known before the file loads. */
  readonly duration?: number;
  /** Loudness samples from 0 to 1 (about 40), drawn as the waveform. Omit for a plain track. */
  readonly peaks?: readonly number[];
  /** A WebVTT captions file (a blob: or same-origin URL): the transcript, when the app has one. */
  readonly captions?: string;
}

/** What a finished recording hands back. */
export interface VoiceRecording {
  readonly blob: Blob;
  readonly mimeType: string;
  readonly durationMs: number;
}

/**
 * The recording backend VoiceRecorder drives. The library holds no recorder of its own: the app passes one (a
 * MediaRecorder implementation belongs in src/platform; tests and the gallery pass a fake).
 *
 * - `start()` asks for the microphone and starts capturing; it rejects when permission is refused or there is no
 *   microphone (the recorder then says so and returns to idle).
 * - `stop()` ends the capture and resolves with the recording.
 * - `cancel()` ends the capture and drops it.
 * - `level()` is the input level now, from 0 (silence) to 1; read once per animation frame while recording.
 */
export interface VoiceRecorderAdapter {
  start(): Promise<void>;
  stop(): Promise<VoiceRecording>;
  cancel(): void;
  level(): number;
}

/**
 * VoiceRecorder — records a voice message: a record button; while recording, the elapsed time, a live level meter,
 * Cancel and Stop. The start and the end are announced. The audio itself comes from the injected `adapter`.
 *
 * Use when: the composer offers voice messages.
 * Don't use when: playing audio back (use AudioPlayer).
 */
export interface VoiceRecorderProps {
  readonly adapter: VoiceRecorderAdapter;
  readonly onRecorded: (recording: VoiceRecording) => void;
  readonly onCancel?: () => void;
  /** Stops by itself after this long. Default: 5 minutes. */
  readonly maxDurationMs?: number;
}

/** What a reply did to the document a DocumentCard shows. */
export type DocumentCardAction = 'created' | 'edited';

/**
 * DocumentCard — a document a reply wrote or changed, inside the reply: a document icon, its title, "Created" or
 * "Edited" with a short summary, and Open (the app shows it beside the conversation). An optional link offers
 * another place to open it. The card is a named group ("Created document Launch plan").
 *
 * Use when: a message refers to a document the assistant produced or edited (the contract's `document` part).
 * Don't use when: a file sent with a message (AttachmentTile), a web source (SourceList), or a tool's raw result
 * (ToolCallCard).
 */
export interface DocumentCardProps {
  /** The document's title (data); empty shows the catalog's "Untitled document". */
  readonly title: string;
  readonly action: DocumentCardAction;
  /** A short line on what the reply did (data), under the title. */
  readonly summary?: string;
  /** Opens the document (the canvas beside the conversation). */
  readonly onOpen: () => void;
  /** The Open button (focus returns to it when what it opened closes). */
  readonly openRef?: Ref<HTMLButtonElement>;
  /** A second place to open it: an in-app path and its label ("Open in Documents"). */
  readonly link?: { readonly to: string; readonly label: CopyText };
}

/** Where a voice conversation is: what the voice visuals and words show. */
export type VoiceActivity = 'connecting' | 'idle' | 'listening' | 'hearing' | 'thinking' | 'speaking' | 'paused';

/**
 * VoiceSwell — the voice mode's visual: three wave lines in the red thread, large, rising and falling with the loudness of
 * whoever is talking (`level`, read once per animation frame), drifting slowly while the assistant thinks, and still
 * while idle or paused. Under prefers-reduced-motion the lines hold still and only breathe in opacity. Decorative:
 * pair it with a VoiceStatus, which says the same in words.
 *
 * Use when: a live voice conversation needs a calm focal point (inside VoiceStage).
 * Don't use when: a reply is streaming as text (SwellIndicator), or a level must be read exactly (Meter).
 */
export interface VoiceSwellProps {
  readonly activity: VoiceActivity;
  /** The loudness now, 0…1 (the microphone while hearing, the voice while speaking). */
  readonly level?: () => number;
  readonly size?: 'md' | 'lg';
}

/**
 * VoiceStatus — the voice conversation's state in words ("Listening", "Thinking…", "Speaking"), with an optional
 * quieter hint of what the user can do now ("Hold the button to talk", "Talk to interrupt"). A change of state is
 * announced politely, once.
 *
 * Use when: beside a VoiceSwell, to say what it shows.
 * Don't use when: the status is a connection's (StatusIndicator) or a task's progress (ProgressBar).
 */
export interface VoiceStatusProps {
  readonly activity: VoiceActivity;
  /** Overrides the activity's words (an error, "Microphone off"). */
  readonly label?: CopyText;
  readonly hint?: CopyText;
}

/** One turn of a voice conversation as text. */
export interface VoiceTranscriptTurn {
  readonly id: string;
  readonly speaker: 'user' | 'assistant';
  /** Data: the words so far (replaced as they stream). */
  readonly text: string;
  /** Still arriving: shown with the watcher, and not yet announced. */
  readonly streaming?: boolean;
  /** Cut short: the user talked over it. */
  readonly interrupted?: boolean;
}

/**
 * VoiceTranscript — the words of a voice conversation, turn by turn, as they stream: a labelled scrolling region
 * that keeps the newest turn in view while the user has not scrolled away. Not a live region (streamed text is never
 * read out word by word); a finished assistant turn is announced once.
 *
 * Use when: showing what was said in a voice conversation (inside VoiceStage).
 * Don't use when: showing a text conversation (the chat timeline, MessageFrame) or a recording's captions
 * (VideoPlayer, AudioPlayer `captions`).
 */
export interface VoiceTranscriptProps {
  readonly label: CopyText;
  readonly turns: readonly VoiceTranscriptTurn[];
  /** Shown while there are no turns yet ("Say something to start"). */
  readonly empty?: CopyText;
  /** Who the user and the assistant are called (defaults: "You", "Assistant"). */
  readonly userName?: CopyText;
  readonly assistantName?: CopyText;
}

/** A voice the assistant can speak with (data from the server). */
export interface SpeechVoiceOption {
  readonly id: string;
  /** Its name, as catalog text (`t('…', { name })`). */
  readonly label: CopyText;
}

/**
 * SpeechControls — how the spoken reply plays: Pause / Resume, the speed (a Select of `rates`, "1.25×") and, with
 * `voices`, which voice speaks. A group named "Playback".
 *
 * Use when: speech is played to the user as it is generated (voice mode).
 * Don't use when: playing a recording with a timeline (AudioPlayer, VideoPlayer).
 */
export interface SpeechControlsProps {
  readonly paused: boolean;
  readonly onPausedChange: (paused: boolean) => void;
  readonly rate: number;
  /** Default 0.75, 1, 1.25, 1.5. */
  readonly rates?: readonly number[];
  readonly onRateChange: (rate: number) => void;
  readonly voices?: readonly SpeechVoiceOption[];
  readonly voice?: string;
  readonly onVoiceChange?: (voiceId: string) => void;
  /** Nothing to play yet: Pause is disabled (the speed and voice stay choosable). */
  readonly idle?: boolean;
}

/**
 * VoiceStage — the full-screen voice conversation (a CoverSurface in the calm tone): the VoiceSwell and VoiceStatus
 * at the centre, the VoiceTranscript under them, then the `controls` slot (a PushToTalkButton, the mode switch, Mute)
 * and the `playback` slot (SpeechControls), and End. Closing it (End, Escape, Close) calls `onEnd`.
 *
 * Use when: the user talks with the assistant by voice.
 * Don't use when: recording a voice message to send (VoiceRecorder) or in a call with people (CallStage).
 */
export interface VoiceStageProps {
  readonly open: boolean;
  readonly onEnd: () => void;
  /** Names the surface ("Voice conversation"). */
  readonly title: CopyText;
  readonly activity: VoiceActivity;
  readonly level?: () => number;
  readonly statusLabel?: CopyText;
  readonly hint?: CopyText;
  readonly turns: readonly VoiceTranscriptTurn[];
  readonly transcriptLabel: CopyText;
  readonly transcriptEmpty?: CopyText;
  /** The talk controls (PushToTalkButton, a SegmentedControl for the mode, a Mute toggle). */
  readonly controls: ReactNode;
  /** The playback controls (SpeechControls). */
  readonly playback?: ReactNode;
  /** A message above the controls (a Callout: the microphone was refused). */
  readonly notice?: ReactNode;
  /** The End button's words (default "End"). */
  readonly endLabel?: CopyText;
}

/**
 * MediaStreamView — a live camera or screen (a MediaStream) drawn in a box: `fit` `cover` fills it (a face),
 * `contain` shows all of it (a shared screen); `mirrored` flips the user's own camera. Silent unless `audible`.
 * Decorative: the tile or region around it says whose it is.
 *
 * Use when: showing a live stream (inside CallTile).
 * Don't use when: playing a recorded video (VideoPlayer) or a picture (Avatar, Lightbox).
 */
export interface MediaStreamViewProps {
  readonly stream: MediaStream | null;
  readonly fit?: 'cover' | 'contain';
  readonly mirrored?: boolean;
  /** Plays the stream's sound (a remote participant). Default false. */
  readonly audible?: boolean;
}

/**
 * CallTile — one participant in a call: their camera or shared screen (a MediaStreamView) or, with the camera off,
 * their Avatar on a quiet surface; a label with the name, a muted microphone and a status ("Ringing…"); a ring in
 * the accent ink while they speak. A group named with all of it ("Sam Rivera, speaking, muted").
 *
 * Use when: showing a call's participants (inside CallGrid, CallDock).
 * Don't use when: showing a person outside a call (Avatar, ProfileCard).
 */
export interface CallTileProps {
  /** Data: the participant's name. */
  readonly name: string;
  /** The live video (camera or screen); without it, or with `video` false, the avatar shows. */
  readonly stream?: MediaStream | null;
  readonly video?: boolean;
  readonly avatar?: Omit<AvatarProps, 'label' | 'size' | 'presence'>;
  readonly muted?: boolean;
  readonly speaking?: boolean;
  /** The user's own tile: mirrored camera, "(you)" in the name. */
  readonly self?: boolean;
  /** `screen`: a shared screen (shown whole, named "Sam Rivera's screen"). */
  readonly kind?: 'camera' | 'screen';
  readonly size?: 'grid' | 'featured' | 'mini';
  /** A state instead of media ("Ringing…", "Connecting…"). */
  readonly status?: CopyText;
  /** Plays the stream's sound (remote participants). */
  readonly audible?: boolean;
}

/** A person in a call header or a ringing card. */
export interface CallPerson {
  readonly id: string;
  /** Data: the name. */
  readonly name: string;
  readonly avatar?: Omit<AvatarProps, 'label' | 'size' | 'presence'>;
}

/**
 * CallerIdentity — who a call is with: the avatar (or the stacked avatars of a group), the name or the group's
 * title, and a detail line under it (a slot: "Incoming video call", an ElapsedTime).
 *
 * Use when: naming the other side of a call (IncomingCall, CallDock, an outgoing call).
 * Don't use when: a person's profile (ProfileCard) or an author in a message (MessageFrame).
 */
export interface CallerIdentityProps {
  /** Data: the person's name, or the group conversation's title. */
  readonly title: string;
  readonly people: readonly CallPerson[];
  readonly detail?: ReactNode;
  readonly size?: 'md' | 'lg';
}

/**
 * CallDock — a call minimised: a small floating panel at the window's bottom end (above the bottom tabs) with a mini
 * tile (`preview`), who the call is with and its time, a few controls and Expand. The app stays usable underneath; a
 * region named by `label`.
 *
 * Use when: a call continues while the user works elsewhere in the app.
 * Don't use when: the call needs the user's attention (CallStage) or it is ringing (IncomingCall).
 */
export interface CallDockProps {
  readonly label: CopyText;
  /** Data: who the call is with. */
  readonly title: string;
  readonly detail?: ReactNode;
  /** A CallTile with `size="mini"`. */
  readonly preview?: ReactNode;
  readonly controls: readonly CallControlSpec[];
  readonly onExpand: () => void;
  /** Default: "Back to the call". */
  readonly expandLabel?: CopyText;
}

/**
 * CallStage — a call in full: a CoverSurface in the stage tone with the call's title and time, Minimise in the
 * header, the tiles (a CallGrid) as the body and CallControls at the bottom. Escape and Close minimise (`onMinimize`):
 * leaving is a control of its own.
 *
 * Use when: the user is in a call.
 * Don't use when: talking with the assistant (VoiceStage) or a call that should stay out of the way (CallDock).
 */
export interface CallStageProps {
  readonly open: boolean;
  readonly onMinimize: () => void;
  readonly title: CopyText;
  readonly detail?: ReactNode;
  /** The tiles (a CallGrid). */
  readonly children: ReactNode;
  readonly controls: readonly CallControlSpec[];
  readonly controlsLabel: CopyText;
  /** A message above the controls (a Callout: the camera was refused). */
  readonly notice?: ReactNode;
}

/** How a call ended, or that it is still going. */
export type CallOutcome = 'ongoing' | 'completed' | 'missed' | 'declined' | 'cancelled';

/**
 * CallLogEntry — a call in a conversation's history: the kind and the outcome in words with an icon ("Video call ·
 * 4:12", "Missed audio call", "Call in progress"), and an optional action (Call back, Join).
 *
 * Use when: a conversation shows a call that happened in it (a `call` message part).
 * Don't use when: a call is ringing or running (IncomingCall, CallDock).
 */
export interface CallLogEntryProps {
  readonly media: 'audio' | 'video';
  readonly outcome: CallOutcome;
  /** `incoming`: someone called the user (a missed call reads "Missed"); `outgoing`: the user called. */
  readonly direction: 'incoming' | 'outgoing';
  readonly durationMs?: number;
  readonly action?: { readonly label: CopyText; readonly icon?: IconName; readonly onPress: () => void };
}

/**
 * ImageOption — one picture to choose among others: a toggle button (aria-pressed) showing the image, ringed in the
 * accent ink when chosen, with an optional badge ("Upscaled"). While the bytes load it shows an ImagePlaceholder.
 *
 * Use when: one image of several is the one to act on (inside ImageVariations).
 * Don't use when: opening a picture (AttachmentTile, MediaTile) or picking a file (FileDropzone).
 */
export interface ImageOptionProps {
  /** A blob: or same-origin URL; null while it loads. */
  readonly src: string | null;
  /** Data: what the picture shows (its prompt). */
  readonly alt: string;
  /** The option's name ("Variation 2 of 4"). */
  readonly label: CopyText;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly badge?: CopyText;
  /** Width over height (default 1). */
  readonly aspect?: number;
}

/** One picture in an ImageVariations grid. */
export interface ImageVariation {
  readonly id: string;
  /** A blob: or same-origin URL; null while it loads. */
  readonly src: string | null;
  /** Data: what it shows. */
  readonly alt: string;
  readonly width: number;
  readonly height: number;
  readonly badge?: CopyText;
}

/**
 * ImageVariations — the pictures a generation produced, in a grid (two columns, one on narrow screens for a single
 * picture): ImageOptions to choose one (`onSelect`), and `pending` placeholders while more are coming (the group is
 * then `aria-busy`).
 *
 * Use when: generated images to pick from (an ImageGenerationCard).
 * Don't use when: the files of a message (AttachmentTile) or a gallery to browse (Grid of MediaTiles).
 */
export interface ImageVariationsProps {
  readonly label: CopyText;
  readonly images: readonly ImageVariation[];
  readonly selectedId?: string | null;
  readonly onSelect: (id: string) => void;
  /** Placeholders to show after the images, while they generate. */
  readonly pending?: number;
  /** The shape of the pending placeholders (width over height, default 1). */
  readonly pendingAspect?: number;
}

/**
 * ImageGenerationCard — one image generation: a card with the prompt as its title (data), a kind badge ("Upscale",
 * "Inpaint"), a meta line ("4 variations · Square"), the pictures (a slot: ImageVariations) and an ActionBar of what
 * the user can do with the chosen one. `status` `pending` marks it busy, `error` shows `error` under the prompt.
 *
 * Use when: a generated image result, in a reply or in an image studio's history.
 * Don't use when: a document the reply wrote (DocumentCard) or a file (FileTile).
 */
export interface ImageGenerationCardProps {
  /** Data: the prompt it answered. */
  readonly prompt: string;
  readonly kind?: CopyText;
  readonly meta?: CopyText;
  readonly children: ReactNode;
  readonly actions?: readonly ActionSpec[];
  readonly actionsLabel?: CopyText;
  readonly status?: 'pending' | 'complete' | 'error';
  readonly error?: CopyText;
  /** The prompt's heading level (default 3: inside a message or a section). */
  readonly headingLevel?: 2 | 3 | 4;
}

/** The painting tools of a MaskCanvas. */
export type MaskTool = 'brush' | 'eraser';

/** What a MaskCanvas hands out through its `ref`. */
export interface MaskCanvasHandle {
  /** Wipes the mask. */
  clear(): void;
  /** The mask as a PNG the size of the image: white where painted, transparent elsewhere (null when empty). */
  toBlob(): Promise<Blob | null>;
}

/**
 * MaskCanvas — paint a mask over a picture: the brush adds, the eraser takes away, shown as a tint over the image.
 * By pointer, or by keyboard while it has focus (arrows move the brush, Shift moves faster, Space paints where the
 * brush is). `frame` draws a crop frame of that shape over the middle. The mask comes out through `ref`.
 *
 * Use when: marking the part of an image to change (inpainting, inside ImageMaskEditor).
 * Don't use when: showing a picture (Lightbox) or drawing freely (not provided).
 */
export interface MaskCanvasProps {
  /** A blob: or same-origin URL. */
  readonly src: string;
  /** Data: what the picture shows. */
  readonly alt: string;
  /** The picture's size in pixels: the mask's resolution. */
  readonly width: number;
  readonly height: number;
  /** Names the painting surface ("Mask: paint what to change"). */
  readonly label: CopyText;
  readonly tool: MaskTool;
  /** The brush diameter as a share of the picture's width (0.02–0.25). */
  readonly brushSize: number;
  /** Whether anything is painted now. */
  readonly onChange?: (hasMask: boolean) => void;
  /** A crop frame of this shape (width over height), or none. */
  readonly frame?: number | null;
  /** False: the picture (and its frame) only, nothing to paint (a crop preview). Default true. */
  readonly interactive?: boolean;
  readonly ref?: Ref<MaskCanvasHandle>;
}

/**
 * ImageMaskEditor — the inpainting editor: a toolbar (Brush / Eraser, the brush size, Clear) over a MaskCanvas.
 * Controlled: the app keeps the tool and the size; the mask comes out through `ref`.
 *
 * Use when: the user marks what to change in a picture before an edit request.
 * Don't use when: only a crop or an extension is chosen (MaskCanvas with `frame`, or options alone).
 */
export interface ImageMaskEditorProps extends Omit<MaskCanvasProps, 'onChange'> {
  readonly onToolChange: (tool: MaskTool) => void;
  readonly onBrushSizeChange: (size: number) => void;
  readonly onMaskChange?: (hasMask: boolean) => void;
}

/**
 * MediaTile — one picture or video in a gallery: its preview (an ImagePlaceholder while it loads), a caption (data:
 * the prompt or the name) and a detail line; the preview opens it, and `actions` (a Menu) sit at the corner.
 *
 * Use when: browsing generated or uploaded media in a Grid.
 * Don't use when: files of every kind (FileTile), pictures to choose among (ImageVariations).
 */
export interface MediaTileProps {
  readonly src: string | null;
  /** Data: what it shows (and its caption). */
  readonly caption: string;
  readonly detail?: CopyText;
  readonly kind?: 'image' | 'video';
  /** Width over height of the preview (default 1). */
  readonly aspect?: number;
  readonly onOpen: () => void;
  readonly actions?: ReactNode;
}

/**
 * MediaTransport — the playback row of a player: Play/Pause (one button that keeps focus), the position slider
 * (drawn as a waveform with `peaks`), the time and the speed (1×, 1.5×, 2×), then an `extra` slot (captions,
 * full screen). Controlled: the player owns the media element.
 *
 * Use when: building a player for audio or video (AudioPlayer and VideoPlayer use it).
 * Don't use when: speech that streams without a timeline (SpeechControls).
 */
export interface MediaTransportProps {
  readonly playing: boolean;
  readonly onToggle: () => void;
  /** Seconds. */
  readonly position: number;
  readonly duration: number;
  readonly onSeek: (seconds: number) => void;
  readonly rate: number;
  readonly onRateCycle: () => void;
  readonly peaks?: readonly number[];
  readonly extra?: ReactNode;
}

/** One captions track of a video (WebVTT). */
export interface VideoCaptionTrack {
  /** A blob: or same-origin URL of the WebVTT file. */
  readonly src: string;
  /** BCP 47 language ("en"). */
  readonly language: string;
  /** Its name in the captions menu, as catalog text. */
  readonly label: CopyText;
}

/**
 * VideoPlayer — a video message or file: the picture (a poster until it plays), the MediaTransport row under it, a
 * Captions toggle when it has `captions` (on by default when `captionsOn`), and Full screen. A group named by
 * `label`; the video element has no controls of its own.
 *
 * Use when: a video to watch in place (a message's video, a gallery's).
 * Don't use when: a live call (MediaStreamView in a CallTile) or audio only (AudioPlayer).
 */
export interface VideoPlayerProps {
  /** A blob: or same-origin URL. */
  readonly src: string;
  readonly label: CopyText;
  readonly poster?: string;
  /** Seconds, when known before it loads. */
  readonly duration?: number;
  readonly width?: number;
  readonly height?: number;
  readonly captions?: readonly VideoCaptionTrack[];
  readonly captionsOn?: boolean;
}

/**
 * AppCard — an app a reply made or changed, inside the reply: an ItemCard with the app icon, its title, "Created" or
 * "Updated" with a summary, and Open (the chat shows it beside the conversation); an optional link to its page.
 *
 * Use when: a message refers to an app (the contract's `app` part).
 * Don't use when: a document (DocumentCard); apps in a gallery (AppTile).
 */
export interface AppCardProps {
  /** The app's title (data); empty shows "Untitled app". */
  readonly title: string;
  readonly action: AppPartAction;
  /** What the reply did (data). */
  readonly summary?: string;
  readonly onOpen: () => void;
  readonly openRef?: Ref<HTMLButtonElement>;
  /** Another place to open it: an in-app path and its label ("Open in Apps"). */
  readonly link?: { readonly to: string; readonly label: CopyText };
}

/** One option of a SuggestionPopup: its id and what it draws. */
export interface SuggestionOption {
  readonly id: string;
  readonly content: ReactNode;
}

/**
 * SuggestionPopup — the list that opens under the caret while the user types a trigger ("/") in a field, with the
 * field keeping focus: the list is the field's `aria-controls` listbox and the highlight its
 * `aria-activedescendant`; `useSuggestionList()` gives the field its keys. The count is announced.
 *
 * Use when: building an inline completion (PromptSuggest is one).
 * Don't use when: picking in a form (Combobox), jumping anywhere (CommandPalette).
 */
export interface SuggestionPopupProps {
  readonly open: boolean;
  /** `useSuggestionList().listId`. */
  readonly listId: string;
  readonly activeIndex: number;
  /** Names the listbox ("Saved prompts"). */
  readonly label: CopyText;
  readonly options: readonly SuggestionOption[];
  readonly onSelect: (index: number) => void;
  readonly onClose: () => void;
  readonly anchor: MentionAnchor;
  /** Shown (and announced) when there is no option. */
  readonly emptyText: CopyText;
  readonly loading?: boolean;
  readonly loadingText?: CopyText;
  /** Announces the count; called with the formatted number. */
  readonly countText?: (count: number) => CopyText;
  /**
   * The side it prefers (default `bottom`); it flips to the other one when the list does not fit there. A field
   * docked at the bottom of the screen (the composer) passes `top`.
   */
  readonly side?: 'top' | 'bottom';
}

/** A saved prompt as "/" lists it (data). */
export interface PromptCandidate {
  readonly id: string;
  readonly title: string;
  /** The start of its text. */
  readonly preview: string;
}

/**
 * PromptSuggest — the saved prompts that open while the user types "/" in a message field: title and a line of the
 * text; picking one puts its text in place of "/query" (`findSlashQuery()`, `applyPrompt()`,
 * `usePromptSuggest()`). Built on SuggestionPopup.
 *
 * Use when: inserting a saved prompt into the composer.
 * Don't use when: mentioning people (MentionSuggest) or running commands (CommandPalette).
 */
export interface PromptSuggestProps {
  readonly open: boolean;
  /** The prompts matching the query, best first. */
  readonly candidates: readonly PromptCandidate[];
  readonly activeIndex: number;
  readonly listId: string;
  readonly onSelect: (candidate: PromptCandidate) => void;
  readonly onClose: () => void;
  readonly anchor: MentionAnchor;
  readonly loading?: boolean;
  /** The side it prefers (SuggestionPopup's `side`). */
  readonly side?: 'top' | 'bottom';
}

/**
 * ContextMeter — how much of the model's context window a conversation fills, and what it has cost: a button with a
 * UsageRing and the share ("12%") that opens a popover with the tokens used of the window, input and output tokens
 * and the cost. From 80% it says "Almost full"; from 95% it suggests a new chat.
 *
 * Use when: in the composer's actions or a conversation header, for an assistant conversation with usage.
 * Don't use when: account-wide quotas (Meter) or a reply's own tokens.
 */
export interface ContextMeterProps {
  readonly usedTokens: number;
  readonly contextWindow: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  /** In millionths of `currency` (ISO 4217); null or absent: not priced. */
  readonly cost?: { readonly amountMicros: number; readonly currency: string } | null;
  /** `composer` (default): the ring and the share; `header`: also the word "Context". */
  readonly placement?: 'composer' | 'header';
}

/**
 * SafetyBanner — a warning over content the backend flagged but still shows: a toned Callout (warning; danger when
 * the classifier is sure, `level="high"`) with a title, a line of help, the flagged categories in words and actions
 * (Report). It says why; the content stays readable under it.
 *
 * Use when: an assistant reply (or any generated content) carries a `warn` safety verdict.
 * Don't use when: the content must be hidden until the user chooses (BlurredContent), it was not sent at all
 * (WithheldNotice), the right one by a verdict (SafetyGate), or a page-wide situation (Banner).
 */
export interface SafetyBannerProps {
  readonly title: CopyText;
  readonly description?: CopyText;
  /** The flagged categories in words; drawn as a list of facts. */
  readonly categories?: readonly CopyText[];
  /** How sure the classifier is. Default `medium`. */
  readonly level?: SafetyLevelName;
  readonly actions?: readonly ActionSpec[];
  /** Names the actions (default: the title). */
  readonly actionsLabel?: CopyText;
}

/**
 * BlurredContent — content hidden behind a blur until the user chooses to see it: a cover with what it is and why
 * (`notice`), "Show anyway" and optional actions (Report). While hidden the content is blurred, inert and hidden from
 * assistive technology, so nothing of it is read out; once shown, "Hide again" puts the cover back. Controlled with
 * `revealed`, or it keeps its own state (starting hidden).
 *
 * Use when: content a classifier or a person marked as sensitive that the user may still choose to see (a flagged
 * reply, a sensitive picture).
 * Don't use when: a warning over readable content (SafetyBanner), content the user may not see (WithheldNotice), a
 * message from a blocked person (BlockedNotice), or a spoiler of the user's own (Disclosure).
 */
export interface BlurredContentProps {
  readonly children: ReactNode;
  /** What is hidden and why ("This reply may describe violence"). */
  readonly notice: CopyText;
  readonly description?: CopyText;
  /** Default "Show anyway". */
  readonly revealLabel?: CopyText;
  /** Default "Hide again". */
  readonly hideLabel?: CopyText;
  readonly revealed?: boolean;
  readonly onRevealedChange?: (revealed: boolean) => void;
  /** Actions on the cover beside "Show anyway" (Report). */
  readonly actions?: readonly ActionSpec[];
}

/**
 * WithheldNotice — the quiet place of content that was not sent: a bordered note with the safety icon, a title, a
 * line of help and actions (Report, Learn more). It holds no content: there is nothing to reveal.
 *
 * Use when: the backend withheld a reply or a part of it (`withhold` safety verdict), or removed content after a
 * report.
 * Don't use when: the content is there but hidden (BlurredContent), a deleted message (the chat's deleted line), an
 * error (ErrorState, the message's failed status).
 */
export interface WithheldNoticeProps {
  readonly title: CopyText;
  readonly description?: CopyText;
  readonly actions?: readonly ActionSpec[];
}

/**
 * SafetyGate — content shown according to a safety verdict, the one place that decides: `none` shows it as it is,
 * `warn` under a SafetyBanner, `blur` behind a BlurredContent cover, `withhold` as a WithheldNotice (the content is
 * not rendered at all). Its words are the library's (`ui.safety.*`); the categories and actions are the caller's.
 *
 * Use when: rendering anything that may carry a safety verdict (an assistant reply, a generated picture).
 * Don't use when: one of the parts alone fits (a fixed warning: SafetyBanner), or the content is blocked by the
 * user rather than flagged (BlockedNotice).
 */
export interface SafetyGateProps {
  readonly action: SafetyActionName;
  /** Default `medium`. */
  readonly level?: SafetyLevelName;
  /** The flagged categories in words. */
  readonly categories?: readonly CopyText[];
  /** The content: never rendered for `withhold`. */
  readonly children: ReactNode;
  /** Actions on the notice (Report): on the banner, the cover and the withheld notice. */
  readonly actions?: readonly ActionSpec[];
  /**
   * `blur`: whether the content is shown, when the caller keeps it (a virtualized list that may unmount the row
   * keeps it across the remount). Omitted: the cover keeps its own.
   */
  readonly revealed?: boolean;
  readonly onRevealedChange?: (revealed: boolean) => void;
}

/**
 * BlockedNotice — a message from someone the user blocked, collapsed to one quiet line ("Message from a blocked
 * person") with Show / Hide. The message itself mounts only once shown (its markdown, pictures and players are not
 * even rendered before), and the line keeps its place in the conversation.
 *
 * Use when: the user blocked a message's author and the message is already in a conversation they share.
 * Don't use when: content flagged by the backend (SafetyGate), a deleted message (the chat's deleted line), or a
 * spoiler (Disclosure).
 */
export interface BlockedNoticeProps {
  /** Default "Message from a blocked person". */
  readonly label?: CopyText;
  /** Default "Show". */
  readonly showLabel?: CopyText;
  /** Default "Hide". */
  readonly hideLabel?: CopyText;
  /** The message, rendered once shown. */
  readonly children: ReactNode;
  readonly defaultShown?: boolean;
}

/* ── Approvals (packages/ui/src/Approval: the card, its parts, presets, registries; docs/recipes/build-your-own-approval.md) ── */

/**
 * A decision as an approval card sends it: exactly `RespondToApprovalRequest` (the approvals API) plus the request's
 * id, so the glue is one call: `api.respondToApproval(draft.approvalId, toRespondToApproval(draft))`.
 */
export interface ApprovalDecisionDraft {
  readonly approvalId: string;
  readonly actionId: string;
  readonly effect: ApprovalEffect;
  /** The hash of the arguments the person saw (`request.argsHash`): the server refuses a stale one. */
  readonly argsHash: string;
  readonly scope: ApprovalScope;
  /** Present when the person edited the arguments: approving runs exactly these. */
  readonly editedArgs?: ApprovalData;
  readonly comment?: string;
  /** A team's own extra data (a choice's answers, a plan's answered questions). */
  readonly payload?: ApprovalData;
}

/**
 * Sends a decision. May return a promise (its value is ignored): the card shows "Sending" while it runs and, when it
 * rejects, the error with Try again (the same decision is sent again).
 */
export type ApprovalDecisionHandler = (decision: ApprovalDecisionDraft) => unknown;

/** What a preview kind's component receives: its `data` (already checked by `accepts`) and the whole request. */
export interface ApprovalPreviewProps<D = unknown> {
  readonly data: D;
  readonly request: ApprovalRequest;
}

/**
 * A preview kind of the registry: how a request's `preview` of this kind is drawn. `accepts` checks the data's shape
 * at render time; data it refuses is drawn by the key-value fallback (a malformed request still shows what it holds).
 */
export interface ApprovalPreviewKind<D = unknown> {
  readonly component: ComponentType<ApprovalPreviewProps<D>>;
  readonly accepts: (data: unknown) => data is D;
  /** The card's icon for this kind when the preset has none of its own. */
  readonly icon: IconName;
}

/** How the registry draws an action button: by the action's `id` first, then by its effect (`effect:approve`). */
export interface ApprovalActionKind {
  readonly variant: 'primary' | 'secondary' | 'ghost' | 'danger';
  readonly icon?: IconName;
  /** The words of a known id (a custom action's `label` from the server wins over these). */
  readonly label?: () => CopyText;
  /** A single-key shortcut the approvals center binds (`a`, `r`): shown as a hint, never bound by the card. */
  readonly shortcut?: string;
}

/** What a field widget of the edit form receives. */
export interface ApprovalFieldWidgetProps {
  readonly name: string;
  readonly field: ApprovalFieldSchema;
  readonly label: CopyText;
  readonly value: unknown;
  readonly onChange: (value: unknown) => void;
  readonly error?: CopyText;
  readonly required?: boolean;
  readonly disabled?: boolean;
}

/** One risk level of the registry (KNOWN_APPROVAL_RISKS ship; a team adds its own). */
export interface ApprovalRiskLevel {
  readonly tone: Tone;
  readonly icon: IconName;
  readonly label: () => CopyText;
  /** Lowest first; an unknown level ranks above every known one. */
  readonly rank: number;
  /** May be approved in bulk and in one tap (only `low` in the template; the server decides in the end). */
  readonly bulk: boolean;
}

/** How a status is drawn: its tone and words. */
export interface ApprovalStatusLabel {
  readonly tone: Tone;
  readonly label: () => CopyText;
}

/** The ids of the presets the library ships. */
export type ApprovalPresetId =
  'confirm' | 'permission' | 'review-edit' | 'choice' | 'multi-step' | 'payment' | 'destructive';

/**
 * A preset: how an approval card is laid out and how careful it is. Plain data: override any field
 * (`defineApprovalPreset('payment', { comment: 'always' })`) or register a new one in the registry.
 */
export interface ApprovalPreset {
  readonly id: string;
  /** The card's kind word ("Approval", "Permission", "Payment"). */
  readonly kind: () => CopyText;
  /** The card's icon (null: the preview kind's). */
  readonly icon: IconName | null;
  /**
   * `buttons`: one button per action (and per offered scope); `choice`: the actions as choices with one Confirm;
   * `steps`: Review → Adjust (when there are fields) → Decide, one at a time.
   */
  readonly layout: 'buttons' | 'choice' | 'steps';
  /** The edit form (`fields`): `never`; `toggle` behind an Edit button; `open` from the start. */
  readonly edit: 'never' | 'toggle' | 'open';
  /** The comment box: `never`, `on_reject` (opens when a reject is chosen), `always`. */
  readonly comment: 'never' | 'on_reject' | 'always';
  /** Rejecting needs a comment, whatever the action says (the agent learns why). */
  readonly requireCommentOnReject: boolean;
  /** A confirmation before approving: the action's own (`confirm` of the action), or forced. */
  readonly confirm: 'action' | 'none' | 'typed' | 'hold';
  /** `danger`: the danger edge and a danger approve button; `attention`: the accent edge while pending. */
  readonly emphasis: 'attention' | 'danger';
  /** "Always" scopes: separate buttons ("Allow for this run"), or `never` offered. */
  readonly scopes: 'buttons' | 'never';
  /** Count down to `expiresAt` (and show the request as expired locally at zero). */
  readonly timer: boolean;
  /** Announce a new pending request politely, once per request. */
  readonly announce: boolean;
}

/**
 * The approval registries: preview kinds, action kinds, field widgets, risk levels, status words and presets. The
 * defaults are APPROVAL_REGISTRY; `extendApprovalRegistry(base, additions)` makes a new one and ApprovalProvider hands
 * it to every card below it (no global state: two apps in one page can register differently).
 */
export interface ApprovalRegistry {
  readonly previews: Readonly<Record<string, ApprovalPreviewKind>>;
  readonly actions: Readonly<Record<string, ApprovalActionKind>>;
  /** By `widget`, then `format`, then `enum` (key `enum`), then `type`. */
  readonly fields: Readonly<Record<string, ComponentType<ApprovalFieldWidgetProps>>>;
  readonly risks: Readonly<Record<string, ApprovalRiskLevel>>;
  readonly statuses: Readonly<Record<string, ApprovalStatusLabel>>;
  readonly presets: Readonly<Record<string, ApprovalPreset>>;
}

/** Additions to a registry (each map merged over the base's). */
export interface ApprovalRegistryAdditions {
  readonly previews?: Readonly<Record<string, ApprovalPreviewKind>>;
  readonly actions?: Readonly<Record<string, ApprovalActionKind>>;
  readonly fields?: Readonly<Record<string, ComponentType<ApprovalFieldWidgetProps>>>;
  readonly risks?: Readonly<Record<string, ApprovalRiskLevel>>;
  readonly statuses?: Readonly<Record<string, ApprovalStatusLabel>>;
  readonly presets?: Readonly<Record<string, ApprovalPreset>>;
}

/** ApprovalProvider — hands a registry (and a clock, for tests and the gallery) to every approval card below it. */
export interface ApprovalProviderProps {
  readonly registry: ApprovalRegistry;
  readonly children: ReactNode;
}

/** One button of a card, resolved: an action of the request with one scope. */
export interface ApprovalButton {
  /** `<actionId>` or `<actionId>:<scope>`. */
  readonly key: string;
  readonly action: ApprovalActionDef;
  readonly scope: ApprovalScope;
  readonly label: CopyText;
  readonly variant: ApprovalActionKind['variant'];
  readonly icon?: IconName;
  readonly shortcut?: string;
  /** The confirmation it needs before it acts (from the preset or the action). */
  readonly confirm: 'none' | 'typed' | 'hold';
}

/** Where a card is: the request's own status, or a local step while a decision is sent or after it failed. */
export type ApprovalCardPhase = ApprovalStatus | 'submitting' | 'error';

/** A confirmation in progress (a typed phrase or a hold), for one button. */
export interface ApprovalConfirmState {
  readonly button: ApprovalButton;
  readonly phrase: string;
  readonly typed: string;
  readonly ready: boolean;
}

/** useApproval's options. */
export interface UseApprovalOptions {
  readonly request: ApprovalRequest;
  /** A preset id or object (default: `pickApprovalPreset(request)`), with `overrides` over it. */
  readonly preset?: ApprovalPresetId | ApprovalPreset;
  readonly overrides?: Partial<ApprovalPreset>;
  /** Absent: read-only (no buttons). */
  readonly onDecision?: ApprovalDecisionHandler;
  /** Called once when the countdown reaches zero while still pending (the server expires it for real). */
  readonly onExpire?: () => void;
  /** Extra checks of the edited arguments (problems by field name), after the form's own (validateApprovalEdits). */
  readonly validate?: (args: ApprovalData) => Readonly<Record<string, CopyText>>;
  /** A decision is being sent by the caller (a sync handler whose result arrives later): the card waits, disabled. */
  readonly busy?: boolean;
  /** A clock (ms) for the countdown; default `Date.now`. */
  readonly now?: () => number;
}

/** useApproval's state and commands: everything a card (or a team's own UI) needs to decide a request. */
export interface ApprovalController {
  readonly request: ApprovalRequest;
  readonly preset: ApprovalPreset;
  readonly phase: ApprovalCardPhase;
  readonly pending: boolean;
  /** Whether the card can decide (pending, a handler, not sending). */
  readonly interactive: boolean;
  readonly buttons: readonly ApprovalButton[];
  /** The arguments as edited so far (the request's when untouched). */
  readonly args: ApprovalData;
  readonly edited: boolean;
  readonly editing: boolean;
  readonly setEditing: (editing: boolean) => void;
  readonly setArg: (name: string, value: unknown) => void;
  readonly resetArgs: () => void;
  /** Problems of the edited arguments by field name (shown once the person tried to approve, or as they type). */
  readonly problems: Readonly<Record<string, CopyText>>;
  readonly comment: string;
  readonly setComment: (comment: string) => void;
  readonly commentOpen: boolean;
  readonly commentRequired: boolean;
  readonly commentError: CopyText | null;
  /** The chosen action in the `choice` layout. */
  readonly choice: string | null;
  readonly setChoice: (key: string) => void;
  /** The step of the `steps` layout (0-based) and how many there are. */
  readonly step: number;
  readonly steps: readonly ('review' | 'adjust' | 'decide')[];
  readonly setStep: (step: number) => void;
  /** Milliseconds left before `expiresAt` (null: no expiry or no timer). */
  readonly remainingMs: number | null;
  readonly confirming: ApprovalConfirmState | null;
  readonly setConfirmText: (text: string) => void;
  readonly cancelConfirm: () => void;
  /** Chooses a button: opens its confirmation or comment when it needs one, else sends. */
  readonly choose: (key: string) => void;
  /** Sends the confirmation in progress (the typed phrase matches, or the hold completed). */
  readonly confirm: () => void;
  /** The last send's failure, and Try again. */
  readonly error: CopyText | null;
  readonly retry: () => void;
  /** The decision last sent (shown while the server's answer is on its way). */
  readonly sent: ApprovalDecisionDraft | null;
}

/**
 * ActionApprovalCard — an action waiting for a person: what it will do (the preview), who asks and why, the risk and
 * the countdown, then Approve / Reject (and the request's own buttons, "always" scopes, an edit form, a comment, a
 * typed or held confirmation), and afterwards who decided, how, and the execution's result. Any source: an agent's
 * tool call, an automation, a mail send, a payment, a coding command. The same record shows in the chat (an
 * `approval_request` part) and the approvals center; deciding in one updates the other.
 *
 * Use when: someone must approve, edit or reject an action before it runs, in a reply, a queue or a detail pane.
 * Don't use when: a coding agent's permission prompt (PermissionPrompt, built on this card's parts), a plan to review
 * before a long run (PlanApprovalCard), a plain yes/no about the user's own action (ConfirmDialog), or a team's own
 * layout (compose ApprovalCard's parts with useApproval).
 */
export interface ActionApprovalCardProps {
  readonly request: ApprovalRequest;
  /** Default: `pickApprovalPreset(request)` (payment → `payment`, critical or a delete → `destructive`, …). */
  readonly preset?: ApprovalPresetId | ApprovalPreset;
  /** Fields over the preset (`{ comment: 'always' }`). */
  readonly overrides?: Partial<ApprovalPreset>;
  /** Sends a decision. Absent: read-only. */
  readonly onDecision?: ApprovalDecisionHandler;
  readonly onExpire?: () => void;
  readonly validate?: UseApprovalOptions['validate'];
  /** Denser: the queue's detail on a phone. */
  readonly compact?: boolean;
  /** More content under the preview (a team's own context). */
  readonly children?: ReactNode;
  readonly now?: () => number;
}

/** ApprovalCard.Frame — the card's frame: a named group with the preset's edge while pending. */
export interface ApprovalCardFrameProps {
  readonly approval: ApprovalController;
  readonly compact?: boolean;
  readonly children: ReactNode;
}

/** ApprovalCard.Header — icon, kind and title; requester, tool, run and assignee; risk, dry-run and status words. */
export interface ApprovalCardHeaderProps {
  readonly approval: ApprovalController;
  /** Replaces the kind word (PermissionPrompt: "Permission"). */
  readonly kind?: CopyText;
  /** Replaces the title (PermissionPrompt: the target, in the mono face). */
  readonly title?: string;
  readonly mono?: boolean;
  /** Hide the requester line (a card whose context already says who asks). */
  readonly hideRequester?: boolean;
}

/** ApprovalCard.Preview — the request's preview through the registry (key-value for an unknown kind). */
export interface ApprovalCardPreviewProps {
  readonly request: ApprovalRequest;
}

/** ApprovalCard.Fields — the edit form over `fields` (each field by the registry's widget), with its problems. */
export interface ApprovalCardFieldsProps {
  readonly approval: ApprovalController;
}

/** ApprovalCard.Comment — the comment box (required for some actions: it says so, and why it is needed). */
export interface ApprovalCardCommentProps {
  readonly approval: ApprovalController;
}

/** ApprovalCard.Actions — the buttons (or choices, or the steps' Back/Next), the confirmation step, Try again. */
export interface ApprovalCardActionsProps {
  readonly approval: ApprovalController;
}

/** ApprovalCard.Status — after a decision: who decided, how (edited, scope, by policy or expiry) and the comment. */
export interface ApprovalCardStatusProps {
  readonly request: ApprovalRequest;
  /** Replaces the decided line (PermissionPrompt's "You allowed this once"). */
  readonly text?: CopyText;
}

/** ApprovalCard.Result — the execution: running, done (its result) or failed (its error). */
export interface ApprovalCardResultProps {
  readonly request: ApprovalRequest;
}

/** ApprovalCard.Timer — the countdown to `expiresAt` and what happens then. */
export interface ApprovalCardTimerProps {
  readonly approval: ApprovalController;
}

/**
 * ApprovalCard — the approval card's parts, to compose a card of your own with useApproval (ActionApprovalCard is
 * these in order): `ApprovalCard.Frame`, `.Header`, `.Preview`, `.Fields`, `.Comment`, `.Actions`, `.Status`,
 * `.Result`, `.Timer`.
 *
 * Use when: a team's own approval layout (a different order, its own context between the parts).
 * Don't use when: the standard card does (ActionApprovalCard), a plan (PlanApprovalCard).
 */
export interface ApprovalCardProps {
  readonly approval: ApprovalController;
  readonly children: ReactNode;
}

/**
 * PlanApprovalCard — a research (or any long) run's plan, before it starts: the steps (edit, reorder, add, remove),
 * the questions the agent has (answer them), the estimate, then Start / Reject. Approving sends the edited steps as
 * `editedArgs.steps` and the answers as `payload.answers`.
 *
 * Use when: an `approval_request` with a `plan` preview (`chat.researchRuns`).
 * Don't use when: any other request (ActionApprovalCard), a coding agent's to-do list (AgentPlanCard).
 */
export interface PlanApprovalCardProps {
  readonly request: ApprovalRequest;
  readonly onDecision?: ApprovalDecisionHandler;
  readonly now?: () => number;
}

/** One source of a research run, as SourcesProgressCard lists it. */
export interface ResearchSourceItem {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly status: 'queued' | 'reading' | 'read' | 'skipped';
}

/**
 * SourcesProgressCard — a research run at work: what it is doing now, how many sources it has read (of how many
 * planned), each source with its status and link, and Stop while it runs. Updates in place; the count is announced
 * politely as it grows, never every source.
 *
 * Use when: a `research_progress` part (`chat.researchRuns`), or any run that reads sources.
 * Don't use when: the finished answer's sources (CitationList / the citations under a reply), a background job's
 * steps (RunCard).
 */
export interface SourcesProgressCardProps {
  readonly title: string;
  /** What it is doing now ("Reading the AWS pricing page"). */
  readonly step: string;
  readonly status: 'running' | 'done' | 'cancelled' | 'failed';
  readonly sources: readonly ResearchSourceItem[];
  /** How many sources it plans to read (null: unknown). */
  readonly sourcesPlanned: number | null;
  /** Stops the run (absent: no Stop). */
  readonly onStop?: () => void;
}

// @gen:props:chat

/* ───────────────────────────── settings ───────────────────────────── */

export interface SettingsSectionProps {
  readonly id: string;
  /** 2 on a page under its h1; 3 inside a dialog, whose title is the h2. */
  readonly headingLevel?: 2 | 3;
  readonly title: CopyText;
  readonly description?: CopyText;
  readonly children: ReactNode;
}

export interface SettingRowProps {
  readonly children: ReactNode;
  readonly description?: CopyText;
}

/* ───────────────────────────── host ───────────────────────────── */

/**
 * What the library needs from the platform adapter (src/platform `Platform` satisfies it). External links
 * open through `openExternal` and copy buttons write through `copyText`, so each has ONE implementation and
 * one policy for the whole app (message copy and code copy alike; markdown links and every other link).
 */
export interface UiHost {
  /** Opens an http(s)/mailto URL outside the app after the external-URL allowlist; false when refused. */
  openExternal(url: string): Promise<boolean>;
  /** Writes to the clipboard. Call it synchronously inside the user gesture (Safari/WKWebView reject later). */
  copyText(text: string): Promise<boolean>;
}

/**
 * The handlers an in-app link (Link, NavItem, HoverCard) puts on its `<a>` (and a VirtualList row with a
 * `rowIntent` on its option) to report that the user may be about to follow it: the pointer resting on it, keyboard focus, a touch or a press. What they do is the app's business
 * (src/app/prefetch: load the destination's code and data early); `cancel` drops anything still pending (a hover
 * timer) and runs when the link unmounts or changes its destination.
 */
export interface LinkIntentHandlers {
  readonly onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerLeave: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  readonly onFocus: (event: FocusEvent<HTMLElement>) => void;
  readonly onTouchStart: (event: TouchEvent<HTMLElement>) => void;
  readonly cancel: () => void;
}

/** UiProvider's `linkIntent`: makes the handlers for one link to `to` (an in-app path from `paths.*`). */
export interface LinkIntent {
  handlersFor(to: string): LinkIntentHandlers;
}

/**
 * A control that opens one record of the page on screen (a Link to `?person=<id>`, a FileTile): `intent` makes its
 * handlers from `key` (the record's id), as VirtualList's `rowIntent` does from a row's key. The app passes its
 * `useRowIntent(…)`; an undefined `intent` (no prefetcher) reports nothing.
 */
export interface OpenIntent {
  readonly intent: LinkIntent | undefined;
  readonly key: string;
}

export interface UiProviderProps {
  readonly children: ReactNode;
  /**
   * The app's platform adapter (the composition root passes `services.platform`). Without it the library
   * uses the same adapter through getPlatform(), and the web adapter until that has resolved.
   */
  readonly host?: UiHost;
  /** What in-app links report the user's intent to (the composition root passes the prefetcher's). None: nothing. */
  readonly linkIntent?: LinkIntent | undefined;
}
