/**
 * Cameras, microphones, screens and peer connections in a browser (calls, capability `media.calls`):
 * `getUserMedia`, `getDisplayMedia`, `RTCPeerConnection` and a Web Audio level meter. The browser (or the desktop
 * webview, docs/native-builds.md) asks the first time; a refusal rejects. The web build's Permissions-Policy allows
 * the camera, the microphone and display capture for the app's own origin only while calls use them (config/csp.ts).
 *
 * Absent (`undefined`) where the engine has no getUserMedia or no RTCPeerConnection (jsdom, an insecure origin).
 * `getDisplayMedia` is absent where the engine cannot share a screen (phones).
 */
import { createStreamMeter } from './web-audio.ts';
import type { PlatformMedia } from './types.ts';

interface MediaGlobals {
  readonly devices: Partial<MediaDevices>;
  readonly Peer: typeof RTCPeerConnection;
}

function liveMedia(): MediaGlobals | undefined {
  if (typeof window === 'undefined' || !window.isSecureContext) return undefined;
  const devices = (navigator as { readonly mediaDevices?: Partial<MediaDevices> }).mediaDevices;
  const Peer = (window as { readonly RTCPeerConnection?: typeof RTCPeerConnection }).RTCPeerConnection;
  if (devices === undefined || typeof devices.getUserMedia !== 'function' || Peer === undefined) return undefined;
  return { devices, Peer };
}

export function createWebMedia(globals = liveMedia()): PlatformMedia | undefined {
  if (globals === undefined) return undefined;
  const { devices, Peer } = globals;
  const display = devices.getDisplayMedia?.bind(devices);
  return {
    getUserMedia: (request) =>
      devices.getUserMedia?.({ audio: request.audio, video: request.video }) ??
      Promise.reject(new Error('getUserMedia is missing')),
    ...(display === undefined ? {} : { getDisplayMedia: () => display({ video: true, audio: false }) }),
    createPeerConnection: (config) => new Peer(config),
    meter: (stream) => createStreamMeter(stream),
  };
}
