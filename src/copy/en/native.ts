/**
 * Copy the native app shows outside the webview (the OS reads it from the bundle; `pnpm brand:sync` writes it).
 * Every user-visible string must come from the catalog.
 */
export const native = {
  /** macOS asks the user with this (NSMicrophoneUsageDescription) the first time a voice message is recorded. */
  microphoneUsage: '{appName} uses the microphone to record the voice messages you send.',
  /** The same, when the microphone also serves voice mode or calls (config/capabilities.ts › media). */
  microphoneUsageTalk:
    '{appName} uses the microphone only while you talk: in voice conversations, in calls and for voice messages.',
  /** macOS asks with this (NSCameraUsageDescription) the first time the user turns the camera on in a call. */
  cameraUsage: '{appName} uses the camera only during the video calls you join.',
} as const;
