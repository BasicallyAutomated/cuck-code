/**
 * The brand's own glyphs, named by what they DRAW; a semantic name picks one in ../registry.ts (BRAND_GLYPHS).
 * Grammar (docs/design-bible/07-graphics.md › Icon grammar): 24-unit grid, 2–22 keyline, straight lines and squared
 * geometry (the renderer's round caps are the only softness), at most four paths, at most one accent path: the red
 * thread, the one detail that says what the glyph does. `small` is the plainer drawing used at 16 px.
 * `pnpm check:icons` validates every one of them.
 */
import type { BrandGlyph } from './types.ts';

export const DRAWINGS = {
  /** A shaft and an arrowhead: the head is the thread (send). */
  arrow: {
    paths: [{ d: 'M4 12h14' }, { d: 'M13 7l5 5-5 5', accent: true }],
  },
  /** A sheet open at its top-end corner, the thread a plus rising out of the gap (a new chat or session). */
  sheetPlus: {
    paths: [{ d: 'M13 4H5v15h15v-7' }, { d: 'M18 3v6M15 6h6', accent: true }],
  },
  /** The mark: a code tag's < and > as the corners of an eye, the iris the thread (the assistant). */
  tagEye: {
    paths: [
      { d: 'M8 6.5 2.5 12 8 17.5M16 6.5l5.5 5.5-5.5 5.5' },
      { d: 'M10.4 12a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0', accent: true },
    ],
  },
  /** A window with a prompt chevron; the thread is the cursor line after it. */
  terminal: {
    paths: [{ d: 'M3 5h18v14H3zM7 10l3 2-3 2' }, { d: 'M12 15h5', accent: true }],
  },
  /** Two stacked units; the thread is the status light of the lower one (a machine). */
  stack: {
    paths: [{ d: 'M4 4h16v6H4zM4 14h16v6H4z' }, { d: 'M7 17h3', accent: true }],
  },
  /** A flask with a straight neck; the thread is the level of what is in it (the lab). */
  flask: {
    paths: [{ d: 'M8 3h8M9.5 3v6L4 21h16L14.5 9V3' }, { d: 'M7.2 15.5h9.6', accent: true }],
  },
  /** A chip with its pins; the thread is the cell at its core (memory). */
  chip: {
    paths: [
      { d: 'M7 7h10v10H7zM9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4' },
      { d: 'M10.5 10.5h3v3h-3z', accent: true },
    ],
    small: [{ d: 'M7 7h10v10H7zM9 3v4M15 3v4M9 17v4M15 17v4' }, { d: 'M10.5 10.5h3v3h-3z', accent: true }],
  },
  /** Two volumes side by side; the thread is the bookmark line on the second (knowledge, the library). */
  books: {
    paths: [{ d: 'M3 5h8v15H3zM13 5h8v15h-8z' }, { d: 'M15.5 9h3', accent: true }],
  },
  /** A plus over a minus, a diff's two signs; the thread is the removal (review). */
  plusMinus: {
    paths: [{ d: 'M12 3v8M8 7h8' }, { d: 'M8 18h8', accent: true }],
  },
  /** A lens; the thread is its handle (search). */
  lens: {
    paths: [{ d: 'M10 4a6 6 0 1 0 0 12a6 6 0 1 0 0-12' }, { d: 'M15 15l5.5 5.5', accent: true }],
  },
  /** Two rails; the thread is their two knobs (settings). */
  sliders: {
    paths: [{ d: 'M3 7h18M3 17h18' }, { d: 'M8 4v6M16 14v6', accent: true }],
  },
  /** A square box; the thread is the check inside it (approvals). */
  checkBox: {
    paths: [{ d: 'M4 4h16v16H4z' }, { d: 'M8 12l3 3 5-6', accent: true }],
  },
  /** A dial of straight segments over its base; the thread is the needle (the dashboard). */
  dial: {
    paths: [{ d: 'M3 18v-3.5l3-5.2 6-3.3 6 3.3 3 5.2V18' }, { d: 'M12 15.5l4.5-5', accent: true }, { d: 'M8 19.5h8' }],
  },
  /** A squared speech box with its tail at the start; the thread is the message line (chat). */
  bubble: {
    paths: [{ d: 'M3 4h18v13H10l-4 3.5V17H3z' }, { d: 'M7 10.5h10', accent: true }],
  },
  /** A folder whose tab steps up at a corner; the thread is the sheet inside (files). */
  folder: {
    paths: [{ d: 'M3 5h6l2 2.5h10V19H3z' }, { d: 'M7 13h10', accent: true }],
  },
  /** A squared case and its handle, a seam across; the thread is the clasp on the seam (the workspace). */
  briefcase: {
    paths: [{ d: 'M3 7.5h18V20H3zM9 7.5v-3h6v3' }, { d: 'M3 13h18' }, { d: 'M12 11.5v3', accent: true }],
    small: [{ d: 'M3 7.5h18V20H3zM9 7.5v-3h6v3' }, { d: 'M12 11.5v3', accent: true }],
  },
  /** A page-a-day with its two rings and header rule; the thread is the square for today (the calendar). */
  calendar: {
    paths: [{ d: 'M3 5h18v16H3zM3 10h18' }, { d: 'M8 3v4M16 3v4' }, { d: 'M14.5 14.5h2v2h-2z', accent: true }],
  },
  /** A page with a squared dog-ear and a line of text; the thread is the short last line (documents). */
  page: {
    paths: [{ d: 'M5 3h9l5 5v13H5z' }, { d: 'M14 3v5h5' }, { d: 'M8.5 12.5h7' }, { d: 'M8.5 16.5h4.5', accent: true }],
    small: [{ d: 'M5 3h9l5 5v13H5z' }, { d: 'M14 3v5h5' }, { d: 'M8.5 13h7', accent: true }],
  },
  /** A person in front and one behind; the thread is the one behind (people). */
  people: {
    paths: [
      { d: 'M5.5 7.5a3 3 0 1 0 6 0a3 3 0 1 0-6 0' },
      { d: 'M2.5 20v-2.5A3.5 3.5 0 0 1 6 14h5a3.5 3.5 0 0 1 3.5 3.5V20' },
      { d: 'M15.5 4.6a3 3 0 0 1 0 5.8M18 14a3.5 3.5 0 0 1 3.5 3.5V20', accent: true },
    ],
  },
  /** A bell with straight sides on a flat hem; the thread is the clapper below (notifications). */
  bell: {
    paths: [{ d: 'M6 16v-6a6 6 0 0 1 12 0v6l2 2H4z' }, { d: 'M10 21h4', accent: true }],
  },
  /** A head and shoulders in a square frame (the profile). */
  profile: {
    paths: [
      { d: 'M3 3h18v18H3z' },
      { d: 'M9 9.5a3 3 0 1 0 6 0a3 3 0 1 0-6 0' },
      { d: 'M7 21v-1.5a3 3 0 0 1 3-3h4a3 3 0 0 1 3 3V21' },
    ],
  },
  /** A paperclip of straight runs and two bends (attach). */
  paperclip: {
    paths: [{ d: 'M15.5 8v8.5a3.5 3.5 0 0 1-7 0V6a2.5 2.5 0 0 1 5 0v10' }],
  },
  /** A squared capsule in its cradle on a short stand; the thread is the grille (the microphone). */
  mic: {
    paths: [
      { d: 'M9 3h6v10H9z' },
      { d: 'M5.5 10v2.5a6.5 6.5 0 0 0 13 0V10M12 19v2.5' },
      { d: 'M12 6v4', accent: true },
    ],
  },
  /** A face in a square; the thread is the smile (emoji). */
  smile: {
    paths: [{ d: 'M3 3h18v18H3z' }, { d: 'M9 9v1.5M15 9v1.5' }, { d: 'M8 14.5c2.2 2.6 5.8 2.6 8 0', accent: true }],
  },
  /** An arrow turning back over a squared run; the thread is its head (reply). */
  replyArrow: {
    paths: [{ d: 'M4 10h10a6 6 0 0 1 6 6v3' }, { d: 'M9 5 4 10l5 5', accent: true }],
  },
  /** A message and the reply behind it, both squared; the thread is the first message's line (a thread). */
  threads: {
    paths: [
      { d: 'M3 3h13v9H7l-4 3.5z' },
      { d: 'M19.5 8.5H21V18h-3v3l-3.5-3H9.5v-3' },
      { d: 'M6.5 7.5h6', accent: true },
    ],
  },
  /** A tack seen side on, its head and collar straight; the thread is the needle (pin). */
  pin: {
    paths: [{ d: 'M9 3h6M10 3v6l-4 5h12l-4-5V3' }, { d: 'M12 14v7', accent: true }],
  },
  /** An @: the thread is the a at its core (a mention). */
  at: {
    paths: [
      { d: 'M15.5 12a3.5 3.5 0 1 1-7 0a3.5 3.5 0 1 1 7 0', accent: true },
      { d: 'M15.5 8.5V13a2.75 2.75 0 0 0 5.5 0v-1a9 9 0 1 0-3.5 7.1' },
    ],
  },
  /** A cloud broken by a slash; the thread is the slash (offline). */
  cloudSlash: {
    paths: [
      { d: 'M8 18H6.5a3.5 3.5 0 0 1-.4-7A6 6 0 0 1 15 6.6' },
      { d: 'M18.4 9.8A4 4 0 0 1 17 18h-4' },
      { d: 'M3 3l18 18', accent: true },
    ],
  },
  /** An arrow rising out of a squared tray; the thread is its head (upload). */
  tray: {
    paths: [{ d: 'M4 15v5h16v-5' }, { d: 'M12 16V4.5' }, { d: 'M7.5 8.5 12 4l4.5 4.5', accent: true }],
  },
} as const satisfies Readonly<Record<string, BrandGlyph>>;

export type DrawingName = keyof typeof DRAWINGS;
