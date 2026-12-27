/**
 * How other people and agents look in the editor (A4g.10): each person's cursor with their name, the text they have
 * selected, and the regions agents hold. Pure CodeMirror: two fields fed by effects (positions are already the
 * document's) and mapped through every change in between, and the filter that keeps a person's typing out of a claim.
 */
import {
  Annotation,
  EditorState,
  StateEffect,
  StateField,
  type Extension,
  type Range,
  type Transaction,
} from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import type { CollabClaim, CollabPerson } from './collab-types.ts';

export const SLOTS = 6;

/** Marks a transaction that carries someone else's change (never echoed back as the user's own). */
export const remoteChange = Annotation.define<boolean>();

class CursorWidget extends WidgetType {
  readonly #person: CollabPerson;

  constructor(person: CollabPerson) {
    super();
    this.#person = person;
  }

  override eq(other: CursorWidget): boolean {
    return other.#person.id === this.#person.id && other.#person.name === this.#person.name;
  }

  override toDOM(): HTMLElement {
    const caret = document.createElement('span');
    caret.className = `cc-collab-cursor cc-collab-slot-${String(this.#person.slot % SLOTS)}`;
    caret.dataset['peer'] = this.#person.id;
    const flag = document.createElement('span');
    flag.className = 'cc-collab-flag';
    flag.textContent = this.#person.name;
    caret.append(flag);
    return caret;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

export const setPeers = StateEffect.define<readonly CollabPerson[]>();
export const setClaims = StateEffect.define<readonly CollabClaim[]>();

const clamp = (position: number, length: number): number => Math.min(Math.max(position, 0), length);

function peerDecorations(people: readonly CollabPerson[], length: number): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  for (const person of people) {
    if (person.cursor === null) continue;
    const head = clamp(person.cursor.head, length);
    const anchor = clamp(person.cursor.anchor, length);
    const slot = `cc-collab-slot-${String(person.slot % SLOTS)}`;
    if (anchor !== head) {
      ranges.push(
        Decoration.mark({ class: `cc-collab-selection ${slot}`, attributes: { 'data-peer': person.id } }).range(
          Math.min(anchor, head),
          Math.max(anchor, head),
        ),
      );
    }
    ranges.push(Decoration.widget({ widget: new CursorWidget(person), side: 1 }).range(head));
  }
  return Decoration.set(ranges, true);
}

function claimDecorations(claims: readonly CollabClaim[], length: number): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  for (const claim of claims) {
    const start = clamp(claim.start, length);
    const end = clamp(claim.end, length);
    if (end <= start) continue;
    // Text typed exactly at an edge lands outside the claim, as on the server.
    ranges.push(
      Decoration.mark({
        class: 'cc-collab-claim',
        inclusive: false,
        attributes: { title: claim.label, 'data-claim': claim.id },
      }).range(start, end),
    );
  }
  return Decoration.set(ranges, true);
}

const peersField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setPeers)) return peerDecorations(effect.value, tr.newDoc.length);
    }
    return value.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

export const claimsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setClaims)) return claimDecorations(effect.value, tr.newDoc.length);
    }
    return value.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** Whether `[from, to)` (a bare insert when equal) touches a claim, by the server's rule (an insert at an edge is outside). */
export function touchesClaim(state: EditorState, from: number, to: number): boolean {
  let hit = false;
  state.field(claimsField).between(from, to, (start, end) => {
    if (from === to ? start < from && from < end : from < end && start < to) hit = true;
  });
  return hit;
}

/** Cancels the user's change when it lands inside an agent's claim, and says so; `allowed` is false until the first sync. */
export function claimFilter(allowed: () => boolean, refused: (message: string) => void, message: string): Extension {
  return EditorState.transactionFilter.of((tr: Transaction) => {
    if (!tr.docChanged || tr.annotation(remoteChange) === true) return tr;
    if (!allowed()) return [];
    const blocked: boolean[] = [];
    tr.changes.iterChangedRanges((fromA, toA) => {
      blocked.push(touchesClaim(tr.startState, fromA, toA));
    });
    if (!blocked.some(Boolean)) return tr;
    refused(message);
    return [];
  });
}

/** A person's colour at a quarter strength, from the token (built from words: it is a CSS function, not text). */
const faint = (token: string): string => ['color-mix(in', 'srgb,', `var(${token})`, '25%,', 'transparent)'].join(' ');

export const collabTheme: Extension = [
  peersField,
  claimsField,
  EditorView.baseTheme({
    '.cc-collab-cursor': {
      position: 'relative',
      borderInlineStartWidth: 'var(--cc-space-0_5)',
      borderInlineStartStyle: 'solid',
      borderInlineStartColor: 'var(--_peer)',
      pointerEvents: 'none',
    },
    '.cc-collab-flag': {
      position: 'absolute',
      insetBlockEnd: '100%',
      insetInlineStart: 'calc(var(--cc-space-0_5) * -1)',
      paddingInline: 'var(--cc-space-1)',
      whiteSpace: 'nowrap',
      fontSize: 'var(--cc-font-size-xs, var(--cc-font-size-sm))',
      color: 'var(--cc-color-accent-fg)',
      backgroundColor: 'var(--_peer)',
      borderRadius: 'var(--cc-radius-control)',
      zIndex: '3',
    },
    '.cc-collab-selection': { backgroundColor: 'var(--_peer-faint)' },
    '.cc-collab-claim': {
      backgroundColor: 'var(--cc-color-warning-subtle)',
      textDecorationLine: 'underline',
      textDecorationStyle: 'dotted',
      textDecorationColor: 'var(--cc-color-warning)',
    },
    ...Object.fromEntries(
      Array.from({ length: SLOTS }, (_, slot) => [
        `.cc-collab-slot-${String(slot)}`,
        {
          '--_peer': `var(--cc-color-chart-${String(slot + 1)})`,
          '--_peer-faint': faint(`--cc-color-chart-${String(slot + 1)}`),
        },
      ]),
    ),
  }),
];
