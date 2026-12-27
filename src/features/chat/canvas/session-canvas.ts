/**
 * The Chat tab's canvas beside a chat on sessions (one chat, lane 15d: `SessionChatHost.canvas`, which SessionThread
 * hands the one chat's surface): a reply's documents (`chat.canvas`) and apps (`apps.inChat`) draw their cards where
 * they came, and the chat lays out inside the same canvas host as a Chat-tab conversation (./ChatCanvas.tsx: `?canvas=`
 * or `?canvasApp=`, beside it on expanded layouts, a Sheet on narrower ones; a completed reply opens what it made),
 * reading the chat through its CanvasSource (./session-canvas-views.tsx). Null with both switches off: no canvas.
 */
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { SessionChatCanvas } from '../../../app/session-chat/types.ts';
import { SessionCanvasBeside, SessionCanvasPart } from './session-canvas-views.tsx';

export const SESSION_CANVAS: SessionChatCanvas | null =
  CAPABILITIES.chat.canvas || CAPABILITIES.apps.inChat
    ? { Part: SessionCanvasPart, Beside: SessionCanvasBeside }
    : null;
