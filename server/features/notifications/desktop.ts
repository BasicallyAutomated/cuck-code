/**
 * Desktop OS notifications (L.21): the local app has no mail and no push of its own, so what should reach the person
 * while they are not looking (every in-app notification, a turn that finished or failed) is shown by the desktop
 * app as an OS notification.
 *
 * The engine is the desktop app's child (src-tauri/src/engine.rs) and already talks to it on its stdout (the
 * `engine-ready` line). A note is one more line there: `desktop-notify <json>`, read by the app's engine supervisor
 * and shown by src-tauri/src/notifications.rs (which drops a repeat of the same id, since delivery is at least once,
 * and stays quiet while the app's window has the focus). The engine writes notes only when the desktop app launched
 * it (`ENGINE_PARENT_PIPE=1`, which engine.rs sets): run from the CLI or as `cuck serve`, there is no desktop to show
 * them, and its stdout is the person's terminal.
 *
 * The seam is one replaceable table (`desktopSeams`) so a proof can capture the notes in-process.
 */
import type { NotificationChannel } from '../../core/events.ts';
import type { AppServices } from '../../core/module.ts';
import { attentionCategoryOf } from '../activity-recording/attention.ts';
import type { AttentionCategory } from '../activity-recording/payloads.ts';

/** The stdout line's prefix (src-tauri/src/notifications.rs › NOTIFY_PREFIX). */
export const DESKTOP_NOTIFY_PREFIX = 'desktop-notify ';
/** Short enough that a note line is one atomic pipe write (PIPE_BUF), whatever its characters. */
const TITLE_MAX = 120;
const BODY_MAX = 300;

export interface DesktopNote {
  /** Stable per item: the app shows one id once (`notification:<id>`, `turn:<id>`). */
  readonly id: string;
  readonly category: AttentionCategory;
  readonly title: string;
  readonly body: string;
}

export interface DesktopSeams {
  /** Whether a desktop app is there to show notes: local mode, launched by the desktop app. */
  attached(services: AppServices): boolean;
  /** Hands one note to the desktop app. */
  show(note: DesktopNote): void;
}

const clip = (text: string, max: number): string => {
  // eslint-disable-next-line no-control-regex -- matching control characters is the point (a notification is one plain line)
  const flat = text.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** The stdout line for `note` (one line: JSON escapes every newline). */
export function desktopNoteLine(note: DesktopNote): string {
  const body: DesktopNote = {
    id: note.id.slice(0, 200),
    category: note.category,
    title: clip(note.title, TITLE_MAX),
    body: clip(note.body, BODY_MAX),
  };
  return `${DESKTOP_NOTIFY_PREFIX}${JSON.stringify(body)}\n`;
}

function realSeams(): DesktopSeams {
  return {
    attached: () => process.env['ENGINE_PARENT_PIPE'] === '1',
    show: (note) => {
      process.stdout.write(desktopNoteLine(note));
    },
  };
}

export const desktopSeams: DesktopSeams = realSeams();

export function resetDesktopSeams(): void {
  Object.assign(desktopSeams, realSeams());
}

/** Shows `note` on the desktop when the desktop app is there; nothing otherwise. */
export function notifyDesktop(services: AppServices, note: DesktopNote): void {
  if (!desktopSeams.attached(services)) return;
  try {
    desktopSeams.show(note);
  } catch (error) {
    services.log.warn({ err: error }, 'notifications: a desktop note could not be handed over');
  }
}

/**
 * The desktop channel: each in-app notification, after its transaction commits (the deliver job, at least once),
 * as a desktop note. On only where a desktop app launched the engine.
 */
export const desktopChannel: NotificationChannel = {
  id: 'desktop',
  enabled: (services) => desktopSeams.attached(services),
  deliver(notification, _recipient, services) {
    notifyDesktop(services, {
      id: `notification:${notification.id}`,
      category: attentionCategoryOf(notification),
      title: notification.title,
      body: notification.body,
    });
    return Promise.resolve();
  },
};
