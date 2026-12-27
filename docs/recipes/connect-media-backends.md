# Connect voice, calls and image generation

The template ships the UI, the contracts and a mock for four media pieces, each behind a switch in
`config/capabilities.ts` › `media`. The backends are yours to build: this recipe lists what each must do, then
how to remove a piece you do not want.

| Piece                 | Switch                                        | Contract                                                              | Client code                                          |
| --------------------- | --------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------- |
| Voice mode            | `media.voiceMode`                             | `src/api/contract/voice.ts`, `voice.*` realtime                       | `src/features/chat/voice/`                           |
| Calls, screen sharing | `media.calls`, `media.screenShare`            | `src/api/contract/calls.ts`, `call.*` realtime                        | `src/features/chat/calls/`                           |
| Image generation      | `media.imageGeneration`, `media.imageEditing` | `src/api/contract/images.ts`                                          | `src/app/images/`; the Images tab (feature `images`) |
| Media files           | `media.videoPlayback`                         | `fetchAttachmentMedia`, `fetchCaptions` (`src/api/contract/media.ts`) | `src/app/message-parts/MessageFiles.tsx`             |

Every visual is a library part (`packages/ui/src/Media`, [08 Components › Voice, calls and images](../design-bible/08-components.md#voice-calls-and-images)).
The wire details are in [api-contract › Voice mode, Calls, Image generation, Media files](../api-contract.md#voice-mode).
Run the app on the mock first (`pnpm dev`): every piece works end to end without a backend.

## Voice mode: speech to text and text to speech

The browser records the microphone in segments (`Platform.voiceStream`: WebM/Opus by MediaRecorder on the web) and
sends them as `voice.audio` actions; it plays what the server sends back (`Platform.audioOutput`: 16-bit PCM on Web
Audio). Your server sits between the client and two providers.

Backend checklist:

1. **Sessions.** `POST /v1/voice/sessions` creates one for the signed-in user (and a conversation when none is named),
   picks the voice, and answers `output` (encoding `pcm16`, the sample rate you will send). The DELETE ends it: stop the
   reply in flight and answer how many turns were saved. End sessions that go quiet (no audio and no realtime
   connection for a minute) yourself.
2. **Speech to text.** Feed each segment's chunks (`segment`, `seq`; base64) to a streaming recognizer in order. A new
   `segment` is a new stream with its own container header. Send `voice.transcript` for the user's turn as the
   recognizer revises it (`final: false`), then once more with `final: true` on `voice.commit`. If your provider wants
   raw PCM, decode Opus on the server; or change the client's recorder (`src/platform/web-voice.ts`) and
   `inputMimeType` together.
3. **The reply.** On commit, send `voice.state: thinking`, run the conversation's model with the turn (the same model
   and context as a typed message), and stream its words as `voice.transcript` (assistant, `final: false`).
4. **Text to speech.** Synthesize sentence by sentence as the words arrive, at the session's voice and `speed` (a
   rate change must not change the pitch: do it in the synthesizer), and send `voice.audio` chunks (base64 PCM16,
   `seq` in order per `turnId`) with `voice.state: speaking`. Back to `listening` when the reply has been sent.
5. **Barge-in.** On `voice.interrupt`, stop the model and the synthesizer at once, send the assistant's final
   transcript with the words actually sent, save that, and listen. The client has already dropped its queued speech.
6. **`voice.config`** changes the voice and speed from the next sentence.
7. **Save the turns** as messages in the conversation (user, then assistant), so they are there when voice mode
   closes (the client catches up the timeline then).
8. **Limits and privacy.** Rate-limit sessions and minutes per user; cap a turn's length. Do not keep the audio unless
   the user agreed to it; log ids and durations, never words.

## Calls: a media server (SFU) and TURN

The client keeps one WebRTC peer connection per call to your media server (`createSfuTransport`,
`src/features/chat/calls/transport.ts`) and negotiates over realtime `call.signal`. Your server owns rooms, ringing
and the call log.

Backend checklist:

1. **A media server (SFU).** Use one whose licence you can ship with your product (permissive, like
   every dependency of the app). It must accept the client's offer, answer it, send its own
   offers when tracks are added or removed, and forward each participant's camera, microphone and screen.
2. **Stream ids.** Tell every client which MediaStream carries whom: each `CallParticipant`'s `streamId` (camera and
   microphone) and `screenStreamId` (a shared screen) in `call.updated`. The client shows a tile per participant from
   these.
3. **Signaling.** Relay between the client's `call.signal` actions and the SFU: the offer and ICE candidates in, the
   answer, candidates and renegotiation offers out as `call.signal` events to that client only.
4. **TURN and STUN.** Run TURN for clients behind strict NATs and give each call short-lived credentials in
   `Call.iceServers` (the TURN REST API pattern: a username with an expiry, an HMAC credential). Never ship a static
   TURN password in the app.
5. **Ringing.** `startCall` rings everyone else in the conversation: `call.ringing` over realtime, and a push
   notification for people not connected. A call nobody answers is `missed` after a timeout (the mock: 30 seconds).
   Only direct and group conversations offer calls.
6. **State.** `answerCall` (with or without the camera), `declineCall`, `leaveCall` (while ringing: cancel), and
   `updateCallMedia` (mute, camera, screen) update the participants and send `call.updated` to everyone; the last one
   out ends the call (`call.ended`).
7. **Active speakers.** Send `call.speaking` with who is speaking now (most SFUs report audio levels); the client draws
   the speaking ring from it (the user's own ring comes from their microphone level).
8. **The call log.** Write a message with a `call` part when a call starts (`outcome: 'ongoing'`, author: the caller)
   and update it (`message.updated`) when it ends: `completed` with `durationMs` from the first answer, or `missed`,
   `declined`, `cancelled`.
9. **Limits and consent.** Cap participants per call. If you record calls, everyone must be told before they join.

## Image generation

Backend checklist:

1. **A provider.** Call your image model for `generateImages` (`count` pictures at the `aspect`) and `editImage`
   (`upscale`, `inpaint` with the uploaded mask, `outpaint` in a `direction`, `crop` to an `aspect`). Answer when the
   pictures exist; for slow providers add a progress stream (and say so in the contract) rather than a long request.
2. **Store the pictures** yourself and serve them from `GET /v1/images/:imageId/content` as PNG, WebP or JPEG (the
   client refuses anything else, SVG included). Never hand the client a provider's URL.
3. **History.** Record each new generation on the one it came from (`derivedIds`) and keep `selectedImageId`.
4. **Masks.** An inpaint's mask arrives as an upload (`maskAttachmentId`): white where to repaint, transparent
   elsewhere, the picture's size.
5. **In conversations.** When the model decides to make pictures, create the generation and put an
   `image_generation` part (`generationId`, `prompt`) in the reply.
6. **Safety and limits.** Run the provider's safety filter on prompts and results; answer a refused prompt with a
   `validation` error. Rate-limit and meter by picture.

## Media files

`fetchAttachmentMedia` serves an audio or video attachment's bytes (one of `PLAYABLE_MEDIA_TYPES`) and
`fetchCaptions` its captions as WebVTT when `Attachment.hasCaptions` (make them with your speech-to-text after the
upload). The client fetches the whole file: for long videos, serve a range-capable URL instead and change
`FilePlayer` to stream from it (docs/backlog.md).

## Permissions and native apps

The web build's `Permissions-Policy` allows the microphone, the camera and display capture for the app's own origin
only while a switch uses them (`config/csp.ts`: `USES_MICROPHONE`, `USES_CAMERA`, `USES_DISPLAY_CAPTURE`). On macOS
`pnpm brand:sync` writes the camera and microphone reasons (`src/copy/en/native.ts`) and entitlements from the same
switches. Each desktop webview's behaviour is in [native-builds › Camera, microphone and screen](../native-builds.md#camera-microphone-and-screen).

## Remove a piece

Set its switch to `false` first and run `pnpm verify`: the code is folded out of the build. To delete it:

- **Voice mode:** delete `src/features/chat/voice/`, its `useVoiceMode` lines in `ConversationView.tsx` and
  `NewChatView.tsx` and the composer's `onVoiceMode`; `src/api/contract/voice.ts` with its lines in
  `src/api/contract/endpoints.ts` and `index.ts`, `VoiceEvent`/`VoiceAction` in `realtime.ts`,
  `src/api/worker/http/voice.ts` (and its spread in `http/realtime.ts`), `src/api/worker/mock/voice.ts`,
  `src/mocks/voice.mock.ts`; `voiceStream`/`audioOutput` in `src/platform` if nothing else uses them; the `chat.voice`
  copy; `VoiceStage`, `VoiceSwell`, `VoiceStatus`, `VoiceTranscript`, `PushToTalkButton`, `SpeechControls` with
  `pnpm component:remove` if no other code uses them; then the switch. `pnpm contract:openapi`.
- **Calls:** delete `src/features/chat/calls/`, the chat manifest's `overlays` entry, `useCalls` in
  `ConversationView.tsx`, the call log branch in `MessengerRow.tsx`;
  `src/api/contract/calls.ts` (its lines, `CallEvent`/`CallAction` in `realtime.ts`, the `call` MessagePart),
  `src/api/worker/http/calls.ts`, `src/api/worker/mock/calls.ts`, `src/mocks/calls.mock.ts`, the `simulateCall` dev
  hook; `media` in `src/platform` if unused; the `chat.calls` copy; then `calls` and `screenShare`.
- **Image generation:** `pnpm feature:remove images` removes the tab (its API stays while the chat uses it). Then
  delete `src/app/images/`, `GenerationCard` in `PlacedPart` and the `image_generation` case in the chat timeline, the images contract,
  HTTP, mock (`image-store.ts`, `images-reply.ts`), `src/mocks/images.mock.ts` and `pictures.ts`, the `media` copy's
  `generation` and `editor` blocks; then both image switches.
- **Media files:** delete `FilePlayer` and the playable branch in `MessageFiles`, `fetchAttachmentMedia` and
  `fetchCaptions`; then `videoPlayback`.

## Tests to add

- Unit: the controllers against the in-process mock (`tests/unit/media/voice-session.test.ts`,
  `call-controller.test.ts`), the switches on and off (`tests/unit/media/media-on.test.tsx`, `media-off.test.tsx`),
  and the API — extend them with your backend's rules.
- E2E: `tests/e2e/chat/media.spec.ts` (voice mode, a call with fake capture devices, a picture reply).

- Against a real backend: a voice turn, a two-person call through your TURN server from two networks, a generation.

**Done when:** `pnpm verify` is green, and the checklists above hold against your backend.
