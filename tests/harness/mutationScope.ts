/**
 * Append-only guard: watches a subtree and reports every DOM mutation that happens OUTSIDE the region
 * allowed to change (e.g. the streaming article), so "a token touches only the active message" is
 * checked at the DOM level in real engines.
 *
 * Usable two ways:
 *  - Vitest browser mode: `const scope = observeMutationScope({ root, allowed })` … `scope.stop()`.
 *  - Playwright: `const scope = await page.evaluateHandle(observeMutationScope, options)` …
 *    `await scope.evaluate((s) => s.stop())`.
 *
 * SELF-CONTAINED on purpose: Playwright serializes the function source into the page, so the body may
 * not reference anything at module scope (helpers live inside it). Options may use selectors instead of
 * elements so they survive serialization and re-rendering (a selector is re-checked per mutation).
 *
 * Records are classified when the observer delivers them, not when the mutation happened, so a node
 * may have left the DOM in between (a streamed text update followed by a re-keyed block in the same
 * task). A record whose target is detached therefore counts as allowed when the target hangs off a
 * subtree that an allowed-region record removed.
 */

/** An element, or a selector matched with `Element.matches` / `closest`. */
export type ElementRef = Element | string;

export interface AttributeAllowance {
  readonly target: ElementRef;
  /** Attribute names allowed to change on `target`; omitted = any attribute. */
  readonly attributes?: readonly string[];
}

export interface MutationScopeOptions {
  /** Subtree to observe (e.g. the timeline scroller). Defaults to `document.body`. */
  readonly root?: ElementRef;
  /** Regions whose subtree may change freely (text, children and attributes). */
  readonly allowed: ElementRef | readonly ElementRef[];
  /** Attribute changes tolerated outside `allowed` (e.g. the virtualizer's spacer `style`). */
  readonly attributeAllowlist?: readonly AttributeAllowance[];
}

export interface MutationViolation {
  readonly type: 'childList' | 'characterData' | 'attributes';
  /** Short CSS-ish path of the mutated node (for assertion messages). */
  readonly target: string;
  readonly attributeName: string | null;
  readonly addedNodes: number;
  readonly removedNodes: number;
}

export interface MutationScopeReport {
  /** Mutation records seen in total (allowed + violations); 0 usually means the scenario did nothing. */
  readonly observed: number;
  readonly violations: readonly MutationViolation[];
}

export interface MutationScope {
  /** Report so far, without stopping (flushes pending records first). */
  report(): MutationScopeReport;
  /** Disconnects and returns the final report. */
  stop(): MutationScopeReport;
}

export function observeMutationScope(options: MutationScopeOptions): MutationScope {
  const resolveRoot = (ref: ElementRef | undefined): Element => {
    if (ref === undefined) return document.body;
    if (typeof ref !== 'string') return ref;
    const found = document.querySelector(ref);
    if (!found) throw new Error(`observeMutationScope: root ${ref} not found`);
    return found;
  };
  const elementOf = (node: Node): Element | null =>
    node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  const within = (node: Node, ref: ElementRef): boolean => {
    const element = elementOf(node);
    if (!element) return false;
    return typeof ref === 'string' ? element.closest(ref) !== null : ref.contains(element);
  };
  const isTarget = (node: Node, ref: ElementRef): boolean =>
    node.nodeType === Node.ELEMENT_NODE && (typeof ref === 'string' ? (node as Element).matches(ref) : node === ref);
  const describe = (node: Node): string => {
    const parts: string[] = [];
    let element = elementOf(node);
    for (let depth = 0; element && depth < 4; depth += 1, element = element.parentElement) {
      const id = element.id ? `#${element.id}` : '';
      const ui = element.getAttribute('data-ui');
      const testId = element.getAttribute('data-testid');
      const hint = ui ? `[data-ui=${ui}]` : testId ? `[data-testid=${testId}]` : '';
      parts.unshift(`${element.tagName.toLowerCase()}${id}${hint}`);
    }
    return (node.nodeType === Node.TEXT_NODE ? [...parts, '#text'] : parts).join(' > ');
  };

  const root = resolveRoot(options.root);
  const allowed: readonly ElementRef[] = Array.isArray(options.allowed)
    ? (options.allowed as readonly ElementRef[])
    : [options.allowed as ElementRef];
  const attributeAllowlist = options.attributeAllowlist ?? [];
  const violations: MutationViolation[] = [];
  let observed = 0;

  // Subtrees removed by allowed-region records. Kept across batches: only consulted for detached nodes,
  // and report() may split one task's records between takeRecords() and the observer callback.
  const removedFromAllowed = new WeakSet<Node>();
  const detachedFromAllowed = (node: Node): boolean => {
    if (root.contains(node)) return false;
    for (let current: Node | null = node; current; current = current.parentNode) {
      if (removedFromAllowed.has(current)) return true;
    }
    return false;
  };
  const inAllowedRegion = (node: Node): boolean =>
    allowed.some((ref) => within(node, ref)) || detachedFromAllowed(node);
  const attributeAllowed = (node: Node, name: string | null): boolean =>
    attributeAllowlist.some(
      (entry) =>
        isTarget(node, entry.target) &&
        (entry.attributes === undefined || (name !== null && entry.attributes.includes(name))),
    );

  /**
   * Pass 1: collect what allowed-region records removed. Repeated until nothing new is found because a
   * removal can itself happen inside a subtree that a LATER record detached (or an earlier one did).
   */
  const collectRemovedFromAllowed = (records: readonly MutationRecord[]): void => {
    let pending = records.filter((record) => record.type === 'childList' && record.removedNodes.length > 0);
    let found = true;
    while (found) {
      const inside = pending.filter((record) => inAllowedRegion(record.target));
      for (const record of inside) for (const node of record.removedNodes) removedFromAllowed.add(node);
      pending = pending.filter((record) => !inside.includes(record));
      found = inside.length > 0;
    }
  };

  const inspect = (records: readonly MutationRecord[]): void => {
    collectRemovedFromAllowed(records);
    for (const record of records) {
      observed += 1;
      if (inAllowedRegion(record.target)) continue;
      if (record.type === 'attributes' && attributeAllowed(record.target, record.attributeName)) continue;
      violations.push({
        type: record.type,
        target: describe(record.target),
        attributeName: record.attributeName,
        addedNodes: record.addedNodes.length,
        removedNodes: record.removedNodes.length,
      });
    }
  };

  const observer = new MutationObserver(inspect);
  observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true });

  const report = (): MutationScopeReport => {
    inspect(observer.takeRecords());
    return { observed, violations: [...violations] };
  };
  return {
    report,
    stop: () => {
      const final = report();
      observer.disconnect();
      return final;
    },
  };
}
