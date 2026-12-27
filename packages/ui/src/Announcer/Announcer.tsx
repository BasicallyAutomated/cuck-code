/**
 * AnnouncerRegion — the two live regions (polite status, assertive alert). Rendered once by UiProvider at
 * startup so the regions exist before any message (screen readers ignore regions inserted with content).
 *
 * Each announcement is APPENDED as its own node (aria-relevant="additions", not atomic): a screen reader
 * speaks every addition, so two messages raised in the same tick are both heard, and a message repeated
 * after the dedupe window is a new node and is heard again. Old nodes are pruned (removals are silent).
 */
import { useEffect, useState } from 'react';
import hidden from '../primitives/visually-hidden.module.css';
import { subscribeAnnouncements, type Announcement, type Politeness } from './store.ts';

/** Nodes kept per region; older ones are removed (silently). */
const MAX_NODES = 5;
/** Spoken messages leave the region afterwards, so browse-mode users do not find stale statuses. */
export const CLEAR_AFTER_MS = 10_000;

type Queues = Readonly<Record<Politeness, readonly Announcement[]>>;

const EMPTY: Queues = { polite: [], assertive: [] };

export function AnnouncerRegion() {
  const [queues, setQueues] = useState<Queues>(EMPTY);

  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const unsubscribe = subscribeAnnouncements((announcement) => {
      const { politeness } = announcement;
      setQueues((current) => ({ ...current, [politeness]: [...current[politeness], announcement].slice(-MAX_NODES) }));
      const timer = setTimeout(() => {
        timers.delete(timer);
        setQueues((current) => ({
          ...current,
          [politeness]: current[politeness].filter((entry) => entry.id !== announcement.id),
        }));
      }, CLEAR_AFTER_MS);
      timers.add(timer);
    });
    return () => {
      unsubscribe();
      for (const timer of timers) clearTimeout(timer);
    };
  }, []);

  return (
    <div className={hidden['visually-hidden']} data-ui="announcer">
      <div role="status" aria-live="polite" aria-atomic="false" aria-relevant="additions">
        {queues.polite.map((entry) => (
          <div key={entry.id}>{entry.message}</div>
        ))}
      </div>
      <div role="alert" aria-live="assertive" aria-atomic="false" aria-relevant="additions">
        {queues.assertive.map((entry) => (
          <div key={entry.id}>{entry.message}</div>
        ))}
      </div>
    </div>
  );
}
