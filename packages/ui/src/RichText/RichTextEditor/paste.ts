/**
 * The paste sanitiser's last stage, on the parsed slice (ProseMirror's `transformPasted`): spaces for non-breaking
 * spaces, no empty padding paragraphs. The first stage, on the clipboard's HTML, is ./paste-html.ts.
 */
import { Fragment, Slice, type Node as PmNode } from '@tiptap/pm/model';

function cleanNode(node: PmNode): PmNode | null {
  if (node.isText) {
    const text = (node.text ?? '').replace(/\u00a0/g, ' ');
    return text === node.text ? node : node.type.schema.text(text, node.marks);
  }
  // An empty paragraph, or one of spaces only (Word pads with `&nbsp;` paragraphs): padding, not content.
  if (node.type.name === 'paragraph') {
    let blank = true;
    for (let index = 0; index < node.childCount && blank; index++) {
      const child = node.child(index);
      blank = child.isText && (child.text ?? '').trim() === '';
    }
    if (blank) return null;
  }
  if (node.isLeaf) return node;
  const children: PmNode[] = [];
  node.content.forEach((child) => {
    const cleaned = cleanNode(child);
    if (cleaned !== null) children.push(cleaned);
  });
  if (children.length === 0 && node.type.name !== 'paragraph') {
    // A container emptied by the cleaning keeps the smallest valid content it can have.
    return node.type.createAndFill(node.attrs, null, node.marks);
  }
  return node.copy(Fragment.from(children));
}

/** Stage 3 (the parsed slice): spaces for non-breaking spaces, no empty padding paragraphs. */
export function cleanPastedSlice(slice: Slice): Slice {
  const children: PmNode[] = [];
  slice.content.forEach((child) => {
    const cleaned = cleanNode(child);
    if (cleaned !== null) children.push(cleaned);
  });
  if (children.length === 0) return slice;
  const content = Fragment.from(children);
  // An open slice (pasted into the middle of a paragraph) must keep its depths valid for what is left.
  const openStart = Math.min(slice.openStart, depthAtStart(content));
  const openEnd = Math.min(slice.openEnd, depthAtEnd(content));
  return new Slice(content, openStart, openEnd);
}

function depthAtStart(fragment: Fragment): number {
  let depth = 0;
  let node = fragment.firstChild;
  while (node !== null && !node.isLeaf) {
    depth++;
    node = node.firstChild;
  }
  return depth;
}

function depthAtEnd(fragment: Fragment): number {
  let depth = 0;
  let node = fragment.lastChild;
  while (node !== null && !node.isLeaf) {
    depth++;
    node = node.lastChild;
  }
  return depth;
}
