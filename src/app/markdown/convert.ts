/**
 * hast → React, on the main thread (the only markdown work that stays on the UI thread besides
 * structured-clone deserialization; callers slice it into ≤ 4 ms chunks).
 *
 * Before hast-util-to-jsx-runtime sees a tree, `toSafeTree` copies it through the allowlist again
 * (defense in depth: the worker already sanitized it, but this module trusts no structure it did not
 * check itself):
 *  - elements whose tag is not in ALLOWED_TAGS become their text (React 19 would otherwise hoist
 *    <meta>/<link>/<title> into the document head);
 *  - properties are reduced to RENDER_PROPERTIES[tag], `className` to `syn-*` / `language-*`, and no
 *    `style` ever survives;
 *  - nesting deeper than MAX_RENDER_DEPTH becomes text (React and the runtime recurse per level);
 *  - each `pre` gets its raw code (`dataCode`) from HastBlock.codeTexts for copy-to-clipboard.
 * The input tree is never mutated (in-process clients pass worker-side objects by reference).
 */
import type { Element, ElementContent, Properties, Root, RootContent } from 'hast';
import { toJsxRuntime } from 'hast-util-to-jsx-runtime';
import { isValidElement } from 'react';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';
import type { BlockGroup } from '../../workers/markdown/group.ts';
import type { HastBlock } from '../../workers/markdown/protocol.ts';
import { ALLOWED_CLASS, RENDER_PROPERTIES, isAllowedTag } from '../../workers/markdown/schema.ts';
import type { RenderedBlock } from './api.ts';
import { markdownComponents } from './adapter.ts';

export const MAX_RENDER_DEPTH = 64;

const VOID_TAGS: ReadonlySet<string> = new Set(['br', 'hr', 'img', 'input']);
const GROUP_KINDS: ReadonlySet<string> = new Set(['code', 'list', 'table']);

export interface ConvertedBlock {
  readonly block: RenderedBlock;
  /** hast nodes converted (the render cache budget unit). */
  readonly cost: number;
}

/** Group membership of converted blocks (see src/workers/markdown/group.ts). Keyed by identity. */
const groups = new WeakMap<RenderedBlock, BlockGroup>();
/** Conversion serial of each converted element (the same for a block and its `asStable` copy). */
const serials = new WeakMap<RenderedBlock, number>();
let nextSerial = 1;

export function groupOf(block: RenderedBlock): BlockGroup | undefined {
  return groups.get(block);
}

/**
 * Which conversion produced `block`'s element: a new conversion at the same ordinal (a highlighted code
 * chunk replacing the plain one, say) has a new serial; `asStable` keeps it (same element). 0 if unknown.
 */
export function serialOf(block: RenderedBlock): number {
  return serials.get(block) ?? 0;
}

/** Same element and group, marked stable (the streaming tail becoming part of the finished message). */
export function asStable(block: RenderedBlock): RenderedBlock {
  if (block.stable) return block;
  const stable: RenderedBlock = { ...block, stable: true };
  const group = groups.get(block);
  if (group) groups.set(stable, group);
  const serial = serials.get(block);
  if (serial !== undefined) serials.set(stable, serial);
  return stable;
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validGroup(value: unknown): BlockGroup | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const group = value as Partial<Record<keyof BlockGroup, unknown>>;
  if (
    typeof group.kind !== 'string' ||
    !GROUP_KINDS.has(group.kind) ||
    !isInteger(group.id) ||
    !isInteger(group.index)
  ) {
    return undefined;
  }
  const out: { -readonly [K in keyof BlockGroup]: BlockGroup[K] } = {
    kind: group.kind as BlockGroup['kind'],
    id: group.id,
    index: group.index,
  };
  if (typeof group.language === 'string') out.language = group.language;
  if (typeof group.ordered === 'boolean') out.ordered = group.ordered;
  if (isInteger(group.start)) out.start = group.start;
  if (typeof group.taskList === 'boolean') out.taskList = group.taskList;
  return out;
}

function textOf(node: ElementContent): string {
  let text = '';
  const stack: ElementContent[] = [node];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current?.type === 'text') text += current.value;
    else if (current?.type === 'element')
      for (let i = current.children.length - 1; i >= 0; i--) {
        const child = current.children[i];
        if (child) stack.push(child);
      }
  }
  return text;
}

function safeValue(name: string, value: unknown): Properties[string] {
  if (name === 'className') {
    if (!Array.isArray(value)) return undefined;
    const classes = value.filter((item): item is string => typeof item === 'string' && ALLOWED_CLASS.test(item));
    return classes.length > 0 ? classes : undefined;
  }
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string');
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : undefined;
}

function safeProperties(
  element: Element,
  tag: keyof typeof RENDER_PROPERTIES,
  codeTexts: readonly string[],
): Properties {
  const properties: Properties = {};
  for (const name of RENDER_PROPERTIES[tag]) {
    const value = safeValue(name, element.properties[name]);
    if (value !== undefined) properties[name] = value;
  }
  if (tag === 'pre') {
    const index = properties['dataCodeIndex'];
    properties['dataCode'] = typeof index === 'number' ? (codeTexts[index] ?? '') : '';
  }
  return properties;
}

/** Allowlist copy of a block's tree (see the module comment). Returns the copy and its node count. */
export function toSafeTree(
  source: Root,
  codeTexts: readonly string[],
): { readonly root: Root; readonly nodes: number } {
  const root: Root = { type: 'root', children: [] };
  let nodes = 1;
  const stack: { readonly from: Root | Element; readonly to: Root | Element; readonly depth: number }[] = [
    { from: source, to: root, depth: 0 },
  ];
  while (stack.length > 0) {
    const entry = stack.pop();
    if (!entry) break;
    const target = entry.to.children as RootContent[];
    for (const child of entry.from.children) {
      if (child.type === 'text') {
        target.push({ type: 'text', value: child.value });
        nodes++;
      } else if (child.type === 'element') {
        const tag = child.tagName;
        if (!isAllowedTag(tag) || entry.depth >= MAX_RENDER_DEPTH) {
          const text = textOf(child);
          if (text !== '') target.push({ type: 'text', value: text });
          nodes++;
          continue;
        }
        const copy: Element = {
          type: 'element',
          tagName: tag,
          properties: safeProperties(child, tag, codeTexts),
          children: [],
        };
        target.push(copy);
        nodes++;
        if (!VOID_TAGS.has(tag)) stack.push({ from: child, to: copy, depth: entry.depth + 1 });
      }
      // Comments, doctypes and raw nodes are dropped.
    }
  }
  return { root, nodes };
}

/** Converts one block. `stable` is false only for the streaming tail. */
export function convertBlock(block: HastBlock, stable: boolean): ConvertedBlock {
  const { root, nodes } = toSafeTree(block.hast, block.codeTexts);
  const element: unknown = toJsxRuntime(root, {
    Fragment,
    jsx,
    jsxs,
    components: markdownComponents,
    passKeys: true,
    passNode: false,
    // Alignment stays a prop for TableCell; the runtime would otherwise turn it into an inline style.
    tableCellAlignToStyle: false,
    elementAttributeNameCase: 'react',
  });
  if (!isValidElement(element)) throw new TypeError('markdown: conversion did not produce an element');
  const rendered: RenderedBlock = { ordinal: block.ordinal, element, stable, codeTexts: block.codeTexts, cost: nodes };
  const group = validGroup(block.hast.data?.markdownGroup);
  if (group) groups.set(rendered, group);
  serials.set(rendered, nextSerial++);
  return { block: rendered, cost: nodes };
}
