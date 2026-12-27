/**
 * Images dropped, pasted or picked into the editor go through the caller's upload (`images.upload`: the app's
 * uploads) while a placeholder holds their place: a widget decoration that moves with the text typed meanwhile (the
 * standard ProseMirror upload pattern). When the upload answers, the placeholder becomes the image; a failure
 * removes it, and either way the outcome is announced.
 */
import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';

interface Placeholder {
  readonly id: string;
  readonly pos: number;
  readonly label: string;
}

type Meta = { readonly add: Placeholder } | { readonly remove: string };

export const UPLOAD_KEY = new PluginKey<DecorationSet>('richTextUpload');

export interface UploadOptions {
  /** True for a file this editor takes (an accepted image type and size). */
  readonly accepts: (file: File) => boolean;
  /** Starts the uploads of `files` at `pos` (the drop point or the selection). */
  readonly upload: (files: readonly File[], pos: number) => void;
  /** The placeholder's class (the editor's stylesheet). */
  readonly placeholderClass: string;
}

function placeholderWidget(label: string, className: string): HTMLElement {
  const element = document.createElement('span');
  element.className = className;
  element.textContent = label;
  return element;
}

/** Where the placeholder `id` sits now, or null when it is gone. */
export function findPlaceholder(state: EditorState, id: string): number | null {
  const set = UPLOAD_KEY.getState(state);
  const found = set?.find(undefined, undefined, (spec: { readonly id?: string }) => spec.id === id) ?? [];
  return found[0]?.from ?? null;
}

export function addPlaceholder(view: EditorView, placeholder: Placeholder): void {
  view.dispatch(view.state.tr.setMeta(UPLOAD_KEY, { add: placeholder } satisfies Meta));
}

export function removePlaceholder(view: EditorView, id: string): void {
  view.dispatch(view.state.tr.setMeta(UPLOAD_KEY, { remove: id } satisfies Meta));
}

/** Replaces the placeholder `id` with an image of `src` (nothing when the placeholder is gone: its text was deleted). */
export function settlePlaceholder(editor: Editor, id: string, attrs: Readonly<Record<string, unknown>>): boolean {
  const { view } = editor;
  const pos = findPlaceholder(view.state, id);
  const type = view.state.schema.nodes['image'];
  const tr = view.state.tr.setMeta(UPLOAD_KEY, { remove: id } satisfies Meta);
  if (pos !== null && type !== undefined) tr.insert(pos, type.create(attrs));
  view.dispatch(tr);
  return pos !== null;
}

function filesOf(data: DataTransfer | null): File[] {
  return Array.from(data?.files ?? []);
}

export function uploadExtension(options: UploadOptions) {
  return Extension.create({
    name: 'richTextUpload',
    addProseMirrorPlugins() {
      return [
        new Plugin<DecorationSet>({
          key: UPLOAD_KEY,
          state: {
            init: () => DecorationSet.empty,
            apply(tr, set) {
              let next = set.map(tr.mapping, tr.doc);
              const meta = tr.getMeta(UPLOAD_KEY) as Meta | undefined;
              if (meta !== undefined && 'add' in meta) {
                const { id, pos, label } = meta.add;
                const widget = Decoration.widget(pos, () => placeholderWidget(label, options.placeholderClass), {
                  id,
                  side: -1,
                });
                next = next.add(tr.doc, [widget]);
              } else if (meta !== undefined && 'remove' in meta) {
                next = next.remove(
                  next.find(undefined, undefined, (spec: { readonly id?: string }) => spec.id === meta.remove),
                );
              }
              return next;
            },
          },
          props: {
            decorations: (state) => UPLOAD_KEY.getState(state) ?? null,
            handleDrop: (view, event) => {
              const files = filesOf(event.dataTransfer).filter(options.accepts);
              if (files.length === 0) return false;
              const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
              event.preventDefault();
              options.upload(files, at?.pos ?? view.state.selection.from);
              return true;
            },
            handlePaste: (view, event) => {
              const files = filesOf(event.clipboardData).filter(options.accepts);
              if (files.length === 0) return false;
              options.upload(files, view.state.selection.from);
              return true;
            },
          },
        }),
      ];
    },
  });
}
