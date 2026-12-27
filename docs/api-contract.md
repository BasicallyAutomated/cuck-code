# API contract

The skeleton has no backend. Its UI renders only from typed responses served by a mock backend, and those types
are the **first draft of the backend contract**. This page is that draft in prose: endpoints, pagination, the
streaming protocol, errors, and how the mock backend can be switched into every state.

Sources of truth (this page follows them):

- `src/api/contract/<feature>.ts` — TypeScript interfaces and each feature's endpoint rows and client methods
  (`defineApi`, see [Composed API](#composed-api-one-fragment-per-feature)); `endpoints.ts` lists the features
  (`FEATURE_APIS`) and derives the endpoint table; `errors.ts` holds the error codes.
- `src/api/worker/http/<feature>.ts` — the zod schemas `HttpBackend` validates every response, stream event and
  realtime frame with; a type test proves each one infers exactly its interface. Unknown object keys are stripped,
  not rejected, so a server can add fields without breaking older clients.
- `src/api/worker/http-backend.ts` — the reference HTTP client (fetch + SSE parser, session tokens, chunked
  uploads, the realtime WebSocket); `src/mocks/paginate.ts` — the reference pagination semantics.

All requests run inside `api.worker`, never on the UI thread. `config/app.config.ts` selects the backend
of production builds (`API_MODE = 'mock'` today; `'http'` uses `API_BASE_URL`; dev surfaces always run the mock,
and `VITE_API_MODE` overrides one build) and lists the origins the CSP's `connect-src` allows
(`API_ORIGINS`). Web builds should reach the API through a same-origin backend/SSE proxy; API keys never belong in
the bundle.

## Conventions

- JSON bodies (`content-type: application/json`), `accept: application/json` (or `text/event-stream` for streams).
- Ids are opaque strings — never empty, `.` or `..` (they are URL path segments; the client refuses such ids). Timestamps are ISO-8601 UTC strings.
- Path parameters are URL-encoded. Query parameters are only sent when set.
- The server may send `x-request-id`; when a failed response has no error envelope, the client uses that header
  as the error's `requestId`.

## Endpoints

| Id                               | Method            | Path                                                                           | Request                                                                   | Response                                                                                            | `ApiClient` method                                     |
| -------------------------------- | ----------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `listConversations`              | `GET`             | `/v1/conversations`                                                            | query `limit`, `before?` / `after?`, `q?`                                 | `CursorPage<ConversationSummary>`                                                                   | `listConversations(query)`                             |
| `getConversation`                | `GET`             | `/v1/conversations/:conversationId`                                            | —                                                                         | `Conversation`                                                                                      | `getConversation(id)`                                  |
| `createConversation`             | `POST`            | `/v1/conversations`                                                            | `CreateConversationRequest`                                               | `Conversation`                                                                                      | `createConversation(body)`                             |
| `listMessages`                   | `GET`             | `/v1/conversations/:conversationId/messages`                                   | query `limit`, `before?` / `after?`                                       | `CursorPage<Message>`                                                                               | `listMessages(id, query)`                              |
| `sendMessage`                    | `POST`            | `/v1/conversations/:conversationId/messages`                                   | `SendMessageRequest`                                                      | `text/event-stream` of `StreamEvent`                                                                | `sendMessage(id, body, { onEvent })`                   |
| `regenerateMessage`              | `POST`            | `/v1/conversations/:conversationId/messages/:messageId/regenerate`             | `RegenerateMessageRequest`                                                | `text/event-stream` of `StreamEvent`                                                                | `regenerateMessage(id, messageId, body, { onEvent })`  |
| `cancelMessage`                  | `POST`            | `/v1/conversations/:conversationId/messages/:messageId/cancel`                 | —                                                                         | any 2xx (body ignored)                                                                              | `StreamHandle.cancel()`                                |
| `getSettings`                    | `GET`             | `/v1/settings`                                                                 | —                                                                         | `Settings`                                                                                          | `getSettings()`                                        |
| `updateSettings`                 | `PATCH`           | `/v1/settings`                                                                 | `SettingsPatch`                                                           | `Settings` (the full, updated settings)                                                             | `updateSettings(patch)`                                |
| `getLab`                         | `GET`             | `/v1/lab`                                                                      | —                                                                         | `LabSnapshot`                                                                                       | `getLab()`                                             |
| `updateLabExperiment`            | `PATCH`           | `/v1/lab/experiments/:experimentId`                                            | `LabExperimentPatch`                                                      | `LabExperiment`                                                                                     | `updateLabExperiment(id, patch)`                       |
| `runLabSuite`                    | `POST`            | `/v1/lab/suites/:suiteId/runs`                                                 | —                                                                         | `LabRun`                                                                                            | `runLabSuite(id)`                                      |
| `proxyMedia`                     | `GET`             | `/v1/media/proxy`                                                              | query `url` (the remote image URL)                                        | raster image bytes                                                                                  | `fetchImage(url)`                                      |
| `listNotifications`              | `GET`             | `/v1/notifications`                                                            | query `limit`, `before?` / `after?`                                       | `CursorPage<AppNotification>`                                                                       | `listNotifications(query)`                             |
| `getNotificationCount`           | `GET`             | `/v1/notifications/count`                                                      | —                                                                         | `NotificationCount`                                                                                 | `getNotificationCount()`                               |
| `markNotificationsRead`          | `POST`            | `/v1/notifications/read`                                                       | `MarkNotificationsReadRequest`                                            | `NotificationCount`                                                                                 | `markNotificationsRead(body)`                          |
| `getSession`                     | `GET`             | `/v1/auth/session`                                                             | —                                                                         | `Session` (401 = signed out → `null`)                                                               | `getSession()`                                         |
| `createUpload`                   | `POST`            | `/v1/uploads`                                                                  | `UploadCreateRequest`                                                     | `UploadSession`                                                                                     | `upload(file, options)`                                |
| `uploadChunk`                    | `PUT`             | `/v1/uploads/:uploadId/chunks/:index`                                          | the chunk's bytes (`application/octet-stream`)                            | any 2xx                                                                                             | `upload(…)`                                            |
| `completeUpload`                 | `POST`            | `/v1/uploads/:uploadId/complete`                                               | —                                                                         | `Attachment`                                                                                        | `upload(…)`                                            |
| `cancelUpload`                   | `DELETE`          | `/v1/uploads/:uploadId`                                                        | —                                                                         | any 2xx                                                                                             | `UploadHandle.cancel()`                                |
| `realtime`                       | `GET` (WebSocket) | `/v1/realtime`                                                                 | see [Realtime](#realtime)                                                 | frames                                                                                              | `subscribe(listener)`                                  |
| `listDocuments`                  | `GET`             | `/v1/documents`                                                                | query `q?`, `sort?`                                                       | `DocumentList`                                                                                      | `listDocuments(query)`                                 |
| `getDocument`                    | `GET`             | `/v1/documents/:documentId`                                                    | —                                                                         | `MarkdownDocument`                                                                                  | `getDocument(documentId)`                              |
| `createDocument`                 | `POST`            | `/v1/documents`                                                                | `CreateDocumentRequest`                                                   | `MarkdownDocument`                                                                                  | `createDocument(body)`                                 |
| `updateDocument`                 | `PATCH`           | `/v1/documents/:documentId`                                                    | `UpdateDocumentRequest`                                                   | `MarkdownDocument` (409 when stale)                                                                 | `updateDocument(documentId, body)`                     |
| `deleteDocument`                 | `DELETE`          | `/v1/documents/:documentId`                                                    | —                                                                         | `DeleteDocumentResult`                                                                              | `deleteDocument(documentId)`                           |
| `listModels`                     | `GET`             | `/v1/models`                                                                   | —                                                                         | `ListModelsResult`                                                                                  | `listModels()`                                         |
| `updateConversation`             | `PATCH`           | `/v1/conversations/:conversationId`                                            | `UpdateConversationRequest`                                               | `Conversation`                                                                                      | `updateConversation(conversationId, body)`             |
| `deleteConversation`             | `DELETE`          | `/v1/conversations/:conversationId`                                            | —                                                                         | `DeleteConversationResult`                                                                          | `deleteConversation(conversationId)`                   |
| `setMessageFeedback`             | `POST`            | `/v1/conversations/:conversationId/messages/:messageId/feedback`               | `SetMessageFeedbackRequest`                                               | `SetMessageFeedbackResult`                                                                          | `setMessageFeedback(conversationId, messageId, body)`  |
| `selectMessageVersion`           | `POST`            | `/v1/conversations/:conversationId/messages/:messageId/select`                 | —                                                                         | `SelectMessageVersionResult`                                                                        | `selectMessageVersion(conversationId, messageId)`      |
| `getMessageCalls`                | `GET`             | `/v1/conversations/:conversationId/messages/:messageId/calls`                  | —                                                                         | `MessageCalls` (every AI call the reply ran through; src/api/contract/message-calls.ts)             | `getMessageCalls(conversationId, messageId)`           |
| `editMessage`                    | `POST`            | `/v1/conversations/:conversationId/messages/:messageId/edit`                   | `EditMessageRequest`                                                      | `text/event-stream` of `StreamEvent`                                                                | `editMessage(id, messageId, body, { onEvent })`        |
| `listFiles`                      | `GET`             | `/v1/files`                                                                    | query `limit`, `before?`, `folderId?`, `q?`, `sort?`, `ownerId?`, `flat?` | `CursorPage<FileEntry>`                                                                             | `listFiles(query)`                                     |
| `getFile`                        | `GET`             | `/v1/files/:fileId`                                                            | —                                                                         | `FileDetails` (with `ancestors`)                                                                    | `getFile(fileId)`                                      |
| `renameFile`                     | `PATCH`           | `/v1/files/:fileId`                                                            | `RenameFileRequest`                                                       | `FileEntry`                                                                                         | `renameFile(fileId, body)`                             |
| `deleteFile`                     | `DELETE`          | `/v1/files/:fileId`                                                            | — (a folder goes with its contents)                                       | any 2xx                                                                                             | `deleteFile(fileId)`                                   |
| `createFolder`                   | `POST`            | `/v1/folders`                                                                  | `CreateFolderRequest`                                                     | `FileEntry`                                                                                         | `createFolder(body)`                                   |
| `createFile`                     | `POST`            | `/v1/files`                                                                    | `CreateFileRequest` (a finished upload)                                   | `FileEntry`                                                                                         | `createFile(body)`                                     |
| `listParticipants`               | `GET`             | `/v1/conversations/:conversationId/participants`                               | query `limit`, `before?` / `after?`                                       | `CursorPage<Participant>`                                                                           | `listParticipants(conversationId, query)`              |
| `postMessage`                    | `POST`            | `/v1/conversations/:conversationId/posts`                                      | `PostMessageRequest`                                                      | `Message` (the stored post)                                                                         | `postMessage(conversationId, body)`                    |
| `updateMessage`                  | `PATCH`           | `/v1/conversations/:conversationId/messages/:messageId`                        | `UpdateMessageRequest`                                                    | `Message` (with `editedAt`)                                                                         | `updateMessage(conversationId, messageId, body)`       |
| `deleteMessage`                  | `DELETE`          | `/v1/conversations/:conversationId/messages/:messageId`                        | —                                                                         | `DeleteMessageResult`                                                                               | `deleteMessage(conversationId, messageId)`             |
| `setReaction`                    | `POST`            | `/v1/conversations/:conversationId/messages/:messageId/reactions`              | `SetReactionRequest`                                                      | `MessageReactions`                                                                                  | `setReaction(conversationId, messageId, body)`         |
| `listThreadReplies`              | `GET`             | `/v1/conversations/:conversationId/messages/:messageId/thread`                 | query `limit`, `before?` / `after?`                                       | `CursorPage<Message>`                                                                               | `listThreadReplies(conversationId, messageId, query)`  |
| `markConversationRead`           | `POST`            | `/v1/conversations/:conversationId/read`                                       | `MarkConversationReadRequest`                                             | `ReadState`                                                                                         | `markConversationRead(conversationId, body)`           |
| `listReadMarkers`                | `GET`             | `/v1/conversations/:conversationId/read-markers`                               | —                                                                         | `ReadMarkers`                                                                                       | `listReadMarkers(conversationId)`                      |
| `fetchAudio`                     | `GET`             | `/v1/attachments/:attachmentId/audio`                                          | —                                                                         | audio bytes (`AUDIO_TYPES`)                                                                         | `fetchAudio(attachmentId)`                             |
| `listContacts`                   | `GET`             | `/v1/contacts`                                                                 | query `limit`, `before?`, `q?`                                            | `CursorPage<Person>`                                                                                | `listContacts(query)`                                  |
| `getDocumentVersion`             | `GET`             | `/v1/documents/:documentId/versions/:version`                                  | —                                                                         | `MarkdownDocument`                                                                                  | `getDocumentVersion(documentId, version)`              |
| `listDocumentVersions`           | `GET`             | `/v1/documents/:documentId/versions`                                           | —                                                                         | `DocumentVersionList`                                                                               | `listDocumentVersions(documentId)`                     |
| `listImageGenerations`           | `GET`             | `/v1/images/generations`                                                       | query `limit`, `before?` / `after?`                                       | `CursorPage<ImageGeneration>`                                                                       | `listImageGenerations(query)`                          |
| `listImages`                     | `GET`             | `/v1/images`                                                                   | query `limit`, `before?` / `after?`                                       | `CursorPage<GeneratedImage>`                                                                        | `listImages(query)`                                    |
| `getImageGeneration`             | `GET`             | `/v1/images/generations/:generationId`                                         | —                                                                         | `ImageGeneration`                                                                                   | `getImageGeneration(generationId)`                     |
| `generateImages`                 | `POST`            | `/v1/images/generations`                                                       | `GenerateImagesRequest`                                                   | `ImageGeneration`                                                                                   | `generateImages(body)`                                 |
| `selectImage`                    | `PATCH`           | `/v1/images/generations/:generationId`                                         | `SelectImageRequest`                                                      | `ImageGeneration`                                                                                   | `selectImage(generationId, body)`                      |
| `editImage`                      | `POST`            | `/v1/images/:imageId/edits`                                                    | `EditImageRequest`                                                        | `ImageGeneration` (the new one)                                                                     | `editImage(imageId, body)`                             |
| `deleteImage`                    | `DELETE`          | `/v1/images/:imageId`                                                          | —                                                                         | `DeleteImageResult`                                                                                 | `deleteImage(imageId)`                                 |
| `getImageContent`                | `GET`             | `/v1/images/:imageId/content`                                                  | —                                                                         | picture bytes (PNG, WebP, JPEG)                                                                     | `getImageContent(imageId)`                             |
| `listVoices`                     | `GET`             | `/v1/voice/voices`                                                             | —                                                                         | `VoiceList`                                                                                         | `listVoices()`                                         |
| `startVoiceSession`              | `POST`            | `/v1/voice/sessions`                                                           | `StartVoiceSessionRequest`                                                | `VoiceSession`                                                                                      | `startVoiceSession(body)`                              |
| `endVoiceSession`                | `DELETE`          | `/v1/voice/sessions/:sessionId`                                                | —                                                                         | `VoiceSessionSummary`                                                                               | `endVoiceSession(sessionId)`                           |
| `transcribeSpeech`               | `POST`            | `/v1/voice/transcriptions`                                                     | `TranscribeSpeechRequest`                                                 | `Transcription`                                                                                     | `transcribeSpeech(body)`                               |
| `startCall`                      | `POST`            | `/v1/conversations/:conversationId/calls`                                      | `StartCallRequest`                                                        | `Call`                                                                                              | `startCall(conversationId, body)`                      |
| `getCall`                        | `GET`             | `/v1/calls/:callId`                                                            | —                                                                         | `Call`                                                                                              | `getCall(callId)`                                      |
| `answerCall`                     | `POST`            | `/v1/calls/:callId/answer`                                                     | `AnswerCallRequest`                                                       | `Call`                                                                                              | `answerCall(callId, body)`                             |
| `declineCall`                    | `POST`            | `/v1/calls/:callId/decline`                                                    | —                                                                         | `Call`                                                                                              | `declineCall(callId)`                                  |
| `leaveCall`                      | `POST`            | `/v1/calls/:callId/leave`                                                      | —                                                                         | `Call`                                                                                              | `leaveCall(callId)`                                    |
| `updateCallMedia`                | `PATCH`           | `/v1/calls/:callId/me`                                                         | `CallMediaPatch`                                                          | `Call`                                                                                              | `updateCallMedia(callId, body)`                        |
| `fetchAttachmentMedia`           | `GET`             | `/v1/attachments/:attachmentId/content`                                        | —                                                                         | audio or video bytes (`PLAYABLE_MEDIA_TYPES`)                                                       | `fetchAttachmentMedia(attachmentId)`                   |
| `fetchCaptions`                  | `GET`             | `/v1/attachments/:attachmentId/captions`                                       | —                                                                         | WebVTT (`text/vtt`)                                                                                 | `fetchCaptions(attachmentId)`                          |
| `listAuditEvents`                | `GET`             | `/v1/admin/audit`                                                              | query `limit`, `before?` / `after?`, `AuditFilters`                       | `CursorPage<AuditEvent>`                                                                            | `listAuditEvents(query)`                               |
| `exportAuditEvents`              | `POST`            | `/v1/admin/audit/export`                                                       | `ExportAuditEventsRequest`                                                | `AuditExport`                                                                                       | `exportAuditEvents(body)`                              |
| `getConversationShare`           | `GET`             | `/v1/conversations/:conversationId/share`                                      | —                                                                         | `ConversationShare`                                                                                 | `getConversationShare(id)`                             |
| `shareConversation`              | `PUT`             | `/v1/conversations/:conversationId/share`                                      | `ShareConversationRequest`                                                | `ConversationShare`                                                                                 | `shareConversation(id, body)`                          |
| `unshareConversation`            | `DELETE`          | `/v1/conversations/:conversationId/share`                                      | —                                                                         | `ConversationShare`                                                                                 | `unshareConversation(id)`                              |
| `getSharedConversation`          | `GET`             | `/v1/shared/:token`                                                            | —                                                                         | `SharedConversation`                                                                                | `getSharedConversation(token)`                         |
| `continueSharedConversation`     | `POST`            | `/v1/shared/:token/continue`                                                   | —                                                                         | `Conversation`                                                                                      | `continueSharedConversation(token)`                    |
| `listProjects`                   | `GET`             | `/v1/projects`                                                                 | query `limit`, `before?` / `after?`, `q?`, `status?`                      | `CursorPage<Project>`                                                                               | `listProjects(query)`                                  |
| `getProject`                     | `GET`             | `/v1/projects/:projectId`                                                      | —                                                                         | `ProjectDetails`                                                                                    | `getProject(id)`                                       |
| `createProject`                  | `POST`            | `/v1/projects`                                                                 | `CreateProjectRequest`                                                    | `ProjectDetails`                                                                                    | `createProject(body)`                                  |
| `updateProject`                  | `PATCH`           | `/v1/projects/:projectId`                                                      | `ProjectPatch`                                                            | `ProjectDetails`                                                                                    | `updateProject(id, body)`                              |
| `listTasks`                      | `GET`             | `/v1/projects/:projectId/tasks`                                                | query `limit`, `before?` / `after?`, `q?`, `status?`, `assigneeId?`       | `CursorPage<Task>`                                                                                  | `listTasks(id, query)`                                 |
| `createTask`                     | `POST`            | `/v1/projects/:projectId/tasks`                                                | `CreateTaskRequest`                                                       | `Task`                                                                                              | `createTask(id, body)`                                 |
| `getTask`                        | `GET`             | `/v1/tasks/:taskId`                                                            | —                                                                         | `TaskDetails`                                                                                       | `getTask(id)`                                          |
| `updateTask`                     | `PATCH`           | `/v1/tasks/:taskId`                                                            | `TaskPatch`                                                               | `TaskDetails`                                                                                       | `updateTask(id, body)`                                 |
| `deleteTask`                     | `DELETE`          | `/v1/tasks/:taskId`                                                            | —                                                                         | any 2xx                                                                                             | `deleteTask(id)`                                       |
| `listTaskComments`               | `GET`             | `/v1/tasks/:taskId/comments`                                                   | query `limit`, `before?` / `after?`                                       | `CursorPage<TaskComment>`                                                                           | `listTaskComments(id, query)`                          |
| `createTaskComment`              | `POST`            | `/v1/tasks/:taskId/comments`                                                   | `CreateTaskCommentRequest`                                                | `TaskComment`                                                                                       | `createTaskComment(id, body)`                          |
| `listProjectActivity`            | `GET`             | `/v1/projects/:projectId/activity`                                             | query `limit`, `before?` / `after?`, `taskId?`                            | `CursorPage<ActivityEvent>`                                                                         | `listProjectActivity(id, query)`                       |
| `listTaskAgents`                 | `GET`             | `/v1/task-agents`                                                              | —                                                                         | `TaskAgents`                                                                                        | `listTaskAgents()`                                     |
| `delegateTask`                   | `POST`            | `/v1/tasks/:taskId/delegate`                                                   | `DelegateTaskRequest`                                                     | `TaskDetails`                                                                                       | `delegateTask(id, body)`                               |
| `reviewTask`                     | `POST`            | `/v1/tasks/:taskId/review`                                                     | `ReviewTaskRequest`                                                       | `TaskDetails`                                                                                       | `reviewTask(id, body)`                                 |
| `listAgentRuns`                  | `GET`             | `/v1/agent-runs`                                                               | —                                                                         | `AgentRunList`                                                                                      | `listAgentRuns()`                                      |
| `getAgentRun`                    | `GET`             | `/v1/agent-runs/:runId`                                                        | —                                                                         | `AgentRun`                                                                                          | `getAgentRun(runId)`                                   |
| `startAgentRun`                  | `POST`            | `/v1/agent-runs`                                                               | `StartAgentRunRequest`                                                    | `AgentRun` (queued)                                                                                 | `startAgentRun(body)`                                  |
| `cancelAgentRun`                 | `POST`            | `/v1/agent-runs/:runId/cancel`                                                 | —                                                                         | `AgentRun`                                                                                          | `cancelAgentRun(runId)`                                |
| `listAssistants`                 | `GET`             | `/v1/assistants`                                                               | —                                                                         | `AssistantList`                                                                                     | `listAssistants()`                                     |
| `createAssistant`                | `POST`            | `/v1/assistants`                                                               | `AssistantInput`                                                          | `Assistant`                                                                                         | `createAssistant(body)`                                |
| `updateAssistant`                | `PATCH`           | `/v1/assistants/:assistantId`                                                  | `AssistantPatch`                                                          | `Assistant`                                                                                         | `updateAssistant(assistantId, body)`                   |
| `deleteAssistant`                | `DELETE`          | `/v1/assistants/:assistantId`                                                  | —                                                                         | `DeletedRecord`                                                                                     | `deleteAssistant(assistantId)`                         |
| `listPrompts`                    | `GET`             | `/v1/prompts`                                                                  | query `q?`                                                                | `PromptList`                                                                                        | `listPrompts(query)`                                   |
| `createPrompt`                   | `POST`            | `/v1/prompts`                                                                  | `PromptInput`                                                             | `SavedPrompt`                                                                                       | `createPrompt(body)`                                   |
| `updatePrompt`                   | `PATCH`           | `/v1/prompts/:promptId`                                                        | `PromptPatch`                                                             | `SavedPrompt`                                                                                       | `updatePrompt(promptId, body)`                         |
| `deletePrompt`                   | `DELETE`          | `/v1/prompts/:promptId`                                                        | —                                                                         | `DeletedRecord`                                                                                     | `deletePrompt(promptId)`                               |
| `listMemories`                   | `GET`             | `/v1/memories`                                                                 | —                                                                         | `MemoryList`                                                                                        | `listMemories()`                                       |
| `updateMemory`                   | `PATCH`           | `/v1/memories/:memoryId`                                                       | `MemoryPatch`                                                             | `MemoryItem`                                                                                        | `updateMemory(memoryId, body)`                         |
| `deleteMemory`                   | `DELETE`          | `/v1/memories/:memoryId`                                                       | —                                                                         | `DeletedRecord`                                                                                     | `deleteMemory(memoryId)`                               |
| `clearMemories`                  | `DELETE`          | `/v1/memories`                                                                 | —                                                                         | `ClearMemoriesResult`                                                                               | `clearMemories()`                                      |
| `getPersonalization`             | `GET`             | `/v1/personalization`                                                          | —                                                                         | `Personalization`                                                                                   | `getPersonalization()`                                 |
| `updatePersonalization`          | `PATCH`           | `/v1/personalization`                                                          | `PersonalizationPatch`                                                    | `Personalization`                                                                                   | `updatePersonalization(body)`                          |
| `listConnectors`                 | `GET`             | `/v1/connectors`                                                               | —                                                                         | `ConnectorList`                                                                                     | `listConnectors()`                                     |
| `getConnector`                   | `GET`             | `/v1/connectors/:connectorId`                                                  | —                                                                         | `ConnectorDetails`                                                                                  | `getConnector(connectorId)`                            |
| `createConnector`                | `POST`            | `/v1/connectors`                                                               | `CreateConnectorRequest`                                                  | `ConnectorDetails`                                                                                  | `createConnector(body)`                                |
| `updateConnector`                | `PATCH`           | `/v1/connectors/:connectorId`                                                  | `ConnectorPatch`                                                          | `ConnectorDetails`                                                                                  | `updateConnector(connectorId, body)`                   |
| `deleteConnector`                | `DELETE`          | `/v1/connectors/:connectorId`                                                  | —                                                                         | `DeletedRecord`                                                                                     | `deleteConnector(connectorId)`                         |
| `authorizeConnector`             | `POST`            | `/v1/connectors/:connectorId/authorize`                                        | —                                                                         | `ConnectorAuthorization`                                                                            | `authorizeConnector(connectorId)`                      |
| `refreshConnector`               | `POST`            | `/v1/connectors/:connectorId/refresh`                                          | —                                                                         | `ConnectorDetails`                                                                                  | `refreshConnector(connectorId)`                        |
| `listTools`                      | `GET`             | `/v1/tools`                                                                    | —                                                                         | `ToolList`                                                                                          | `listTools()`                                          |
| `setToolPermission`              | `PUT`             | `/v1/tools/:toolId/permission`                                                 | `SetToolPermissionRequest`                                                | `ToolInfo`                                                                                          | `setToolPermission(toolId, body)`                      |
| `getConversationContext`         | `GET`             | `/v1/conversations/:conversationId/context`                                    | —                                                                         | `ConversationContext`                                                                               | `getConversationContext(conversationId)`               |
| `getNewConversationContext`      | `GET`             | `/v1/new-conversation-context`                                                 | query `temporary?`                                                        | `NewConversationContext`                                                                            | `getNewConversationContext(query)`                     |
| `updateConversationContext`      | `PATCH`           | `/v1/conversations/:conversationId/context`                                    | `ConversationContextPatch`                                                | `ConversationContext`                                                                               | `updateConversationContext(conversationId, body)`      |
| `startConversationAgent`         | `POST`            | `/v1/conversations/:conversationId/agent`                                      | —                                                                         | `ConversationContext`                                                                               | `startConversationAgent(conversationId)`               |
| `listSpaces`                     | `GET`             | `/v1/spaces`                                                                   | —                                                                         | `SpaceList`                                                                                         | `listSpaces()`                                         |
| `getSpace`                       | `GET`             | `/v1/spaces/:spaceId`                                                          | —                                                                         | `SpaceDetails`                                                                                      | `getSpace(spaceId)`                                    |
| `createSpace`                    | `POST`            | `/v1/spaces`                                                                   | `SpaceInput`                                                              | `SpaceDetails`                                                                                      | `createSpace(body)`                                    |
| `updateSpace`                    | `PATCH`           | `/v1/spaces/:spaceId`                                                          | `SpacePatch`                                                              | `SpaceDetails`                                                                                      | `updateSpace(spaceId, body)`                           |
| `deleteSpace`                    | `DELETE`          | `/v1/spaces/:spaceId`                                                          | —                                                                         | `DeletedRecord`                                                                                     | `deleteSpace(spaceId)`                                 |
| `addSpaceFile`                   | `POST`            | `/v1/spaces/:spaceId/files`                                                    | `AddUploadRequest`                                                        | `SpaceDetails`                                                                                      | `addSpaceFile(spaceId, body)`                          |
| `removeSpaceFile`                | `DELETE`          | `/v1/spaces/:spaceId/files/:fileId`                                            | —                                                                         | `SpaceDetails`                                                                                      | `removeSpaceFile(spaceId, fileId)`                     |
| `listSpaceConversations`         | `GET`             | `/v1/spaces/:spaceId/conversations`                                            | query `limit`, `before?` / `after?`                                       | `CursorPage<ConversationSummary>`                                                                   | `listSpaceConversations(spaceId, query)`               |
| `listKnowledgeBases`             | `GET`             | `/v1/knowledge-bases`                                                          | —                                                                         | `KnowledgeBaseList`                                                                                 | `listKnowledgeBases()`                                 |
| `getKnowledgeBase`               | `GET`             | `/v1/knowledge-bases/:knowledgeBaseId`                                         | —                                                                         | `KnowledgeBaseDetails`                                                                              | `getKnowledgeBase(knowledgeBaseId)`                    |
| `createKnowledgeBase`            | `POST`            | `/v1/knowledge-bases`                                                          | `KnowledgeBaseInput`                                                      | `KnowledgeBaseDetails`                                                                              | `createKnowledgeBase(body)`                            |
| `deleteKnowledgeBase`            | `DELETE`          | `/v1/knowledge-bases/:knowledgeBaseId`                                         | —                                                                         | `DeletedRecord`                                                                                     | `deleteKnowledgeBase(knowledgeBaseId)`                 |
| `addKnowledgeDocument`           | `POST`            | `/v1/knowledge-bases/:knowledgeBaseId/documents`                               | `AddUploadRequest`                                                        | `KnowledgeBaseDetails`                                                                              | `addKnowledgeDocument(knowledgeBaseId, body)`          |
| `removeKnowledgeDocument`        | `DELETE`          | `/v1/knowledge-bases/:knowledgeBaseId/documents/:documentId`                   | —                                                                         | `KnowledgeBaseDetails`                                                                              | `removeKnowledgeDocument(knowledgeBaseId, documentId)` |
| `importConversations`            | `POST`            | `/v1/imports`                                                                  | `ImportConversationsRequest`                                              | `ImportConversationsResult`                                                                         | `importConversations(body)`                            |
| `listCodeLanes`                  | `GET`             | `/v1/code/projects/:projectId/lanes`                                           | query `limit`, `before?` / `after?`                                       | `LaneList`                                                                                          | `listCodeLanes(projectId, query)`                      |
| `markCodeLaneReady`              | `POST`            | `/v1/code/projects/:projectId/lanes/:laneId/ready`                             | —                                                                         | `LaneSummary`                                                                                       | `markCodeLaneReady(projectId, laneId)`                 |
| `discardCodeLane`                | `POST`            | `/v1/code/projects/:projectId/lanes/:laneId/discard`                           | —                                                                         | `LaneSummary`                                                                                       | `discardCodeLane(projectId, laneId)`                   |
| `openCodeSessionLane`            | `POST`            | `/v1/code/projects/:projectId/sessions/:sessionId/lane`                        | —                                                                         | `LaneSummary`                                                                                       | `openCodeSessionLane(projectId, sessionId)`            |
| `getCodeBlame`                   | `GET`             | `/v1/code/projects/:projectId/blame`                                           | query `path`, `line`, `laneId?`                                           | `CodeBlame`                                                                                         | `getCodeBlame(projectId, query)`                       |
| `getServiceStatus`               | `GET`             | `/v1/status`                                                                   | query `platform`, `version` (anonymous)                                   | `ServiceStatus`                                                                                     | `getServiceStatus(query)`                              |
| `listApps`                       | `GET`             | `/v1/apps`                                                                     | query `scope?`, `kind?`                                                   | `AppList`                                                                                           | `listApps(query)`                                      |
| `getApp`                         | `GET`             | `/v1/apps/:appId`                                                              | query `share?`                                                            | `App`                                                                                               | `getApp(appId, query)`                                 |
| `createApp`                      | `POST`            | `/v1/apps`                                                                     | `CreateAppRequest`                                                        | `App`                                                                                               | `createApp(body)`                                      |
| `updateApp`                      | `PATCH`           | `/v1/apps/:appId`                                                              | `UpdateAppRequest`                                                        | `App`                                                                                               | `updateApp(appId, body)`                               |
| `deleteApp`                      | `DELETE`          | `/v1/apps/:appId`                                                              | —                                                                         | `DeleteAppResult`                                                                                   | `deleteApp(appId)`                                     |
| `listAppVersions`                | `GET`             | `/v1/apps/:appId/versions`                                                     | —                                                                         | `AppVersionList`                                                                                    | `listAppVersions(appId)`                               |
| `restoreAppVersion`              | `POST`            | `/v1/apps/:appId/versions/:version/restore`                                    | —                                                                         | `App`                                                                                               | `restoreAppVersion(appId, version)`                    |
| `listAppRecords`                 | `GET`             | `/v1/apps/:appId/collections/:collectionId/records`                            | query `share?`                                                            | `AppRecordList`                                                                                     | `listAppRecords(appId, collectionId)`                  |
| `createAppRecord`                | `POST`            | `/v1/apps/:appId/collections/:collectionId/records`                            | `CreateAppRecordRequest`, query `share?`                                  | `AppDataRecord`                                                                                     | `createAppRecord(appId, collectionId, body)`           |
| `deleteAppRecord`                | `DELETE`          | `/v1/apps/:appId/collections/:collectionId/records/:recordId`                  | —                                                                         | `DeleteAppRecordResult`                                                                             | `deleteAppRecord(appId, collectionId, id)`             |
| `clearAppCollection`             | `DELETE`          | `/v1/apps/:appId/collections/:collectionId/records`                            | —                                                                         | `ClearAppCollectionResult`                                                                          | `clearAppCollection(appId, collectionId)`              |
| `publishApp`                     | `POST`            | `/v1/apps/:appId/publish`                                                      | `PublishAppRequest`                                                       | `App`                                                                                               | `publishApp(appId)`                                    |
| `unpublishApp`                   | `DELETE`          | `/v1/apps/:appId/publish`                                                      | —                                                                         | `App`                                                                                               | `unpublishApp(appId)`                                  |
| `getAppStorage`                  | `GET`             | `/v1/apps/:appId/storage`                                                      | —                                                                         | `AppStorage`                                                                                        | `getAppStorage(appId)`                                 |
| `setAppStorageItem`              | `PUT`             | `/v1/apps/:appId/storage/:key`                                                 | `SetAppStorageRequest`                                                    | `AppStorage`                                                                                        | `setAppStorageItem(appId, key, body)`                  |
| `askAppAssistant`                | `POST`            | `/v1/apps/:appId/ask`                                                          | `AskAppAssistantRequest`                                                  | `AskAppAssistantResult`                                                                             | `askAppAssistant(appId, body)`                         |
| `proxyAppFetch`                  | `POST`            | `/v1/apps/:appId/fetch`                                                        | `AppProxyFetchRequest`                                                    | `AppProxyFetchResult`                                                                               | `proxyAppFetch(appId, body)`                           |
| `getPlans`                       | `GET`             | `/v1/billing/plans`                                                            | —                                                                         | `PlanCatalog`                                                                                       | `getPlans()`                                           |
| `getSubscription`                | `GET`             | `/v1/billing/subscription`                                                     | —                                                                         | `Subscription`                                                                                      | `getSubscription()`                                    |
| `getEntitlements`                | `GET`             | `/v1/billing/entitlements`                                                     | —                                                                         | `Entitlements`                                                                                      | `getEntitlements()`                                    |
| `changePlan`                     | `POST`            | `/v1/billing/subscription`                                                     | `ChangePlanRequest`                                                       | `PlanChangeResult`                                                                                  | `changePlan(body)`                                     |
| `openBillingPortal`              | `POST`            | `/v1/billing/portal`                                                           | —                                                                         | `BillingPortalSession`                                                                              | `openBillingPortal()`                                  |
| `listInvoices`                   | `GET`             | `/v1/billing/invoices`                                                         | query `limit`, `before?` / `after?`                                       | `CursorPage<Invoice>`                                                                               | `listInvoices(query)`                                  |
| `getFlags`                       | `GET`             | `/v1/flags`                                                                    | —                                                                         | `FlagValues`                                                                                        | `getFlags()`                                           |
| `listIntegrations`               | `GET`             | `/v1/integrations`                                                             | query `q?`, `category?`, `installed?`                                     | `IntegrationList`                                                                                   | `listIntegrations(query)`                              |
| `getIntegration`                 | `GET`             | `/v1/integrations/:integrationId`                                              | —                                                                         | `Integration`                                                                                       | `getIntegration(integrationId)`                        |
| `installIntegration`             | `POST`            | `/v1/integrations/:integrationId/installation`                                 | `InstallIntegrationRequest`                                               | `Integration`                                                                                       | `installIntegration(integrationId, body)`              |
| `updateIntegration`              | `PATCH`           | `/v1/integrations/:integrationId/installation`                                 | `UpdateIntegrationRequest`                                                | `Integration`                                                                                       | `updateIntegration(integrationId, body)`               |
| `uninstallIntegration`           | `DELETE`          | `/v1/integrations/:integrationId/installation`                                 | —                                                                         | `Integration`                                                                                       | `uninstallIntegration(integrationId)`                  |
| `listPlugins`                    | `GET`             | `/v1/plugins`                                                                  | —                                                                         | `InstalledPluginList`                                                                               | `listPlugins()`                                        |
| `getPluginBundle`                | `GET`             | `/v1/plugins/:pluginId/bundle`                                                 | —                                                                         | `PluginBundle`                                                                                      | `getPluginBundle(pluginId)`                            |
| `updatePlugin`                   | `PATCH`           | `/v1/plugins/:pluginId`                                                        | `PluginPatch`                                                             | `InstalledPlugin`                                                                                   | `updatePlugin(pluginId, body)`                         |
| `getPluginStorage`               | `GET`             | `/v1/plugins/:pluginId/storage`                                                | —                                                                         | `PluginStorage`                                                                                     | `getPluginStorage(pluginId)`                           |
| `setPluginStorageItem`           | `PATCH`           | `/v1/plugins/:pluginId/storage`                                                | `SetPluginStorageRequest`                                                 | `PluginStorage`                                                                                     | `setPluginStorageItem(pluginId, body)`                 |
| `assistSheet`                    | `POST`            | `/v1/documents/:documentId/assist`                                             | `SheetAssistRequest`                                                      | `SheetAssistResult`                                                                                 | `assistSheet(documentId, body)`                        |
| `listCodeProjects`               | `GET`             | `/v1/code/projects`                                                            | query `limit`, `before?` / `after?`, `scope?` (`all`: admins only)        | `CursorPage<CodeProject>`                                                                           | `listCodeProjects(query)`                              |
| `createCodeProject`              | `POST`            | `/v1/code/projects`                                                            | `CreateCodeProjectRequest`                                                | `CodeProject`                                                                                       | `createCodeProject(body)`                              |
| `getCodeProject`                 | `GET`             | `/v1/code/projects/:projectId`                                                 | —                                                                         | `CodeProject`                                                                                       | `getCodeProject(projectId)`                            |
| `updateCodeProject`              | `PATCH`           | `/v1/code/projects/:projectId`                                                 | `UpdateCodeProjectRequest`                                                | `CodeProject`                                                                                       | `updateCodeProject(projectId, body)`                   |
| `listCodeTree`                   | `GET`             | `/v1/code/projects/:projectId/tree`                                            | query `path?`                                                             | `CodeTreeListing`                                                                                   | `listCodeTree(projectId, query)`                       |
| `readCodeFile`                   | `GET`             | `/v1/code/projects/:projectId/file`                                            | query `path`, `startLine?`, `endLine?`                                    | `CodeFile`                                                                                          | `readCodeFile(projectId, query)`                       |
| `readCodeFileBytes`              | `GET`             | `/v1/code/projects/:projectId/file-bytes`                                      | query `path`                                                              | `Blob` (the file's bytes, `Range` served)                                                           | `readCodeFileBytes(projectId, query)`                  |
| `writeCodeFile`                  | `PUT`             | `/v1/code/projects/:projectId/file`                                            | `WriteCodeFileRequest`                                                    | `CodeFileWritten`                                                                                   | `writeCodeFile(projectId, body)`                       |
| `createCodeFolder`               | `POST`            | `/v1/code/projects/:projectId/folders`                                         | `CreateCodeFolderRequest`                                                 | `CodeFolderCreated`                                                                                 | `createCodeFolder(projectId, body)`                    |
| `placeCodeUpload`                | `POST`            | `/v1/code/projects/:projectId/uploads`                                         | `PlaceCodeUploadRequest`                                                  | `CodeUploadPlaced`                                                                                  | `placeCodeUpload(projectId, body)`                     |
| `searchCode`                     | `GET`             | `/v1/code/projects/:projectId/search`                                          | query `q`, `regex?`, `caseSensitive?`, `include?`, `limit?`               | `CodeSearchResult`                                                                                  | `searchCode(projectId, query)`                         |
| `listCodeFiles`                  | `GET`             | `/v1/code/projects/:projectId/files`                                           | query `q?`, `limit?`                                                      | `CodeFileList`                                                                                      | `listCodeFiles(projectId, query)`                      |
| `listCodeProjectEgress`          | `GET`             | `/v1/code/projects/:projectId/egress`                                          | —                                                                         | `CodeProjectEgress`                                                                                 | `listCodeProjectEgress(projectId)`                     |
| `getCodeProjectDataTrail`        | `GET`             | `/v1/code/projects/:projectId/data-trail`                                      | —                                                                         | `CodeProjectDataTrail` (newest 200; the project's and the org's blocks)                             | `getCodeProjectDataTrail(projectId)`                   |
| `updateCodeProjectBlocks`        | `PUT`             | `/v1/code/projects/:projectId/blocks`                                          | `UpdateGovernanceBlocksRequest` (the whole list)                          | `CodeProjectDataTrail`                                                                              | `updateCodeProjectBlocks(projectId, body)`             |
| `listCodeProjectSecrets`         | `GET`             | `/v1/code/projects/:projectId/secrets`                                         | —                                                                         | `ProjectSecretList`                                                                                 | `listCodeProjectSecrets(projectId)`                    |
| `putCodeProjectSecret`           | `PUT`             | `/v1/code/projects/:projectId/secrets/:name`                                   | `PutProjectSecretRequest` (write-only value)                              | `ProjectSecret`                                                                                     | `putCodeProjectSecret(projectId, name, body)`          |
| `deleteCodeProjectSecret`        | `DELETE`          | `/v1/code/projects/:projectId/secrets/:name`                                   | —                                                                         | `null`                                                                                              | `deleteCodeProjectSecret(projectId, name)`             |
| `listOrgSecrets`                 | `GET`             | `/v1/code/org-secrets`                                                         | —                                                                         | `ProjectSecretList`                                                                                 | `listOrgSecrets()`                                     |
| `putOrgSecret`                   | `PUT`             | `/v1/code/org-secrets/:name`                                                   | `PutProjectSecretRequest` (write-only value)                              | `ProjectSecret`                                                                                     | `putOrgSecret(name, body)`                             |
| `deleteOrgSecret`                | `DELETE`          | `/v1/code/org-secrets/:name`                                                   | —                                                                         | `null`                                                                                              | `deleteOrgSecret(name)`                                |
| `getCodeProjectBackup`           | `GET`             | `/v1/code/projects/:projectId/backup`                                          | —                                                                         | `CodeProjectBackup`                                                                                 | `getCodeProjectBackup(projectId)`                      |
| `checkCodeProjectBackup`         | `POST`            | `/v1/code/projects/:projectId/backup/check`                                    | —                                                                         | `CodeProjectBackup`                                                                                 | `checkCodeProjectBackup(projectId)`                    |
| `getCodeBackupSettings`          | `GET`             | `/v1/code/backups/settings`                                                    | —                                                                         | `CodeBackupSettings`                                                                                | `getCodeBackupSettings()`                              |
| `updateCodeBackupSettings`       | `PUT`             | `/v1/code/backups/settings`                                                    | `UpdateCodeBackupSettingsRequest`                                         | `CodeBackupSettings`                                                                                | `updateCodeBackupSettings(body)`                       |
| `getCodeGitStatus`               | `GET`             | `/v1/code/projects/:projectId/git/status`                                      | —                                                                         | `GitStatusOutput`                                                                                   | `getCodeGitStatus(projectId)`                          |
| `getCodeGitDiff`                 | `GET`             | `/v1/code/projects/:projectId/git/diff`                                        | query `path?`, `staged?`                                                  | `GitDiffOutput`                                                                                     | `getCodeGitDiff(projectId, query)`                     |
| `commitCode`                     | `POST`            | `/v1/code/projects/:projectId/git/commits`                                     | `CommitCodeRequest`                                                       | `GitCommitOutput`                                                                                   | `commitCode(projectId, body)`                          |
| `listCodeCommits`                | `GET`             | `/v1/code/projects/:projectId/git/commits`                                     | query `limit`, `before?` / `after?`, `path?`                              | `CursorPage<GitCommit>`                                                                             | `listCodeCommits(projectId, query)`                    |
| `listCodeBranches`               | `GET`             | `/v1/code/projects/:projectId/git/branches`                                    | —                                                                         | `GitBranchListOutput`                                                                               | `listCodeBranches(projectId)`                          |
| `createCodeBranch`               | `POST`            | `/v1/code/projects/:projectId/git/branches`                                    | `CreateCodeBranchRequest`                                                 | `GitBranchOutput`                                                                                   | `createCodeBranch(projectId, body)`                    |
| `switchCodeBranch`               | `POST`            | `/v1/code/projects/:projectId/git/switch`                                      | `SwitchCodeBranchRequest`                                                 | `GitBranchOutput`                                                                                   | `switchCodeBranch(projectId, body)`                    |
| `openCodeTerminal`               | `POST`            | `/v1/code/projects/:projectId/terminals`                                       | `OpenCodeTerminalRequest`                                                 | `CodeTerminal`                                                                                      | `openCodeTerminal(projectId, body)`                    |
| `closeCodeTerminal`              | `DELETE`          | `/v1/code/projects/:projectId/terminals/:terminalId`                           | —                                                                         | `CodeTerminal`                                                                                      | `closeCodeTerminal(projectId, terminalId)`             |
| `startCodeTestRun`               | `POST`            | `/v1/code/projects/:projectId/test-runs`                                       | `StartCodeTestRunRequest`                                                 | `CodeTestRun`                                                                                       | `startCodeTestRun(projectId, body)`                    |
| `getCodeTestRun`                 | `GET`             | `/v1/code/projects/:projectId/test-runs/:runId`                                | —                                                                         | `CodeTestRun`                                                                                       | `getCodeTestRun(projectId, runId)`                     |
| `cancelCodeTestRun`              | `POST`            | `/v1/code/projects/:projectId/test-runs/:runId/cancel`                         | —                                                                         | `CodeTestRun`                                                                                       | `cancelCodeTestRun(projectId, runId)`                  |
| `getCodeDiagnostics`             | `GET`             | `/v1/code/projects/:projectId/diagnostics`                                     | query `path?`                                                             | `CodeDiagnostics`                                                                                   | `getCodeDiagnostics(projectId, query)`                 |
| `listCodeSessions`               | `GET`             | `/v1/code/projects/:projectId/sessions`                                        | query `limit`, `before?` / `after?`                                       | `CursorPage<CodeSession>`                                                                           | `listCodeSessions(projectId, query)`                   |
| `startCodeSession`               | `POST`            | `/v1/code/projects/:projectId/sessions`                                        | `StartCodeSessionRequest`                                                 | `CodeSession`                                                                                       | `startCodeSession(projectId, body)`                    |
| `getCodeSession`                 | `GET`             | `/v1/code/sessions/:sessionId`                                                 | —                                                                         | `CodeSession`                                                                                       | `getCodeSession(sessionId)`                            |
| `updateCodeSession`              | `PATCH`           | `/v1/code/sessions/:sessionId`                                                 | `UpdateCodeSessionRequest` (`pinned?` pins or unpins)                     | `CodeSession`                                                                                       | `updateCodeSession(sessionId, body)`                   |
| `listCodeSessionMessages`        | `GET`             | `/v1/code/sessions/:sessionId/messages`                                        | query `limit`, `before?` / `after?`                                       | `CursorPage<Message>`                                                                               | `listCodeSessionMessages(sessionId, query)`            |
| `sendCodeMessage`                | `POST`            | `/v1/code/sessions/:sessionId/messages`                                        | `SendCodeMessageRequest`                                                  | `text/event-stream` of `StreamEvent`                                                                | `sendCodeMessage(sessionId, body, options)`            |
| `steerCodeMessage`               | `POST`            | `/v1/code/sessions/:sessionId/steers`                                          | `SteerCodeMessageRequest`                                                 | `SteerCodeMessageResult`                                                                            | `steerCodeMessage(sessionId, body)`                    |
| `cancelCodeMessage`              | `POST`            | `/v1/code/sessions/:sessionId/messages/:messageId/cancel`                      | —                                                                         | `null` (internal: a reply's stop)                                                                   | — (`StreamHandle.cancel`)                              |
| `respondCodePermission`          | `POST`            | `/v1/code/sessions/:sessionId/permissions/:requestId`                          | `RespondCodePermissionRequest`                                            | `PermissionRequestPart`                                                                             | `respondCodePermission(sessionId, requestId, body)`    |
| `decideCodeEdit`                 | `POST`            | `/v1/code/sessions/:sessionId/edits/:editId`                                   | `DecideCodeEditRequest`                                                   | `FileEditPart`                                                                                      | `decideCodeEdit(sessionId, editId, body)`              |
| `reviewCodeHunk`                 | `POST`            | `/v1/code/sessions/:sessionId/reviews/:partId`                                 | `ReviewCodeHunkRequest`                                                   | `ReviewHunkPart`                                                                                    | `reviewCodeHunk(sessionId, partId, body)`              |
| `restoreCodeCheckpoint`          | `POST`            | `/v1/code/sessions/:sessionId/checkpoints/:checkpointId/restore`               | —                                                                         | `RestoreCodeCheckpointResult`                                                                       | `restoreCodeCheckpoint(sessionId, checkpointId)`       |
| `submitCodeToolResult`           | `POST`            | `/v1/code/sessions/:sessionId/tool-results`                                    | `SubmitCodeToolResultRequest`                                             | `null`                                                                                              | `submitCodeToolResult(sessionId, body)`                |
| `rewindCodeSession`              | `POST`            | `/v1/code/sessions/:sessionId/messages/:messageId/rewind`                      | `RewindCodeSessionRequest`                                                | `RewindCodeSessionResult`                                                                           | `rewindCodeSession(sessionId, messageId, body?)`       |
| `compactCodeSession`             | `POST`            | `/v1/code/sessions/:sessionId/compact`                                         | `CompactCodeSessionRequest`                                               | `CompactCodeSessionResult`                                                                          | `compactCodeSession(sessionId, body)`                  |
| `getCodeSessionContext`          | `GET`             | `/v1/code/sessions/:sessionId/context`                                         | —                                                                         | `CodeStartingContext`                                                                               | `getCodeSessionContext(sessionId)`                     |
| `listCodeSubagents`              | `GET`             | `/v1/code/sessions/:sessionId/subagents`                                       | —                                                                         | `SubagentList`                                                                                      | `listCodeSubagents(sessionId)`                         |
| `actOnCodeSubagent`              | `POST`            | `/v1/code/sessions/:sessionId/subagents/:subagentId`                           | `ActOnCodeSubagentRequest`                                                | `SubagentNode`                                                                                      | `actOnCodeSubagent(sessionId, subagentId, body)`       |
| `listProjectCandidates`          | `GET`             | `/v1/projects/:projectId/candidates`                                           | `ListProjectCandidatesQuery` (query)                                      | `ProjectCandidates`                                                                                 | `listProjectCandidates(projectId, query)`              |
| `addProjectMembers`              | `POST`            | `/v1/projects/:projectId/members`                                              | `AddProjectMembersRequest`                                                | `ProjectDetails`                                                                                    | `addProjectMembers(projectId, body)`                   |
| `updateProjectMember`            | `PATCH`           | `/v1/projects/:projectId/members/:personId`                                    | `ProjectMemberPatch`                                                      | `ProjectDetails`                                                                                    | `updateProjectMember(projectId, personId, body)`       |
| `removeProjectMember`            | `DELETE`          | `/v1/projects/:projectId/members/:personId`                                    | —                                                                         | `ProjectDetails`                                                                                    | `removeProjectMember(projectId, personId)`             |
| `transferProjectOwnership`       | `POST`            | `/v1/projects/:projectId/transfer`                                             | `TransferProjectOwnershipRequest`                                         | `ProjectDetails`                                                                                    | `transferProjectOwnership(projectId, body)`            |
| `inviteProjectMembers`           | `POST`            | `/v1/projects/:projectId/invites`                                              | `InviteProjectMembersRequest`                                             | `InviteProjectMembersResult`                                                                        | `inviteProjectMembers(projectId, body)`                |
| `revokeProjectInvite`            | `DELETE`          | `/v1/projects/:projectId/invites/:inviteId`                                    | —                                                                         | `null`                                                                                              | `revokeProjectInvite(projectId, inviteId)`             |
| `createReport`                   | `POST`            | `/v1/reports`                                                                  | `CreateReportRequest`                                                     | `Report`                                                                                            | `createReport(body)`                                   |
| `listMyReports`                  | `GET`             | `/v1/reports`                                                                  | query `limit`, `before?` / `after?`                                       | `CursorPage<Report>`                                                                                | `listMyReports(query)`                                 |
| `listBlockedPeople`              | `GET`             | `/v1/blocks`                                                                   | —                                                                         | `BlockedPeople`                                                                                     | `listBlockedPeople()`                                  |
| `blockPerson`                    | `POST`            | `/v1/blocks`                                                                   | `BlockPersonRequest`                                                      | `BlockedPerson`                                                                                     | `blockPerson(body)`                                    |
| `unblockPerson`                  | `DELETE`          | `/v1/blocks/:personId`                                                         | —                                                                         | `null` (204)                                                                                        | `unblockPerson(personId)`                              |
| `listMutes`                      | `GET`             | `/v1/mutes`                                                                    | —                                                                         | `Mutes`                                                                                             | `listMutes()`                                          |
| `createMute`                     | `POST`            | `/v1/mutes`                                                                    | `CreateMuteRequest`                                                       | `Mute`                                                                                              | `createMute(body)`                                     |
| `deleteMute`                     | `DELETE`          | `/v1/mutes/:muteId`                                                            | —                                                                         | `null` (204)                                                                                        | `deleteMute(muteId)`                                   |
| `listModerationCases`            | `GET`             | `/v1/moderation/cases`                                                         | query `limit`, `before?` / `after?`, `status?`, `reason?`, `severity?`    | `CursorPage<ModerationCase>`                                                                        | `listModerationCases(query)`                           |
| `getModerationCase`              | `GET`             | `/v1/moderation/cases/:caseId`                                                 | —                                                                         | `ModerationCaseDetail`                                                                              | `getModerationCase(caseId)`                            |
| `actOnModerationCases`           | `POST`            | `/v1/moderation/actions`                                                       | `ActOnModerationCasesRequest`                                             | `ModerationCases`                                                                                   | `actOnModerationCases(body)`                           |
| `listHelpArticles`               | `GET`             | `/v1/help/articles`                                                            | query `locale`                                                            | `HelpIndex`                                                                                         | `listHelpArticles(query)`                              |
| `getHelpArticle`                 | `GET`             | `/v1/help/articles/:articleId`                                                 | query `locale`                                                            | `HelpArticleDocument`                                                                               | `getHelpArticle(articleId, query)`                     |
| `sendFeedback`                   | `POST`            | `/v1/feedback`                                                                 | `FeedbackRequest`                                                         | `FeedbackReceipt`                                                                                   | `sendFeedback(body)`                                   |
| `getChangelog`                   | `GET`             | `/v1/changelog`                                                                | query `locale`                                                            | `Changelog`                                                                                         | `getChangelog(query)`                                  |
| `getWhatsNewSettings`            | `GET`             | `/v1/settings/whats-new`                                                       | —                                                                         | `WhatsNewSettings`                                                                                  | `getWhatsNewSettings()`                                |
| `updateWhatsNewSettings`         | `PATCH`           | `/v1/settings/whats-new`                                                       | `WhatsNewSettingsPatch`                                                   | `WhatsNewSettings`                                                                                  | `updateWhatsNewSettings(patch)`                        |
| `getDisplayPreferences`          | `GET`             | `/v1/settings/display`                                                         | —                                                                         | `DisplayPreferences`                                                                                | `getDisplayPreferences()`                              |
| `updateDisplayPreferences`       | `PATCH`           | `/v1/settings/display`                                                         | `DisplayPreferencesPatch`                                                 | `DisplayPreferences`                                                                                | `updateDisplayPreferences(patch)`                      |
| `proxyModel`                     | `GET`             | `/v1/media/proxy/model`                                                        | query `url` (the remote model URL)                                        | glTF bytes (`MODEL_PROXY_TYPES`)                                                                    | `fetchModel(url)`                                      |
| `verifyAuditLog`                 | `GET`             | `/v1/admin/audit/verify`                                                       | —                                                                         | `VerifyAuditLogResult`                                                                              | `verifyAuditLog()`                                     |
| `listApprovals`                  | `GET`             | `/v1/approvals`                                                                | query `ListApprovalsQuery` (state, source, risk, tool, run, assignee)     | `CursorPage<ApprovalRequest>`                                                                       | `listApprovals(query)`                                 |
| `getApprovalCounts`              | `GET`             | `/v1/approvals/counts`                                                         | —                                                                         | `ApprovalCounts`                                                                                    | `getApprovalCounts()`                                  |
| `createApproval`                 | `POST`            | `/v1/approvals`                                                                | `CreateApprovalRequest`                                                   | `ApprovalCreated` (record + execute-once token)                                                     | `createApproval(body)`                                 |
| `getApproval`                    | `GET`             | `/v1/approvals/:approvalId`                                                    | —                                                                         | `ApprovalRequest`                                                                                   | `getApproval(approvalId)`                              |
| `respondToApproval`              | `POST`            | `/v1/approvals/:approvalId/decision`                                           | `RespondToApprovalRequest` (action, argsHash, edits, comment)             | `ApprovalRequest`                                                                                   | `respondToApproval(approvalId, body)`                  |
| `respondToApprovals`             | `POST`            | `/v1/approvals/decisions`                                                      | `RespondToApprovalsRequest` (bulk, low risk only to approve)              | `ApprovalBatchResult`                                                                               | `respondToApprovals(body)`                             |
| `reassignApproval`               | `POST`            | `/v1/approvals/:approvalId/assignee`                                           | `ReassignApprovalRequest`                                                 | `ApprovalRequest`                                                                                   | `reassignApproval(approvalId, body)`                   |
| `cancelApproval`                 | `POST`            | `/v1/approvals/:approvalId/cancel`                                             | —                                                                         | `ApprovalRequest`                                                                                   | `cancelApproval(approvalId)`                           |
| `claimApprovalExecution`         | `POST`            | `/v1/approvals/:approvalId/execution`                                          | `ClaimApprovalExecutionRequest`                                           | `ApprovalExecutionClaim`                                                                            | `claimApprovalExecution(approvalId, body)`             |
| `completeApprovalExecution`      | `POST`            | `/v1/approvals/:approvalId/result`                                             | `CompleteApprovalExecutionRequest`                                        | `ApprovalRequest`                                                                                   | `completeApprovalExecution(approvalId, body)`          |
| `listTrustPolicies`              | `GET`             | `/v1/approval-policies`                                                        | —                                                                         | `TrustPolicyList`                                                                                   | `listTrustPolicies()`                                  |
| `createTrustPolicy`              | `POST`            | `/v1/approval-policies`                                                        | `CreateTrustPolicyRequest`                                                | `TrustPolicy`                                                                                       | `createTrustPolicy(body)`                              |
| `updateTrustPolicy`              | `PATCH`           | `/v1/approval-policies/:policyId`                                              | `UpdateTrustPolicyRequest`                                                | `TrustPolicy`                                                                                       | `updateTrustPolicy(policyId, body)`                    |
| `deleteTrustPolicy`              | `DELETE`          | `/v1/approval-policies/:policyId`                                              | —                                                                         | `null`                                                                                              | `deleteTrustPolicy(policyId)`                          |
| `evaluateTrustPolicy`            | `POST`            | `/v1/approval-policies/evaluate`                                               | `EvaluateTrustPolicyRequest`                                              | `TrustEvaluation`                                                                                   | `evaluateTrustPolicy(body)`                            |
| `getApprovalRouting`             | `GET`             | `/v1/approval-routing`                                                         | —                                                                         | `ApprovalRouting`                                                                                   | `getApprovalRouting()`                                 |
| `updateApprovalRouting`          | `PATCH`           | `/v1/approval-routing`                                                         | `UpdateApprovalRoutingRequest`                                            | `ApprovalRouting`                                                                                   | `updateApprovalRouting(body)`                          |
| `getHandBack`                    | `GET`             | `/v1/hand-backs/:handBackId`                                                   | —                                                                         | `HandBackPart`                                                                                      | `getHandBack(handBackId)`                              |
| `runHandBack`                    | `POST`            | `/v1/hand-backs/:handBackId/run`                                               | `RunHandBackRequest` (the exact command and its `argsHash`)               | `HandBackPart` (ran once: its result)                                                               | `runHandBack(handBackId, body)`                        |
| `listSharedMemories`             | `GET`             | `/v1/memory/items`                                                             | query `ListSharedMemoriesQuery` (scope, anchor, kind, status, q)          | `SharedMemoryPage` (notes + counts by status)                                                       | `listSharedMemories(query)`                            |
| `getSharedMemory`                | `GET`             | `/v1/memory/items/:memoryId`                                                   | —                                                                         | `SharedMemoryDetail` (note + history)                                                               | `getSharedMemory(memoryId)`                            |
| `createSharedMemory`             | `POST`            | `/v1/memory/items`                                                             | `CreateSharedMemoryRequest`                                               | `SharedMemory`                                                                                      | `createSharedMemory(body)`                             |
| `updateSharedMemory`             | `PATCH`           | `/v1/memory/items/:memoryId`                                                   | `EditSharedMemoryRequest` (text, kind)                                    | `SharedMemory` (a published note is superseded)                                                     | `updateSharedMemory(memoryId, body)`                   |
| `forgetSharedMemory`             | `DELETE`          | `/v1/memory/items/:memoryId`                                                   | —                                                                         | `SharedMemory`                                                                                      | `forgetSharedMemory(memoryId)`                         |
| `decideSharedMemory`             | `POST`            | `/v1/memory/items/:memoryId/decision`                                          | `DecideSharedMemoryRequest` (publish or reject)                           | `SharedMemory`                                                                                      | `decideSharedMemory(memoryId, body)`                   |
| `getCapabilityGaps`              | `GET`             | `/v1/capability-gaps`                                                          | —                                                                         | `CapabilityGapsReport` (gaps, people, latest weekly summary)                                        | `getCapabilityGaps()`                                  |
| `listCodeIncidents`              | `GET`             | `/v1/code/incidents`                                                           | query `CodeIncidentQuery` (projectId, open)                               | `CodeIncidentList` (incidents with trails, runnerConfigured)                                        | `listCodeIncidents(query)`                             |
| `rollbackCodeIncident`           | `POST`            | `/v1/code/incidents/:incidentId/rollback`                                      | —                                                                         | `CodeIncident` (409 `conflict` when `rollbackBlocked`)                                              | `rollbackCodeIncident(incidentId)`                     |
| `resolveCodeIncident`            | `POST`            | `/v1/code/incidents/:incidentId/resolve`                                       | `ResolveCodeIncidentRequest` (note)                                       | `CodeIncident`                                                                                      | `resolveCodeIncident(incidentId, body)`                |
| `listModelEvaluations`           | `GET`             | `/v1/models/evaluations`                                                       | —                                                                         | `ModelEvaluations` (models trusted or held, runs)                                                   | `listModelEvaluations()`                               |
| `runModelEvaluations`            | `POST`            | `/v1/models/evaluations/run`                                                   | `RunModelEvaluationsRequest` (modelId?)                                   | `ModelEvaluations` (queued; `org.manage`)                                                           | `runModelEvaluations(body)`                            |
| `acceptEvaluatedModel`           | `POST`            | `/v1/models/evaluations/accept`                                                | `AcceptEvaluatedModelRequest` (modelId)                                   | `ModelEvaluations` (trusted again; `org.manage`)                                                    | `acceptEvaluatedModel(body)`                           |
| `getRoutingStats`                | `GET`             | `/v1/models/routing-stats`                                                     | query `RoutingStatsQuery` (taskKind)                                      | `RoutingStats` (rates per entry and kind, starts)                                                   | `getRoutingStats(query)`                               |
| `getComputeQuotas`               | `GET`             | `/v1/governance/compute`                                                       | —                                                                         | `ComputeQuotasReport` (usage, quotas, waiting starts)                                               | `getComputeQuotas()`                                   |
| `updateComputeQuota`             | `PUT`             | `/v1/governance/compute/quota`                                                 | `UpdateComputeQuotaRequest`                                               | `ComputeQuotasReport`                                                                               | `updateComputeQuota(body)`                             |
| `getSafetyScans`                 | `GET`             | `/v1/governance/safety`                                                        | —                                                                         | `SafetyScansPage` (policy, scans, advisory db time)                                                 | `getSafetyScans()`                                     |
| `updateSafetyPolicy`             | `PUT`             | `/v1/governance/safety/policy`                                                 | `SafetyPolicy`                                                            | `SafetyScansPage`                                                                                   | `updateSafetyPolicy(body)`                             |
| `scanCodeProjectSafety`          | `POST`            | `/v1/governance/safety/projects/:projectId/scan`                               | —                                                                         | `SafetyScan`                                                                                        | `scanCodeProjectSafety(projectId)`                     |
| `getCostReport`                  | `GET`             | `/v1/governance/costs`                                                         | query `CostReportQuery` (period, projectId)                               | `CostReport` (features, sessions, machine time)                                                     | `getCostReport(query)`                                 |
| `getTierReport`                  | `GET`             | `/v1/governance/tiers`                                                         | query `PeriodQuery` (period)                                              | `TierReport` (per tier and role; untiered named)                                                    | `getTierReport(query)`                                 |
| `getAiPolicy`                    | `GET`             | `/v1/governance/ai-policy`                                                     | —                                                                         | `AiPolicyView` (vendors, models, max tier, monthly ceiling; this month's spend)                     | `getAiPolicy()`                                        |
| `updateAiPolicy`                 | `PUT`             | `/v1/governance/ai-policy`                                                     | `AiPolicy`                                                                | `AiPolicyView`                                                                                      | `updateAiPolicy(body)`                                 |
| `getOrgBlocks`                   | `GET`             | `/v1/governance/blocks`                                                        | —                                                                         | `GovernanceBlockList`                                                                               | `getOrgBlocks()`                                       |
| `updateOrgBlocks`                | `PUT`             | `/v1/governance/blocks`                                                        | `UpdateGovernanceBlocksRequest` (the whole list)                          | `GovernanceBlockList`                                                                               | `updateOrgBlocks(body)`                                |
| `getWebSearchSetting`            | `GET`             | `/v1/governance/web-search`                                                    | —                                                                         | `WebSearchSettingView` (provider in force, its source, SearXNG address, Brave key hint, hub linked) | `getWebSearchSetting()`                                |
| `updateWebSearchSetting`         | `PUT`             | `/v1/governance/web-search`                                                    | `UpdateWebSearchSettingRequest`                                           | `WebSearchSettingView`                                                                              | `updateWebSearchSetting(body)`                         |
| `testWebSearchSetting`           | `POST`            | `/v1/governance/web-search/test`                                               | —                                                                         | `WebSearchTestResult` (one real search: ok or why not)                                              | `testWebSearchSetting()`                               |
| `getAttention`                   | `GET`             | `/v1/attention`                                                                | — (query: `state`, `kind`)                                                | `AttentionInbox` (items, badge); files what is new first                                            | `getAttention(query)`                                  |
| `getAttentionBadge`              | `GET`             | `/v1/attention/badge`                                                          | —                                                                         | `AttentionBadge` (unread, open)                                                                     | `getAttentionBadge()`                                  |
| `markAttentionRead`              | `POST`            | `/v1/attention/read`                                                           | `MarkAttentionReadRequest` (ids or all)                                   | `AttentionBadge`                                                                                    | `markAttentionRead(body)`                              |
| `dismissAttention`               | `POST`            | `/v1/attention/:itemId/dismiss`                                                | —                                                                         | `AttentionBadge`                                                                                    | `dismissAttention(itemId)`                             |
| `getAttentionBatch`              | `GET`             | `/v1/attention/batches/:batchId`                                               | —                                                                         | `QuestionBatchPart`                                                                                 | `getAttentionBatch(batchId)`                           |
| `answerAttentionQuestion`        | `POST`            | `/v1/attention/batches/:batchId/questions/:questionId/answer`                  | `AnswerAttentionQuestionRequest`                                          | `QuestionBatchPart` (an overturning answer links its one follow-up task)                            | `answerAttentionQuestion(batchId, questionId, body)`   |
| `getMorningBrief`                | `GET`             | `/v1/brief`                                                                    | —                                                                         | `BriefView` (latest brief or null, settings)                                                        | `getMorningBrief()`                                    |
| `updateBriefPreferences`         | `PUT`             | `/v1/brief/preferences`                                                        | `BriefPreferences`                                                        | `BriefPreferences`                                                                                  | `updateBriefPreferences(body)`                         |
| `getCodeSupervisor`              | `GET`             | `/v1/code/projects/:projectId/supervisor`                                      | —                                                                         | `CodeSupervisorStatus` (light, targets, steps, thresholds)                                          | `getCodeSupervisor(projectId)`                         |
| `updateCodeSupervisorThresholds` | `PUT`             | `/v1/code/projects/:projectId/supervisor/thresholds`                           | `UpdateSupervisorThresholdsRequest`                                       | `CodeSupervisorStatus`                                                                              | `updateCodeSupervisorThresholds(projectId, body)`      |
| `getSpendTripwire`               | `GET`             | `/v1/spend-tripwire`                                                           | —                                                                         | `SpendTripwireStatus` (armed, tripped or off; rates)                                                | `getSpendTripwire()`                                   |
| `updateSpendTripwire`            | `PUT`             | `/v1/spend-tripwire`                                                           | `Partial<SpendTripwireSettings>`                                          | `SpendTripwireStatus`                                                                               | `updateSpendTripwire(body)`                            |
| `resumeSpendTripwire`            | `POST`            | `/v1/spend-tripwire/resume`                                                    | —                                                                         | `SpendTripwireStatus` (the trip closed, its runs resumed)                                           | `resumeSpendTripwire()`                                |
| `getFleet`                       | `GET`             | `/v1/fleet`                                                                    | —                                                                         | `FleetData`                                                                                         | `getFleet()`                                           |
| `setFleetReservation`            | `PUT`             | `/v1/fleet/machines/:machineId/reservation`                                    | `SetFleetReservationRequest`                                              | `FleetMachine`                                                                                      | `setFleetReservation(machineId, body)`                 |
| `listMachines`                   | `GET`             | `/v1/machines`                                                                 | —                                                                         | `MachinesData`                                                                                      | `listMachines()`                                       |
| `createMachinePairingCode`       | `POST`            | `/v1/machines/pairing-codes`                                                   | —                                                                         | `MachinePairingCode`                                                                                | `createMachinePairingCode()`                           |
| `updateMachine`                  | `PATCH`           | `/v1/machines/:machineId`                                                      | `UpdateMachineRequest`                                                    | `MachineEntry`                                                                                      | `updateMachine(machineId, body)`                       |
| `endMachineLease`                | `DELETE`          | `/v1/machines/:machineId/leases/:leaseId`                                      | —                                                                         | `MachineEntry`                                                                                      | `endMachineLease(machineId, leaseId)`                  |
| `killMachineLeases`              | `POST`            | `/v1/machines/:machineId/kill`                                                 | —                                                                         | `MachineKillResult`                                                                                 | `killMachineLeases(machineId)`                         |
| `revokeMachine`                  | `DELETE`          | `/v1/machines/:machineId`                                                      | —                                                                         | `MachineEntry`                                                                                      | `revokeMachine(machineId)`                             |
| `listMcpConnections`             | `GET`             | `/v1/mcp/connections`                                                          | —                                                                         | `McpConnectionList` (connections, endpoint URL, writes forbidden)                                   | `listMcpConnections()`                                 |
| `createMcpConnection`            | `POST`            | `/v1/mcp/connections`                                                          | `CreateMcpConnectionRequest` (label, client, orgs, projects)              | `McpConnectionCreated` (the token, once)                                                            | `createMcpConnection(body)`                            |
| `updateMcpConnection`            | `PATCH`           | `/v1/mcp/connections/:connectionId`                                            | `McpConnectionPatch` (widening write scopes needs a step-up)              | `McpConnection`                                                                                     | `updateMcpConnection(connectionId, body)`              |
| `revokeMcpConnection`            | `DELETE`          | `/v1/mcp/connections/:connectionId`                                            | —                                                                         | `McpConnectionGone`                                                                                 | `revokeMcpConnection(connectionId)`                    |
| `getMcpPolicy`                   | `GET`             | `/v1/mcp/policy`                                                               | —                                                                         | `McpPolicy`                                                                                         | `getMcpPolicy()`                                       |
| `setMcpPolicy`                   | `PUT`             | `/v1/mcp/policy`                                                               | `SetMcpPolicyRequest` (`org.manage`)                                      | `McpPolicy`                                                                                         | `setMcpPolicy(body)`                                   |
| `getWorkerGateway`               | `GET`             | `/v1/worker-gateway`                                                           | —                                                                         | `WorkerGateway`                                                                                     | `getWorkerGateway()`                                   |
| `updateWorkerGateway`            | `PATCH`           | `/v1/worker-gateway`                                                           | `UpdateWorkerGatewayRequest`                                              | `WorkerGateway`                                                                                     | `updateWorkerGateway(body)`                            |
| `runMachineCommand`              | `POST`            | `/v1/machines/:machineId/commands`                                             | `RunMachineCommandRequest`                                                | `RunMachineCommandResult`                                                                           | `runMachineCommand(machineId, body)`                   |
| `openMachineTerminal`            | `POST`            | `/v1/machines/:machineId/terminals`                                            | `OpenMachineTerminalRequest`                                              | `CodeTerminal`                                                                                      | `openMachineTerminal(machineId, body)`                 |
| `closeMachineTerminal`           | `DELETE`          | `/v1/machines/:machineId/terminals/:terminalId`                                | —                                                                         | `CodeTerminal`                                                                                      | `closeMachineTerminal(machineId, terminalId)`          |
| `createSshMachineKey`            | `POST`            | `/v1/machines/ssh/keys`                                                        | —                                                                         | `SshMachineKey`                                                                                     | `createSshMachineKey()`                                |
| `scanSshMachineKeys`             | `POST`            | `/v1/machines/ssh/host-keys`                                                   | `ScanSshMachineKeysRequest`                                               | `ScanSshMachineKeysResult`                                                                          | `scanSshMachineKeys(body)`                             |
| `testSshMachineDraft`            | `POST`            | `/v1/machines/ssh/test`                                                        | `SshMachineDraft`                                                         | `SshMachineTestResult`                                                                              | `testSshMachineDraft(body)`                            |
| `createSshMachine`               | `POST`            | `/v1/machines/ssh`                                                             | `CreateSshMachineRequest`                                                 | `MachineEntry`                                                                                      | `createSshMachine(body)`                               |
| `updateSshMachine`               | `PATCH`           | `/v1/machines/:machineId/ssh`                                                  | `UpdateSshMachineRequest`                                                 | `MachineEntry`                                                                                      | `updateSshMachine(machineId, body)`                    |
| `testSshMachine`                 | `POST`            | `/v1/machines/:machineId/ssh/test`                                             | —                                                                         | `MachineEntry`                                                                                      | `testSshMachine(machineId)`                            |
| `testSshMachineCredential`       | `POST`            | `/v1/machines/:machineId/ssh/credential-test`                                  | `SshMachineCredentialRequest`                                             | `SshMachineTestResult`                                                                              | `testSshMachineCredential(machineId, body)`            |
| `installSshMachineKey`           | `POST`            | `/v1/machines/:machineId/ssh/authorized-keys`                                  | `SshMachineCredentialRequest`                                             | `InstallSshMachineKeyResult`                                                                        | `installSshMachineKey(machineId, body)`                |
| `settleSshMachineReplacedKey`    | `POST`            | `/v1/machines/:machineId/ssh/replaced-key`                                     | `SettleSshMachineReplacedKeyRequest`                                      | `SettleSshMachineReplacedKeyResult`                                                                 | `settleSshMachineReplacedKey(machineId, body)`         |
| `getSwarm`                       | `GET`             | `/v1/swarm`                                                                    | —                                                                         | `SwarmStatus`                                                                                       | `getSwarm()`                                           |
| `createSwarmPairingCode`         | `POST`            | `/v1/swarm/pairing-codes`                                                      | —                                                                         | `SwarmPairingCode` (shown once)                                                                     | `createSwarmPairingCode()`                             |
| `joinSwarmInstance`              | `POST`            | `/v1/swarm/links`                                                              | `JoinSwarmInstanceRequest`                                                | `SwarmStatus`                                                                                       | `joinSwarmInstance(body)`                              |
| `removeSwarmLink`                | `DELETE`          | `/v1/swarm/links/:instanceId`                                                  | —                                                                         | `SwarmStatus`                                                                                       | `removeSwarmLink(instanceId)`                          |
| `updateSwarmPeer`                | `PATCH`           | `/v1/swarm/peers/:peerId`                                                      | `UpdateSwarmPeerRequest`                                                  | `SwarmStatus`                                                                                       | `updateSwarmPeer(peerId, body)`                        |
| `removeSwarmPeer`                | `DELETE`          | `/v1/swarm/peers/:peerId`                                                      | —                                                                         | `SwarmStatus`                                                                                       | `removeSwarmPeer(peerId)`                              |
| `getSwarmRemote`                 | `GET`             | `/v1/swarm/links/:instanceId/remote`                                           | —                                                                         | `SwarmRemoteStatus` (refused at ceiling none)                                                       | `getSwarmRemote(instanceId)`                           |
| `changeSwarmRemote`              | `POST`            | `/v1/swarm/links/:instanceId/remote/changes`                                   | `SwarmRemoteChangeRequest`                                                | `SwarmRemoteStatus` (409: the box does not allow it)                                                | `changeSwarmRemote(instanceId, body)`                  |
| `updateSwarmSettings`            | `PATCH`           | `/v1/swarm/settings`                                                           | `UpdateSwarmSettingsRequest`                                              | `SwarmStatus`                                                                                       | `updateSwarmSettings(body)`                            |
| `getSwarmRoom`                   | `GET`             | `/v1/swarm/room`                                                               | —                                                                         | `SwarmRoomView`                                                                                     | `getSwarmRoom()`                                       |
| `listSwarmWork`                  | `GET`             | `/v1/swarm/work`                                                               | —                                                                         | `SwarmWorkView`                                                                                     | `listSwarmWork()`                                      |
| `postSwarmWork`                  | `POST`            | `/v1/swarm/work`                                                               | `PostSwarmWorkRequest`                                                    | `SwarmWorkItem`                                                                                     | `postSwarmWork(body)`                                  |
| `claimSwarmWork`                 | `POST`            | `/v1/swarm/work/:itemId/claim`                                                 | `SwarmWorkActionRequest`                                                  | `SwarmWorkItem` (409: another holds it)                                                             | `claimSwarmWork(itemId, body)`                         |
| `completeSwarmWork`              | `POST`            | `/v1/swarm/work/:itemId/done`                                                  | `CompleteSwarmWorkRequest`                                                | `SwarmWorkItem`                                                                                     | `completeSwarmWork(itemId, body)`                      |
| `releaseSwarmWork`               | `POST`            | `/v1/swarm/work/:itemId/release`                                               | `SwarmWorkActionRequest`                                                  | `SwarmWorkItem`                                                                                     | `releaseSwarmWork(itemId, body)`                       |
| `getCodeSessionRunsOn`           | `GET`             | `/v1/code/sessions/:sessionId/runs-on`                                         | —                                                                         | `GetCodeSessionRunsOnResult`                                                                        | `getCodeSessionRunsOn(sessionId)`                      |
| `getCodeSessionPeerFolders`      | `GET`             | `/v1/code/sessions/:sessionId/runs-on/folders`                                 | `CodeSessionPeerFoldersQuery`                                             | `GetCodeSessionPeerFoldersResult`                                                                   | `getCodeSessionPeerFolders(sessionId, query)`          |
| `setCodeSessionRunsOn`           | `PATCH`           | `/v1/code/sessions/:sessionId/runs-on`                                         | `SetCodeSessionRunsOnRequest`                                             | `SetCodeSessionRunsOnResult`                                                                        | `setCodeSessionRunsOn(sessionId, body)`                |
| `getCodeSessionTerminal`         | `GET`             | `/v1/code/sessions/:sessionId/terminal`                                        | —                                                                         | `CodeSessionTerminal` (harness, available, the open terminal or null)                               | `getCodeSessionTerminal(sessionId)`                    |
| `openCodeSessionTerminal`        | `POST`            | `/v1/code/sessions/:sessionId/terminal`                                        | `OpenCodeSessionTerminalRequest` (cols, rows)                             | `CodeSessionTerminal` (409 while a reply runs)                                                      | `openCodeSessionTerminal(sessionId, body)`             |
| `closeCodeSessionTerminal`       | `DELETE`          | `/v1/code/sessions/:sessionId/terminal`                                        | —                                                                         | `CodeSessionTerminal` (after its turns are read in)                                                 | `closeCodeSessionTerminal(sessionId)`                  |
| `listChatHarnesses`              | `GET`             | `/v1/chat-harnesses`                                                           | —                                                                         | `ChatHarnessList` (each harness: sign-in, install, accounts, models, availability)                  | `listChatHarnesses()`                                  |
| `getChatHarnessSignIn`           | `GET`             | `/v1/chat-harnesses/:harnessId/sign-ins/:accountId`                            | —                                                                         | `ChatHarnessSignInState`                                                                            | `getChatHarnessSignIn(harnessId, accountId)`           |
| `openChatHarnessSignInTerminal`  | `POST`            | `/v1/chat-harnesses/:harnessId/sign-ins/:accountId/terminals`                  | `OpenChatHarnessSignInTerminalRequest` (action, cols, rows)               | `CodeTerminal` (the harness’s own sign-in, in the account’s folder)                                 | `openChatHarnessSignInTerminal(…)`                     |
| `getChatHarnessSignInProgress`   | `GET`             | `/v1/chat-harnesses/:harnessId/sign-ins/:accountId/terminals/:terminalId`      | —                                                                         | `ChatHarnessSignInProgress` (stage, link, last lines)                                               | `getChatHarnessSignInProgress(…)`                      |
| `sendChatHarnessSignInCode`      | `POST`            | `/v1/chat-harnesses/:harnessId/sign-ins/:accountId/terminals/:terminalId/code` | `SendChatHarnessSignInCodeRequest`                                        | `ChatHarnessSignInProgress`                                                                         | `sendChatHarnessSignInCode(…)`                         |
| `closeChatHarnessSignInTerminal` | `DELETE`          | `/v1/chat-harnesses/:harnessId/sign-ins/:accountId/terminals/:terminalId`      | —                                                                         | `CodeTerminal`                                                                                      | `closeChatHarnessSignInTerminal(…)`                    |
| `importHarnessChats`             | `POST`            | `/v1/code/harness-import-chats`                                                | `ImportHarnessChatsRequest`                                               | `ImportHarnessChatsResult` (a folderless project's chats, as projectless chats)                     | `importHarnessChats(…)`                                |
| `listHarnessImportSources`       | `GET`             | `/v1/code/harness-import-sources`                                              | —                                                                         | `HarnessImportSourceList` (each coding app and its projects on this machine)                        | `listHarnessImportSources()`                           |
| `getAppLink`                     | `GET`             | `/v1/app-link`                                                                 | —                                                                         | `AppLinkStatus`                                                                                     | `getAppLink()`                                         |
| `pairAppLink`                    | `POST`            | `/v1/app-link/pair`                                                            | `PairAppLinkRequest`                                                      | `AppLinkStatus`                                                                                     | `pairAppLink(body)`                                    |
| `unlinkApp`                      | `DELETE`          | `/v1/app-link`                                                                 | —                                                                         | `AppLinkStatus`                                                                                     | `unlinkApp()`                                          |
| `setAppLinkHostedUi`             | `PUT`             | `/v1/app-link/hosted-ui`                                                       | `SetAppLinkHostedUiRequest`                                               | `AppLinkStatus`                                                                                     | `setAppLinkHostedUi(body)`                             |
| `listAppLinkProjects`            | `GET`             | `/v1/app-link/projects`                                                        | —                                                                         | `AppLinkProjects`                                                                                   | `listAppLinkProjects()`                                |
| `setAppLinkProject`              | `PATCH`           | `/v1/app-link/projects/:projectId`                                             | `SetAppLinkProjectRequest`                                                | `AppLinkProjects`                                                                                   | `setAppLinkProject(id, body)`                          |
| `listAppLinkJobs`                | `GET`             | `/v1/app-link/jobs`                                                            | query `AppLinkJobsQuery`                                                  | `AppLinkJobs`                                                                                       | `listAppLinkJobs(query)`                               |
| `getAppLinkProjectJob`           | `GET`             | `/v1/app-link/projects/:projectId/job`                                         | —                                                                         | `AppLinkProjectJob`                                                                                 | `getAppLinkProjectJob(id)`                             |
| `linkAppLinkProjectJob`          | `PUT`             | `/v1/app-link/projects/:projectId/job`                                         | `LinkAppLinkProjectJobRequest`                                            | `AppLinkProjectJob`                                                                                 | `linkAppLinkProjectJob(id, body)`                      |
| `unlinkAppLinkProjectJob`        | `DELETE`          | `/v1/app-link/projects/:projectId/job`                                         | —                                                                         | `AppLinkProjectJob`                                                                                 | `unlinkAppLinkProjectJob(id)`                          |
| `publishAppLinkProject`          | `POST`            | `/v1/app-link/projects/:projectId/publish`                                     | `PublishAppLinkProjectRequest`                                            | `AppLinkPublished`                                                                                  | `publishAppLinkProject(id, body)`                      |
| `sendAppLinkProjectFile`         | `POST`            | `/v1/app-link/projects/:projectId/job/files`                                   | `SendAppLinkProjectFileRequest`                                           | `AppLinkJobFileSent`                                                                                | `sendAppLinkProjectFile(id, body)`                     |
| `getAppLinkPublish`              | `GET`             | `/v1/app-link/projects/:projectId/publish`                                     | —                                                                         | `AppLinkPublishState`                                                                               | `getAppLinkPublish(id)`                                |
| `listAppLinkPluginPackages`      | `GET`             | `/v1/app-link/projects/:projectId/plugin-packages`                             | —                                                                         | `AppLinkPluginPackages`                                                                             | `listAppLinkPluginPackages(id)`                        |
| `stageAppLinkPlugin`             | `POST`            | `/v1/app-link/projects/:projectId/plugin-stage`                                | `StageAppLinkPluginRequest`                                               | `AppLinkPluginStaged`                                                                               | `stageAppLinkPlugin(id, body)`                         |
| `listAppLinks`                   | `GET`             | `/v1/app-links`                                                                | —                                                                         | `AppLinks` (every link's `AppLinkStatus`, the primary first; accounts phase 4b)                     | `listAppLinks()`                                       |
| `unlinkAppLinkById`              | `DELETE`          | `/v1/app-links/:linkId`                                                        | —                                                                         | `AppLinkStatus`                                                                                     | `unlinkAppLinkById(linkId)`                            |
| `setAppLinkHostedUiById`         | `PUT`             | `/v1/app-links/:linkId/hosted-ui`                                              | `SetAppLinkHostedUiRequest`                                               | `AppLinkStatus`                                                                                     | `setAppLinkHostedUiById(linkId, body)`                 |
| `getCodeProjectDeletion`         | `GET`             | `/v1/code/projects/:projectId/deletion`                                        | —                                                                         | `GetCodeProjectDeletionResult`                                                                      | `getCodeProjectDeletion(projectId)`                    |
| `deleteCodeProject`              | `DELETE`          | `/v1/code/projects/:projectId`                                                 | —                                                                         | `DeleteCodeProjectResult`                                                                           | `deleteCodeProject(projectId)`                         |
| `getCodeSessionClaudeCode`       | `GET`             | `/v1/code/sessions/:sessionId/claude-code`                                     | —                                                                         | `GetCodeSessionClaudeCodeResult`                                                                    | `getCodeSessionClaudeCode(sessionId)`                  |
| `getClaudeCodeContext`           | `GET`             | `/v1/code/projects/:projectId/claude-context`                                  | —                                                                         | `GetClaudeCodeContextResult`                                                                        | `getClaudeCodeContext(projectId)`                      |
| `syncClaudeCodeSessions`         | `POST`            | `/v1/code/projects/:projectId/claude-code-sessions/sync`                       | `SyncClaudeCodeSessionsRequest`                                           | `SyncClaudeCodeSessionsResult`                                                                      | `syncClaudeCodeSessions(projectId, body)`              |
| `listCodeFolderLinks`            | `GET`             | `/v1/code/folder-links`                                                        | —                                                                         | `CodeFolderLinkList`                                                                                | `listCodeFolderLinks()`                                |
| `putCodeFolderLink`              | `PUT`             | `/v1/code/projects/:projectId/folder-links`                                    | `PutCodeFolderLinkRequest`                                                | `CodeFolderLink`                                                                                    | `putCodeFolderLink(projectId, body)`                   |
| `registerClaudeTranscript`       | `POST`            | `/v1/code/projects/:projectId/claude-transcripts`                              | `RegisterClaudeTranscriptRequest`                                         | `RegisterClaudeTranscriptResult`                                                                    | `registerClaudeTranscript(projectId, body)`            |
| `listProjectWorktrees`           | `GET`             | `/v1/code/projects/:projectId/worktrees`                                       | —                                                                         | `ProjectWorktrees`                                                                                  | `listProjectWorktrees(projectId)`                      |
| `getWorktree`                    | `GET`             | `/v1/code/projects/:projectId/worktrees/:treeId`                               | —                                                                         | `WorkingTree`                                                                                       | `getWorktree(projectId, treeId)`                       |
| `createWorktree`                 | `POST`            | `/v1/code/projects/:projectId/worktrees`                                       | `CreateWorkingTreeRequest`                                                | `WorkingTree`                                                                                       | `createWorktree(projectId, body)`                      |
| `syncWorktree`                   | `POST`            | `/v1/code/projects/:projectId/worktrees/:treeId/sync`                          | `SyncWorkingTreeRequest`                                                  | `SyncWorkingTreeResult`                                                                             | `syncWorktree(projectId, treeId, body)`                |
| `pushWorktree`                   | `POST`            | `/v1/code/projects/:projectId/worktrees/:treeId/push`                          | `PushWorkingTreeRequest`                                                  | `PushWorkingTreeResult`                                                                             | `pushWorktree(projectId, treeId, body)`                |
| `wipeWorktree`                   | `POST`            | `/v1/code/projects/:projectId/worktrees/:treeId/wipe`                          | `WipeWorkingTreesRequest`                                                 | `WipeWorkingTreesAnswer`                                                                            | `wipeWorktree(projectId, treeId, body)`                |
| `wipeProjectWorktrees`           | `POST`            | `/v1/code/projects/:projectId/worktrees/wipe`                                  | `WipeWorkingTreesRequest`                                                 | `WipeWorkingTreesAnswer`                                                                            | `wipeProjectWorktrees(projectId, body)`                |
| `listDeviceWorktrees`            | `GET`             | `/v1/machines/:machineId/worktrees`                                            | —                                                                         | `DeviceWorktrees`                                                                                   | `listDeviceWorktrees(machineId)`                       |
| `wipeDeviceWorktrees`            | `POST`            | `/v1/machines/:machineId/worktrees/wipe`                                       | `WipeWorkingTreesRequest`                                                 | `WipeWorkingTreesAnswer`                                                                            | `wipeDeviceWorktrees(machineId, body)`                 |
| `getWorktreeInputs`              | `GET`             | `/v1/code/projects/:projectId/worktree-inputs`                                 | —                                                                         | `WorktreeInputs`                                                                                    | `getWorktreeInputs(projectId)`                         |
| `updateWorktreeInputs`           | `PATCH`           | `/v1/code/projects/:projectId/worktree-inputs`                                 | `UpdateWorktreeInputsRequest`                                             | `WorktreeInputs`                                                                                    | `updateWorktreeInputs(projectId, body)`                |
| `getDeviceInputSources`          | `GET`             | `/v1/machines/:machineId/worktree-input-sources`                               | —                                                                         | `DeviceInputSources`                                                                                | `getDeviceInputSources(machineId)`                     |
| `setDeviceInputSource`           | `PUT`             | `/v1/machines/:machineId/worktree-input-sources/:projectId`                    | `SetDeviceInputSourceRequest`                                             | `DeviceInputSources`                                                                                | `setDeviceInputSource(machineId, projectId, body)`     |
| `getMcpServerCredentials`        | `GET`             | `/v1/mcp-servers/:serverId/credentials`                                        | —                                                                         | `McpServerCredentials`                                                                              | `getMcpServerCredentials(serverId)`                    |
| `updateMcpServerCredentials`     | `PATCH`           | `/v1/mcp-servers/:serverId/credentials`                                        | `UpdateMcpServerCredentialsRequest`                                       | `McpServerCredentials`                                                                              | `updateMcpServerCredentials(serverId, body)`           |
| `setMcpServerSecret`             | `POST`            | `/v1/mcp-servers/:serverId/secrets`                                            | `SetMcpServerSecretRequest`                                               | `McpServerCredentials`                                                                              | `setMcpServerSecret(serverId, body)`                   |
| `deleteMcpServerSecret`          | `DELETE`          | `/v1/mcp-servers/:serverId/secrets/:secretName`                                | —                                                                         | `McpServerCredentials`                                                                              | `deleteMcpServerSecret(serverId, secretName)`          |
| `startMcpOAuth`                  | `POST`            | `/v1/mcp-servers/:serverId/oauth/start`                                        | `StartMcpOAuthRequest`                                                    | `McpOAuthStart`                                                                                     | `startMcpOAuth(serverId, body)`                        |
| `getMcpConnection`               | `GET`             | `/v1/mcp-servers/:serverId/connection`                                         | —                                                                         | `McpOAuthConnection`                                                                                | `getMcpConnection(serverId)`                           |
| `disconnectMcpServer`            | `DELETE`          | `/v1/mcp-servers/:serverId/connection`                                         | —                                                                         | `McpOAuthConnection`                                                                                | `disconnectMcpServer(serverId)`                        |
| `listProjectlessChats`           | `GET`             | `/v1/code/chats`                                                               | —                                                                         | `ListProjectlessChatsResult`                                                                        | `listProjectlessChats()`                               |
| `startProjectlessChat`           | `POST`            | `/v1/code/chats`                                                               | `StartProjectlessChatRequest`                                             | `StartProjectlessChatResult`                                                                        | `startProjectlessChat(body)`                           |
| `moveProjectlessChat`            | `POST`            | `/v1/code/chats/:sessionId/move`                                               | `MoveProjectlessChatRequest`                                              | `MoveProjectlessChatResult`                                                                         | `moveProjectlessChat(sessionId, body)`                 |
| `listPinnedCodeSessions`         | `GET`             | `/v1/code/sessions/pinned`                                                     | —                                                                         | `ListPinnedCodeSessionsResult` (open pinned sessions across projects, newest pin first)             | `listPinnedCodeSessions()`                             |
| `listCodeProjectGroups`          | `GET`             | `/v1/code/project-groups`                                                      | —                                                                         | `CodeProjectGroupList` (the person's folders, by name)                                              | `listCodeProjectGroups()`                              |
| `createCodeProjectGroup`         | `POST`            | `/v1/code/project-groups`                                                      | `CreateCodeProjectGroupRequest`                                           | `CodeProjectGroup`                                                                                  | `createCodeProjectGroup(body)`                         |
| `updateCodeProjectGroup`         | `PATCH`           | `/v1/code/project-groups/:groupId`                                             | `UpdateCodeProjectGroupRequest`                                           | `CodeProjectGroup`                                                                                  | `updateCodeProjectGroup(groupId, body)`                |
| `deleteCodeProjectGroup`         | `DELETE`          | `/v1/code/project-groups/:groupId`                                             | —                                                                         | `CodeProjectGroupList` (its projects back at the top level)                                         | `deleteCodeProjectGroup(groupId)`                      |
| `placeCodeProject`               | `PUT`             | `/v1/code/project-placements/:projectId`                                       | `PlaceCodeProjectRequest`                                                 | `CodeProjectGroupList`                                                                              | `placeCodeProject(projectId, body)`                    |
| `listCodeProjectActivity`        | `GET`             | `/v1/code/project-activity`                                                    | —                                                                         | `CodeProjectActivityList` (from session rows only)                                                  | `listCodeProjectActivity()`                            |
| `listCodePins`                   | `GET`             | `/v1/code/pins`                                                                | —                                                                         | `CodePinList` (sessions, projects, folders; newest first)                                           | `listCodePins()`                                       |
| `setCodePin`                     | `PUT`             | `/v1/code/pins`                                                                | `SetCodePinRequest`                                                       | `CodePinState`                                                                                      | `setCodePin(body)`                                     |
| `getCodeMessageCalls`            | `GET`             | `/v1/code/sessions/:sessionId/messages/:messageId/calls`                       | —                                                                         | `MessageCalls` (exact by the reply's id; older rows by its time, marked approximate)                | `getCodeMessageCalls(sessionId, messageId)`            |
| `createMachineDevice`            | `POST`            | `/v1/machine-devices`                                                          | `CreateMachineDeviceRequest`                                              | `CreateMachineDeviceResult`                                                                         | `createMachineDevice(body)`                            |
| `updateMachineDevice`            | `PATCH`           | `/v1/machine-devices/:deviceId`                                                | `UpdateMachineDeviceRequest`                                              | `UpdateMachineDeviceResult`                                                                         | `updateMachineDevice(deviceId, body)`                  |
| `deleteMachineDevice`            | `DELETE`          | `/v1/machine-devices/:deviceId`                                                | —                                                                         | `DeleteMachineDeviceResult`                                                                         | `deleteMachineDevice(deviceId)`                        |
| `addMachineDeviceRoute`          | `POST`            | `/v1/machine-devices/:deviceId/routes`                                         | `AddMachineDeviceRouteRequest`                                            | `AddMachineDeviceRouteResult`                                                                       | `addMachineDeviceRoute(deviceId, body)`                |
| `removeMachineDeviceRoute`       | `DELETE`          | `/v1/machine-devices/:deviceId/routes/:machineId`                              | —                                                                         | `RemoveMachineDeviceRouteResult`                                                                    | `removeMachineDeviceRoute(deviceId, machineId)`        |
| `measureMachineDevice`           | `POST`            | `/v1/machine-devices/:deviceId/measure`                                        | `MeasureMachineDeviceRequest`                                             | `MeasureMachineDeviceResult`                                                                        | `measureMachineDevice(deviceId, body)`                 |
| `startCodeUltrareview`           | `POST`            | `/v1/code/sessions/:sessionId/ultrareview`                                     | `StartCodeUltrareviewRequest`                                             | `StartCodeUltrareviewResult`                                                                        | `startCodeUltrareview(sessionId, body)`                |
| `getCodeUltrareview`             | `GET`             | `/v1/code/sessions/:sessionId/ultrareview`                                     | —                                                                         | `GetCodeUltrareviewResult`                                                                          | `getCodeUltrareview(sessionId)`                        |
| `getCodeSessionMessage`          | `GET`             | `/v1/code/sessions/:sessionId/messages/:messageId`                             | —                                                                         | `Message`                                                                                           | `getCodeSessionMessage(sessionId, messageId)`          |
| `listCodeChatStrip`              | `GET`             | `/v1/code/chat-strip`                                                          | query `limit?`, `before?`                                                 | `ListCodeChatStripResult`                                                                           | `listCodeChatStrip(query)`                             |
| `markCodeSessionSeen`            | `POST`            | `/v1/code/sessions/:sessionId/seen`                                            | —                                                                         | `MarkCodeSessionSeenResult`                                                                         | `markCodeSessionSeen(sessionId)`                       |
| `getCodeSessionClaudeAccounts`   | `GET`             | `/v1/code/sessions/:sessionId/claude-accounts`                                 | —                                                                         | `GetCodeSessionClaudeAccountsResult`                                                                | `getCodeSessionClaudeAccounts(sessionId)`              |
| `getOnboarding`                  | `GET`             | `/v1/auth/onboarding`                                                          | —                                                                         | `GetOnboardingResult`                                                                               | `getOnboarding()`                                      |
| `completeOnboarding`             | `POST`            | `/v1/auth/onboarding`                                                          | `CompleteOnboardingRequest`                                               | `CompleteOnboardingResult`                                                                          | `completeOnboarding(body)`                             |
| `getHubWelcome`                  | `GET`             | `/v1/auth/hub-welcome`                                                         | —                                                                         | `GetHubWelcomeResult` (anonymous in the contract; the engine checks the token)                      | `getHubWelcome()`                                      |
| `completeHubWelcome`             | `POST`            | `/v1/auth/hub-welcome`                                                         | `CompleteHubWelcomeRequest`                                               | `CompleteHubWelcomeResult` (409 taken or no email; 403 wrong password)                              | `completeHubWelcome(body)`                             |
| `stopMessage`                    | `POST`            | `/v1/conversations/:conversationId/messages/:messageId/stop`                   | —                                                                         | `StopMessageResult` (`stopped` false: it had already ended)                                         | `stopMessage(conversationId, messageId)`               |
| `listPeople`                     | `GET`             | `/v1/directory/people`                                                         | —                                                                         | `DirectoryPersonList` (admins, and owners or admins of a shared organisation; `hubs`: admins only)  | `listPeople()`                                         |
| `createPerson`                   | `POST`            | `/v1/directory/people`                                                         | `CreatePersonRequest`                                                     | `DirectoryPerson` (admins only; 409: email taken)                                                   | `createPerson(body)`                                   |
| `updatePerson`                   | `PATCH`           | `/v1/directory/people/:userId`                                                 | `UpdatePersonRequest`                                                     | `DirectoryPerson` (admins only; never the owner disabled or demoted)                                | `updatePerson(userId, body)`                           |
| `resetPersonPassword`            | `POST`            | `/v1/directory/people/:userId/password`                                        | `ResetPersonPasswordRequest`                                              | `PasswordChangeResult` (admins only; the owner's by the owner)                                      | `resetPersonPassword(userId, body)`                    |
| `changeOwnPassword`              | `POST`            | `/v1/directory/me/password`                                                    | `ChangeOwnPasswordRequest`                                                | `PasswordChangeResult` (403: the current one wrong or missing; none yet: no `current`)              | `changeOwnPassword(body)`                              |
| `getMySignInMethods`             | `GET`             | `/v1/directory/me/sign-in-methods`                                             | —                                                                         | `SignInMethods` (the person asking: a password or not, their AutoHUB links)                         | `getMySignInMethods()`                                 |
| `unlinkMyAutohub`                | `DELETE`          | `/v1/directory/me/autohub-links/:linkId`                                       | —                                                                         | `SignInMethods` (409: their last way in; 404: not linked there)                                     | `unlinkMyAutohub(linkId)`                              |
| `listMyOrganizations`            | `GET`             | `/v1/organizations/mine`                                                       | —                                                                         | `MyOrganizationList` (`currentId`: the organisation this request acts in; `hub`: its AutoHUB)       | `listMyOrganizations()`                                |
| `createOrganization`             | `POST`            | `/v1/organizations`                                                            | `CreateOrganizationRequest`                                               | `MyOrganization` (admins only; the maker owns it)                                                   | `createOrganization(body)`                             |
| `listOrganizationMembers`        | `GET`             | `/v1/organizations/:accountId/members`                                         | —                                                                         | `OrganizationMemberList` (its members and admins; `fromHub`: its hub gave it)                       | `listOrganizationMembers(accountId)`                   |
| `addOrganizationMember`          | `POST`            | `/v1/organizations/:accountId/members`                                         | `AddOrganizationMemberRequest`                                            | `OrganizationMemberList` (owners and admins; never a personal one)                                  | `addOrganizationMember(accountId, body)`               |
| `updateOrganizationMember`       | `PATCH`           | `/v1/organizations/:accountId/members/:userId`                                 | `UpdateOrganizationMemberRequest`                                         | `OrganizationMemberList` (the last owner stays)                                                     | `updateOrganizationMember(accountId, userId, body)`    |
| `removeOrganizationMember`       | `DELETE`          | `/v1/organizations/:accountId/members/:userId`                                 | —                                                                         | `OrganizationMemberList` (the last owner stays)                                                     | `removeOrganizationMember(accountId, userId)`          |
| `listLinkedDatabases`            | `GET`             | `/v1/databases`                                                                | —                                                                         | `LinkedDatabaseList` (the organisation the request acts in)                                         | `listLinkedDatabases()`                                |
| `createLinkedDatabase`           | `POST`            | `/v1/databases`                                                                | `CreateLinkedDatabaseRequest`                                             | `LinkedDatabase` (managers; a SQLite file: app admins only)                                         | `createLinkedDatabase(body)`                           |
| `updateLinkedDatabase`           | `PATCH`           | `/v1/databases/:databaseId`                                                    | `UpdateLinkedDatabaseRequest`                                             | `LinkedDatabase` (managers; notes, name, connection)                                                | `updateLinkedDatabase(databaseId, body)`               |
| `deleteLinkedDatabase`           | `DELETE`          | `/v1/databases/:databaseId`                                                    | —                                                                         | `null` (managers; its links go with it)                                                             | `deleteLinkedDatabase(databaseId)`                     |
| `linkDatabaseToProject`          | `PUT`             | `/v1/databases/:databaseId/projects/:projectId`                                | —                                                                         | `LinkedDatabase` (a project of the same organisation)                                               | `linkDatabaseToProject(databaseId, projectId)`         |
| `unlinkDatabaseFromProject`      | `DELETE`          | `/v1/databases/:databaseId/projects/:projectId`                                | —                                                                         | `LinkedDatabase`                                                                                    | `unlinkDatabaseFromProject(databaseId, projectId)`     |
| `listDatabaseTables`             | `GET`             | `/v1/databases/:databaseId/tables`                                             | —                                                                         | `DatabaseTableList` (managers; read-only)                                                           | `listDatabaseTables(databaseId)`                       |
| `listDatabaseRows`               | `GET`             | `/v1/databases/:databaseId/rows`                                               | `DatabaseRowsQuery`                                                       | `DatabaseRows` (managers; a page, read-only)                                                        | `listDatabaseRows(databaseId, query)`                  |
| `runDatabaseQuery`               | `POST`            | `/v1/databases/:databaseId/query`                                              | `RunDatabaseQueryRequest`                                                 | `DatabaseRows` (one read statement, else `validation`)                                              | `runDatabaseQuery(databaseId, body)`                   |
| `proposeDatabaseChange`          | `POST`            | `/v1/databases/:databaseId/changes`                                            | `ProposeDatabaseChangeRequest`                                            | `DatabaseChangeProposal` (a person-only approval card; runs on Apply)                               | `proposeDatabaseChange(databaseId, body)`              |
| `listLinkedDeployments`          | `GET`             | `/v1/deployments`                                                              | —                                                                         | `LinkedDeploymentList` (with the deploy desk's targets)                                             | `listLinkedDeployments()`                              |
| `createLinkedDeployment`         | `POST`            | `/v1/deployments`                                                              | `CreateLinkedDeploymentRequest`                                           | `LinkedDeployment` (managers; a desk target id)                                                     | `createLinkedDeployment(body)`                         |
| `updateLinkedDeployment`         | `PATCH`           | `/v1/deployments/:deploymentId`                                                | `UpdateLinkedDeploymentRequest`                                           | `LinkedDeployment` (managers; notes, address)                                                       | `updateLinkedDeployment(deploymentId, body)`           |
| `deleteLinkedDeployment`         | `DELETE`          | `/v1/deployments/:deploymentId`                                                | —                                                                         | `null` (managers)                                                                                   | `deleteLinkedDeployment(deploymentId)`                 |
| `linkDeploymentToProject`        | `PUT`             | `/v1/deployments/:deploymentId/projects/:projectId`                            | —                                                                         | `LinkedDeployment` (a project of the same organisation)                                             | `linkDeploymentToProject(deploymentId, projectId)`     |
| `unlinkDeploymentFromProject`    | `DELETE`          | `/v1/deployments/:deploymentId/projects/:projectId`                            | —                                                                         | `LinkedDeployment`                                                                                  | `unlinkDeploymentFromProject(deploymentId, projectId)` |
| `controlDeployment`              | `POST`            | `/v1/deployments/:deploymentId/control`                                        | `ControlDeploymentRequest`                                                | `DeploymentControlProposal` (a person-only approval card; runs on its button)                       | `controlDeployment(deploymentId, body)`                |
| `listProjectResources`           | `GET`             | `/v1/code/projects/:projectId/resources`                                       | —                                                                         | `ProjectResources` (anyone who may open the project)                                                | `listProjectResources(projectId)`                      |
| `listMachineHolders`             | `GET`             | `/v1/machines/:machineId/holders`                                              | —                                                                         | `MachineHolders`                                                                                    | `listMachineHolders(machineId)`                        |
| `assignMachine`                  | `POST`            | `/v1/machines/:machineId/holders`                                              | `AssignMachineRequest`                                                    | `MachineHolders`                                                                                    | `assignMachine(machineId, body)`                       |
| `unassignMachine`                | `DELETE`          | `/v1/machines/:machineId/holders/:userId`                                      | —                                                                         | `MachineHolders`                                                                                    | `unassignMachine(machineId, userId)`                   |
| `listPersonMachines`             | `GET`             | `/v1/machines/people/:userId`                                                  | —                                                                         | `PersonMachines`                                                                                    | `listPersonMachines(userId)`                           |
| `listCodeSessionTimers`          | `GET`             | `/v1/code/sessions/:sessionId/timers`                                          | —                                                                         | `ListCodeSessionTimersResult`                                                                       | `listCodeSessionTimers(sessionId)`                     |
| `cancelCodeSessionTimer`         | `DELETE`          | `/v1/code/sessions/:sessionId/timers/:timerId`                                 | —                                                                         | `CancelCodeSessionTimerResult`                                                                      | `cancelCodeSessionTimer(sessionId, timerId)`           |

Kinds (`EndpointKind`): every row above is a `request` endpoint (one RPC method and one client method of the
same name, or the method named in the last column) except `sendMessage` / `regenerateMessage` / `editMessage` (`stream`) and
`cancelMessage`, the four upload steps and `realtime` (`internal`: api.worker calls them
itself). Request parameters always travel as `{ path?, query?, body? }`: `path` fills the `:name` segments,
`query` becomes the search string, `body` is the JSON body. Requests to the engine carry
`Authorization: Bearer <LOCAL_TOKEN>`, the launch token (§ The session).

The endpoint ids are also the keys of the [`?mock=` grammar](#mock-variants-and-the-mock-grammar). Workspace is a
generic placeholder resource for its route: rename it together with the route. Files and the people directory
(the People tab) are described under [Files](#files) and [People](#people).

### Types

```ts
type ConversationKind = 'assistant' | 'direct' | 'group' | 'channel';
interface ConversationSummary {
  id: Id;
  kind: ConversationKind; // messenger mode (capabilities › messaging) shows direct, group and channel ones too
  title: string;
  preview: string; // plain-text excerpt of the latest message, server-truncated
  updatedAt: IsoTimestamp;
  messageCount: number; // total messages; drives aria-setsize in the timeline
  participants: Participant[]; // everyone (the signed-in user included); a channel may send a subset
  unreadCount: number; // messages after lastReadMessageId not written by the user
  pinned: boolean;
  lastReadMessageId: Id | null;
}
interface Conversation extends ConversationSummary {
  createdAt: IsoTimestamp;
}
interface CreateConversationRequest {
  title?: string; // optional; the server may derive one from the first message
  kind?: ConversationKind; // default `assistant`
  participantIds?: Id[]; // people besides the user (`direct`: exactly one)
}
type Presence = 'online' | 'away' | 'busy' | 'offline';
interface Person {
  id: Id;
  kind: 'user' | 'assistant'; // human, or an AI participant (bots included)
  displayName: string;
  avatarUrl: string | null; // loaded through fetchImage
  presence: Presence;
}
interface Participant extends Person {
  role: 'owner' | 'admin' | 'member';
}

type MessageRole = 'user' | 'assistant'; // what the current chat UI renders by; 'user' = any human or system notice
type MessageStatus = 'complete' | 'streaming' | 'stopped' | 'error';
interface Message {
  id: Id;
  clientMessageId?: string; // client-generated UUIDv7, echoed by the server: the client's stable row key
  conversationId: Id;
  role: MessageRole;
  content: string; // markdown source
  status: MessageStatus;
  position: number; // 1-based, immutable; a regenerated reply keeps the position of the one it replaces
  createdAt: IsoTimestamp;
  replacesMessageId?: Id; // set on an assistant message that replaced an earlier one (regenerate)
  error?: ApiErrorBody; // present when status === 'error'
  // Groundwork for messenger mode and LLM power features. The current chat UI reads none of these.
  author?: { kind: 'user' | 'assistant' | 'system'; id: Id }; // always sent by a server; who wrote it
  parts?: MessagePart[]; // absent = [{ type: 'text', text: content }]
  editedAt?: IsoTimestamp;
  parentId?: Id; // the message this one follows (branches); siblings share it
  versions?: { ids: Id[]; index: number }; // sibling versions (edit, regenerate), oldest first: "‹ 2/3 ›"
  reactions?: ReactionSummary[]; // { emoji, count, reactedByMe }, most used first
  replyToId?: Id; // the message this one quotes
  threadId?: Id; // the thread root this reply belongs to
  thread?: { replyCount: number; lastReplyAt: IsoTimestamp }; // on a thread's root
}
type MessagePart =
  | { type: 'text'; text: string } // markdown; `content` is the text parts joined with blank lines
  | { type: 'thinking'; text: string; durationMs?: number }
  | { type: 'tool_call'; id: Id; name: string; input: string } // input: JSON text
  | { type: 'tool_result'; toolCallId: Id; output: string; isError: boolean }
  | { type: 'citation'; id: Id; title: string; url: string; snippet?: string }
  | { type: 'attachment'; attachment: Attachment }
  | { type: 'document'; documentId: Id; action: 'created' | 'edited'; title: string; version: number; summary: string }
  | { type: 'image_generation'; generationId: Id; prompt: string } // see Image generation
  | { type: 'call'; callId: Id; media: CallMedia; outcome: CallLogOutcome; callerId: Id; durationMs?: number } // see Calls
  | { type: 'approval_request'; approval: ApprovalRequest } // see Approvals (the record as it was written)
  | { type: 'research_progress'; id: Id; runId: Id; title: string; step: string; status; sources; sourcesPlanned };
interface SendMessageRequest {
  clientMessageId: string; // the user message's client id (its row key before and after the echo)
  assistantClientMessageId: string; // the reply placeholder's client id (its row key while streaming and after)
  content: string;
  attachmentIds?: Id[]; // uploaded first (ApiClient.upload); they become `attachment` parts
  replyToId?: Id;
  modelId?: Id; // the model to answer with (ModelInfo.id); the server's default when absent
  documentId?: Id; // the document in context (the chat canvas): the reply may edit it
}
interface RegenerateMessageRequest {
  assistantClientMessageId: string; // client id of the replacement (the row slot keeps the replaced key)
  modelId?: Id;
}

interface Settings {
  general: { sendOnEnter: boolean; showTimestamps: boolean; compactMessages: boolean };
  notifications: { desktop: boolean; sound: boolean };
  dataPrivacy: { saveHistory: boolean; shareUsageData: boolean };
  updatedAt: IsoTimestamp;
}
type SettingsPatch = { [section]?: Partial<Settings[section]> }; // any subset of any section, no updatedAt

interface WorkspaceItem {
  id: Id;
  name: string;
  description: string;
  status: 'active' | 'archived';
  memberCount: number;
  updatedAt: IsoTimestamp;
}
```

### Chat power features

Each is behind a switch in `config/capabilities.ts › chat` (the client never calls an endpoint whose switch is off):

```ts
interface ModelInfo {
  id: Id;
  name: string;
  description: string;
  tags: ('fast' | 'reasoning' | 'vision' | 'beta')[];
  available: boolean;
}
interface ListModelsResult {
  models: ModelInfo[];
  defaultModelId: Id;
} // GET /v1/models
interface UpdateConversationRequest {
  title?: string;
  pinned?: boolean;
} // PATCH: rename and/or pin
interface ConversationListQuery extends PageQuery {
  q?: string; // search words: title or text, server-defined
  kind?: ConversationKindFilter; // one kind, or 'messenger' (every kind but assistant)
}
interface SetMessageFeedbackRequest {
  value: 'up' | 'down' | null;
  reason?: string | null;
} // also Message.feedback
interface SelectMessageVersionResult {
  messages: Message[];
  messageCount: number;
} // the new active path from there
interface EditMessageRequest {
  clientMessageId: string;
  assistantClientMessageId: string;
  content: string;
  modelId?: Id;
}
// Message gains: model?: Id (the reply's model), feedback?: { value: 'up' | 'down'; reason: string | null }
```

- **Branches.** A conversation is a tree; `listMessages` serves the active path (positions 1…N). Regenerating a reply
  or editing a user message adds a sibling **version** at the same position (`versions: { ids, index }` on each,
  oldest first) and drops what followed from the active path (the server keeps it with the version it followed).
  `POST …/messages/:messageId/select` makes a version active and answers the new path from that position on.
- **Edit** streams like send: `message.accepted` carries the edited copy (`editedAt`, `versions`; it keeps the
  original's files), then the new reply streams after it.
- **Canvas** (`chat.canvas`). A reply that writes or changes a markdown document carries a `document` part: a
  reference (`documentId`, the documents API's `MarkdownDocument`), what it did (`created` / `edited`), the title
  then, the document's `version` right after the change and a short `summary`. The client opens it beside the
  conversation and saves through the documents API (`getDocument`, `updateDocument`; `listDocumentVersions` lists
  every version with its `author`, `user` or `assistant`, and the assistant's `action` and `summary`;
  `getDocumentVersion` reads an earlier one). A send carries `documentId`, the document in context (the one open in the canvas, else the
  newest one a reply wrote), so "make it shorter" edits it: a new version and a new `document` part. In the mock, a
  message containing "draft" writes a launch plan and "shorter" / "shorten" with a document in context edits it
  (`CANVAS_REPLY`); the document is written when the part plays, so a reply that fails before it writes nothing.
- **Apps** (`apps.inChat`). A reply that makes or changes an app (the `create_app` / `update_app` tools, see
  [Apps](#apps)) carries an `app` part: `appId`, `action` (`AppPartAction`: `created` / `updated`), the title then,
  the app's `version` right after the change and a `summary`. The client shows an app card and opens the app beside
  the conversation (`?canvasApp=<id>`), running it through the apps API. In the mock, "habit tracker", "quote
  calculator" and "expense log" get app replies (`APP_REPLIES`); the expense log's first tool call is refused by the
  validator and repaired, so its reply carries two tool calls, the first with an error result.
- **Mock data** (`src/mocks/chat.mock.ts`): `conv-research` (pinned; replies with reasoning, a web search, a failed
  tool and citations), `conv-versions` (a reply with three versions), `conv-attachments` (two images and a PDF),
  `conv-math` (TeX and a Mermaid fence), the model list (`MOCK_MODELS`; one unavailable). Replies from a reasoning
  model (`kestrel-2`) stream the reasoning script's `message.part` events (`REASONING_REPLY`); the default model
  streams text only.

### Messenger mode

Direct, group and channel conversations (`config/capabilities.ts › messaging`; contract
`src/api/contract/messaging.ts`). They share the chat API: `createConversation` with `kind`, `participantIds` and
`title` (a `direct` one is **opened, not duplicated**: the existing conversation with that person is the answer),
`listConversations` with `kind` (`ConversationKindFilter`: one kind, or `messenger` for every kind but `assistant`;
messenger mode lists those sections apart from the paged assistant list), `getConversation` and `listMessages`.

```ts
interface PostMessageRequest {
  clientMessageId: string; // UUIDv7: the row key, echoed; a retried post answers the message the first one stored
  content: string; // may be empty only with files (a voice message)
  replyToId?: Id; // the quoted message
  threadId?: Id; // a reply in that message's thread
  attachmentIds?: Id[];
}
interface SetReactionRequest {
  emoji: string;
  reacted: boolean;
} // → MessageReactions { messageId, reactions }
interface ReadState {
  conversationId: Id;
  lastReadMessageId: Id | null;
  unreadCount: number;
}
interface ReadMarker {
  personId: Id;
  readMessageId: Id | null;
  deliveredMessageId: Id | null;
}
// Message gains deletedAt?: the author deleted it (a tombstone: empty content, no parts, reactions or quote).
// Attachment gains durationMs? and waveform? (0…1 loudness samples) for voice messages.
```

- **Posts are requests, not streams.** Nobody's reply streams back: the answer is the stored `Message`. Other people's
  messages arrive as realtime `message.created`. Writing marks the conversation read up to the post.
- **Threads.** A reply carries `threadId` and its own `position` within the thread; it is not part of the timeline
  (`listMessages`), the root's `thread` (`replyCount`, `lastReplyAt`) counts it and changes with `message.updated`.
- **Reactions, edits, deletes** answer the changed state and reach everyone as `reaction`, `message.updated` and
  `message.deleted`. Only the author edits or deletes (`forbidden` otherwise).
- **Receipts.** `markConversationRead` moves the user's own marker (never back) and clears `unreadCount`;
  `listReadMarkers` gives everyone else's, then `read` and `delivered` events move them.
- **Contacts.** `listContacts` lists the people the user can start a conversation with (New message), searchable by
  name; a real server decides who that is (the workspace, the user's contacts).
- **Voice messages** upload like any file, then post with `attachmentIds`; `fetchAudio` answers the bytes (one of
  `AUDIO_TYPES`, checked by HttpBackend) to play from a `blob:` URL (CSP `media-src` is `'self' blob:`).
- **Notifications.** The server raises `notification.created` (`message` for a direct message, `mention` for an
  `@handle`) for what the user has not read a moment later; the client marks read what it shows.
- **Mock data** (`src/mocks/messaging.mock.ts`): `dm-alex` (two unread, a quote, a reaction), `dm-priya` (a voice
  message), `group-design-crit`, `group-launch` (with the assistant in it), `channel-general` (eleven members, a thread
  with three replies, a mention of the user) and `channel-releases`. After a post the mock's simulation of the others
  plays (`MESSENGER_TIMING`): `delivered`, `read`, `typing`, an answer, and a notification if it stays unread.

### Dashboard

`GET /v1/dashboard` returns one server-composed dashboard: the server decides which widgets appear, in what order
and how wide (`size`: `sm` a quarter, `md` a half, `lg` three quarters, `full` the row, on wide screens); the
client decides how each `kind` looks. Text fields are data, shown as-is. Numbers are raw and formatted on the
client for the user's locale by `format` (`MetricFormat`: `number`, `compact`, `percent` — the value is a
fraction, `currency` with an ISO 4217 code, `duration` — the value is seconds). The full types are in
`src/api/contract/dashboard.ts`.

| `kind`       | Shows                                                      | Data                                                                      |
| ------------ | ---------------------------------------------------------- | ------------------------------------------------------------------------- |
| `stat`       | one headline figure, its change, an optional sparkline     | `value`, `format`, `change?` (fraction), `changeIntent`, `trend?`         |
| `timeseries` | values over time as a line, area or (stacked) bar chart    | `buckets` (ISO, oldest first), `granularity`, `series[].values`, `format` |
| `breakdown`  | a whole split into parts: a donut or ranked bars           | `parts[]` (`label`, `value`), `display`, `format`                         |
| `goals`      | progress towards targets                                   | `goals[]` (`label`, `value`, `target`), `format`                          |
| `activity`   | recent events, newest first                                | `events[]` (`title`, `detail?`, `at`, `tone`)                             |
| `table`      | a small data table                                         | `columns[]` (`label`, `format?`), `rows[].cells` (one per column)         |
| `note`       | a short highlighted message (an insight, a tip, a warning) | `tone`, `body`                                                            |

Every series has one value per bucket and every row one cell per column. A widget of an unknown `kind` fails
validation: add the kind to the contract and the client together.

: they are device-local and read before the first paint.

<!-- feature: lab -->

### Lab

`GET /v1/lab` returns one `LabSnapshot` for the Lab page (types in `src/api/contract/lab.ts`):

| Field         | Holds                                                                                                    |
| ------------- | -------------------------------------------------------------------------------------------------------- |
| `stats`       | headline figures, the same `StatWidget` shape as dashboard stats                                         |
| `investigate` | `latency` (a `TimeSeriesWidget`, e.g. p50/p95 per hour) and `traces` (recent requests, newest first)     |
| `experiments` | each with `status`, `enabled`, `rollout` (0–1), `owner`                                                  |
| `suites`      | each with `caseCount` and `lastRun` (null until it has run): per-case `status`, `durationMs`, `message?` |

`PATCH /v1/lab/experiments/:experimentId` with `{ enabled }` switches an experiment and answers it updated.
`POST /v1/lab/suites/:suiteId/runs` runs a suite to completion and answers the `LabRun` (it also becomes the
suite's `lastRun`); the mock takes 1.5–2.5 s per run. An unknown id answers `not_found`.

<!-- /feature -->

### Documents

Markdown documents (types in `src/api/contract/documents.ts`). `GET /v1/documents?q=&sort=` answers every
matching `DocumentSummary` (no body; a plain-text `excerpt`), not paged: `q` matches titles and bodies,
case-insensitively; `sort` is `updated` (default, last edited first), `title` or `created`. A `MarkdownDocument`
carries a `version` the server increments on every change. `PATCH /v1/documents/:documentId` sends the
`version` it was edited from: when the server's is newer it answers `conflict` (409) and changes nothing; the
client reloads, or overwrites by sending its text again with the newer version. The server keeps every version:
`GET /v1/documents/:documentId/versions/:version` answers the document as it was then (`not_found` for a version it
never had). `?mock=updateDocument:errorOnce` makes the next save a conflict. An unknown id answers `not_found`.
The chat canvas uses this API too (`document` parts, above), so `pnpm feature:remove documents` keeps it while chat
calls it.

A document has a `kind` (`DocumentKind`): `markdown` (absent means markdown, so a markdown-only backend stays
valid) or `sheet` (`CAPABILITIES.documents.spreadsheets`), whose content is `sheet` (`SheetContent`,
`src/api/contract/sheet.ts`: sheets of sparse cells holding what was typed and a style, sizes, frozen panes, a
header-row filter, charts; `body` stays empty). Values are never stored: clients compute them with the engine
(`src/lib/sheets`). `createDocument` takes `kind` and `sheet`; `updateDocument` replaces `sheet` whole, with the same
versions and conflicts; summaries carry `kind`. `SHEET_LIMITS` bounds a sheet. `POST /v1/documents/:documentId/assist`
(`CAPABILITIES.documents.sheetAssist`) answers the assistant's suggestion for a formula, a column or a range; the client
applies it. The backend checklist: [spreadsheets](recipes/spreadsheets.md#backend-checklist).

### Apps

Small apps people and the assistant make (types in `src/api/contract/apps.ts`; the document itself in
`src/api/contract/app-document.ts`). The backend's checklist is [connect-app-hosting](recipes/connect-app-hosting.md).

- **The document** (`AppDocument`, `schemaVersion` 1): `kind: 'blocks'` (preset blocks over the app's
  `collections` and number `variables`; the block library is `APP_BLOCK_SPECS`) or `kind: 'code'` (`html` and the
  `permissions` it asks for: `storage`, `ai`, `fetchOrigins`). A server stores only documents
  `validateAppDocument` accepts (else `validation`), within `APP_LIMITS`. Its JSON Schema is `AppDocument` in
  `docs/openapi.json`.
- **Apps:** `listApps` (`scope`: `mine`, default, or `shared`; `kind` to filter) answers `AppSummary` rows, last
  changed first, not paged. `getApp` answers the whole `App`: the document, `canEdit`, the `share` (owners only) and
  the `usage`. An app the person may not see answers `not_found`.
- **Versions:** every change is a new `version`; `updateApp` sends the one it was made from (a stale one is
  `conflict`). `listAppVersions` lists them newest first (`author`, `summary`, `restoredFrom`);
  `restoreAppVersion` writes an old document as the newest version. `?mock=updateApp:errorOnce` makes the next save
  a conflict.
- **Data:** each collection's records (`listAppRecords`, oldest first, not paged), added with `createAppRecord`
  (checked by `validateAppRecord`), deleted one by one or all (`clearAppCollection`, the owner only). `APP_QUOTAS`
  bound records per collection, data bytes, storage keys and a storage value; past one the server answers
  `quota_exceeded`.
- **Sharing:** `publishApp` creates a share token (publishing again keeps it), `unpublishApp` revokes it. The client
  builds the link (the app's page with `?share=<token>`); `getApp`, `listAppRecords` and `createAppRecord` take the
  token as `share`. Changing anything stays the owner's (`forbidden`).
- **The code-app bridge** (capability `apps.code`): `getAppStorage` / `setAppStorageItem` (a null value deletes),
  `askAppAssistant` (one turn, plain text) and `proxyAppFetch` (a GET to an origin in `fetchOrigins` only), each
  refused `forbidden` unless the code app declared the permission.
- **The tools:** the model gets `appToolDefinitions()` and every call goes through `checkAppToolInput`; a refused call
  is answered with an error `tool_result` holding the issues, at most `APP_TOOL_MAX_ATTEMPTS` calls per reply; the
  accepted one becomes an `app` part ([Chat power features](#chat-power-features)).
- The chat calls this API (`getApp` for an app part), so `pnpm feature:remove apps` keeps it with the chat.

### Plugins and integrations

The integrations API (`src/api/contract/integrations.ts`) and its shared vocabulary: the event catalog (`events.ts`)
and the plugin manifest (`plugin-manifest.ts`, `plugin-validate.ts`). Plugins: [write-a-plugin](recipes/write-a-plugin.md).
Backend checklist: [publish-an-integration](recipes/publish-an-integration.md). The developer platform (API keys,
OAuth apps, webhooks) went with server mode (L.11, `archive/server-mode`); the triggers' signed webhooks keep the
signing in `server/core/webhooks/`.

- **Event catalog:** `EVENT_CATALOG` (version `EVENT_CATALOG_VERSION`) lists each type with its payload version, its
  audience (webhooks, plugins) and, for plugins, the permission it needs. What a plugin's `onEvent` gets is an
  `EventEnvelope`.
- **Integrations:** `listIntegrations` filters by `q`, `category`, `installed`; `installIntegration` takes exactly the
  integration's `scopes` and its required settings (`validation` otherwise); `updateIntegration` changes settings;
  `uninstallIntegration` removes it (a plugin and its storage too).
- **Plugins:** `listPlugins` (installed, with `enabled`), `getPluginBundle` (the code, by version), `updatePlugin`
  (on/off), `getPluginStorage` / `setPluginStorageItem` (a null value deletes; only with the `storage` permission;
  `PLUGIN_STORAGE_QUOTAS`). Manifests in answers are checked with `validatePluginManifest` (also the `PluginManifest`
  component of `docs/openapi.json`).

### The one person

The app has no organisations, roles or members to manage (they went with server mode, L.11). The engine answers for
its one fixed person, who belongs to one hidden organisation (`LOCAL_ORG_ID`) so that rows keep their `org_id`; the
permission strings in `src/api/contract/permissions.ts` are all held by that person, except the mode grant
`code.mode.bypass`, held by nobody by default. The audit log (`src/api/contract/audit.ts`) is append-only and
hash-chained.

### Shared conversations

One live link per conversation (`src/api/contract/sharing.ts`): `access` view or continue, `visibility` org or anyone,
a SNAPSHOT of the messages up to `snapshotAt` (an update moves it to now). Revoking makes the token answer
`not_found` at once. Continue copies the snapshot into a new assistant conversation of the user's (`forbidden` for a
view-only link). The organisation's sharing policy and the `conversations.share*` permissions are enforced by the
server.

### Image generation

The Images tab and the pictures in assistant replies (`media.imageGeneration`; editing: `media.imageEditing`).
Types in `src/api/contract/images.ts`. A generation answers once its pictures exist; each picture's bytes come from
`getImageContent` (raster only: never SVG, the UI shows them from blob: URLs). `editImage` makes a NEW generation
(`sourceImageId` set) and records it on the source picture's generation (`derivedIds`, oldest first), as a
`generateImages` with `sourceGenerationId` (Regenerate) does: a reply's card shows its history from that. An inpaint
uploads its mask first (`ApiClient.upload`, a PNG of the picture's size, white where to repaint) and sends
`maskAttachmentId`. A prompt the provider refuses answers `validation`. A reply that made pictures carries an
`image_generation` part (`{ generationId, prompt }`).

In mock mode the pictures are painted from their ids (calm landscapes, src/mocks/pictures.ts) and encoded as PNG;
the edits change them the way a provider would (an upscale doubles the size, a crop cuts the shape, an outpaint adds
new borders, an inpaint repaints what the mask marks where the worker can read it, else the middle third). A send
asking to draw, paint or picture something gets an image reply. A prompt containing "forbidden" or "refuse" is
refused.

### Voice mode

Talking with the assistant (`media.voiceMode`). Types in `src/api/contract/voice.ts`. `startVoiceSession` (with the
conversation, the voice, the speed and the microphone's `inputMimeType`) answers the session and its speech format
(`output`: 16-bit PCM at `sampleRate`); `endVoiceSession` answers how many turns it saved in the conversation (each
finished turn is a message there). Audio streams over the realtime connection (see [Realtime](#realtime)):

- client → server actions: `voice.audio` (`segment`, `seq`, `data`: base64 of the segment's encoded bytes; every
  segment is a complete stream from its own header), `voice.commit` (the user's turn is over), `voice.interrupt`
  (stop the reply: barge-in), `voice.config` (voice and speed from the next sentence on);
- server → client events: `voice.state` (`listening` / `thinking` / `speaking`), `voice.transcript` (a turn's words so
  far, `final` once done; replace, do not append), `voice.audio` (`turnId`, `seq`, base64 PCM16), `voice.error`.

The mock has no speech recognition or synthesis: each turn it "hears" the next scripted line a word per microphone
chunk, answers the next scripted reply word by word, and speaks it as a generated hum per word (pitched per voice,
paced by the speed). JSON with base64 keeps one wire format; a server that wants binary frames changes
`src/api/worker/realtime-socket.ts` and these two event shapes together.

A chat's voice turn (`media.sessionVoice`, the Code tab's sessions and projectless chats) is simpler and is what the
engine serves: `transcribeSpeech` takes one finished recording (base64, its `mimeType`, the person's `language` as a
hint, its `durationMs` for the ledger's per-minute price: feature `voice.transcribe`) and answers its words (`{ kind: 'text', text }`), or `{ kind: 'no-account' }` when none of the person's AI
accounts turns speech into text (a Fireworks account does: Whisper v3, `server/features/voice`). The app sends the
words as an ordinary message and reads the reply aloud on the device (speech synthesis), so nothing streams.

### Calls

Audio and video calls in messenger conversations (`media.calls`; screen sharing: `media.screenShare`). Types in
`src/api/contract/calls.ts`. The REST endpoints change the call's state; the media goes through the backend's media
server (an SFU), negotiated over realtime: the client sends its offer and ICE candidates as `call.signal` actions, the
server answers with `call.signal` events (its answer, its candidates, a new offer when someone's tracks change).
Each participant names the MediaStream ids of their camera and screen (`streamId`, `screenStreamId`) on the client's
one peer connection. Events: `call.ringing` (to the people being called), `call.updated`, `call.ended`,
`call.signal`, `call.speaking` (the active speakers), `call.error`. Every call writes its log line in the
conversation: a message with a `call` part (`outcome` `ongoing`, then `completed` with `durationMs`, `missed`,
`declined` or `cancelled`), updated with `message.updated`.

The mock answers a moment after the user calls (one person after another in a group), changes the active speaker now
and then, and has no media server (an empty ICE list, `call.signal` actions unanswered): the app plays the others from
local loopback streams. The dev hook `window.__app.simulateCall(conversationId?, media?)` makes someone call the
user; it rings for 30 seconds, then is missed.

### Media files

`fetchAttachmentMedia` answers an audio or video attachment's bytes (one of `PLAYABLE_MEDIA_TYPES`, checked on the
answer) to play in place (`media.videoPlayback`); `fetchCaptions` its WebVTT captions when `Attachment.hasCaptions`.
The mock serves an upload's own bytes for the session, and gives uploaded videos sample captions.

### Media proxy

Remote images in model output are never fetched by the webview (CSP `img-src` is `'self' data: blob:`, and loading
a tracking pixel should be the user's choice). The UI shows a placeholder with a "Load image" control; that calls
`fetchImage(url)` → `GET /v1/media/proxy?url=…`, and the result is shown from a `blob:` URL. `HttpBackend` asks for
and accepts only `image/avif`, `image/webp`, `image/png`, `image/jpeg` and `image/gif`; SVG is refused because it
can carry script and a worker has no DOM to sanitize it with. A proxy that wants to serve SVG must rasterize it.
The mock backend answers with a bundled placeholder.

`fetchModel(url)` → `GET /v1/media/proxy/model?url=…` is its sibling for 3D models (capability `threeD`): it asks for
and accepts only glTF 2.0 (`MODEL_PROXY_TYPES`: `model/gltf-binary`, `model/gltf+json`), and the 3D view parses the
Blob itself (packages/ui/src/ThreeD). A JSON glTF must be self-contained (buffers and pictures as data: URIs): the view refuses
one that names other files. The proxy should cap the size it relays (the view refuses more than 25 MB by default).
The mock answers a generated sample model (src/mocks/models.ts); `?mock=proxyModel:empty` an empty scene.

### Notifications

The in-app notification center (`src/api/contract/notifications.ts`). `AppNotification`: `id`, `kind`
(`mention` | `reply` | `reaction` | `message` | `system`), `title`, `body` (data, rendered as-is), `createdAt`,
`readAt` (null while unread), and optional `actorId`, `conversationId`, `messageId` (where it leads). The list
pages like every collection, ascending by `(createdAt, id)`; the center lists newest first.
`markNotificationsRead` takes `{ ids }` or `{ all: true }`, ignores unknown ids and answers the unread count after
the change. New notifications also arrive live as `notification.created` ([Realtime](#realtime)). The mock has four
(two unread); its state lives as long as the worker.

### Trust and safety

Reports, blocks, mutes and the moderation queue (`src/api/contract/moderation.ts`, capability group `moderation`;
the reasons, severities and review deadlines in `config/moderation.ts`). The backend decides and enforces; the
client only shows. Backend checklist: [moderation-and-safety](recipes/moderation-and-safety.md).

- `createReport` takes a `ReportTarget` (`message` with its `conversationId`, `person`, `conversation`, `app`,
  `file`), a registry `reason` that applies to the target kind (else `validation`), `details` (required for `other`,
  at most `REPORT_DETAILS_MAX` characters) and `alsoBlock`. Reporting a target twice updates the first report. The
  reporter sees their own reports only (`listMyReports`, newest first), with `status` and, once closed, `outcome`.
- A block (`blockPerson`) stops the person's messages, direct conversations and notifications reaching the user on
  the server; a mute (`createMute`, a conversation or a person) stops notifications only. Both lists are short and
  unpaged.
- The queue (`listModerationCases`, `getModerationCase`, `actOnModerationCases`) needs `moderation.review`
  (else `forbidden`). A case groups every report about one target; its `severity` starts at its most severe reason's
  and `dueAt` is the review deadline. An action on a closed case answers `conflict`; `suspend` needs `days`. Every
  action is recorded in the audit log (`moderation.*` actions, target kind `moderationCase`).
- `Message.safety` is the output-safety verdict on an assistant reply (`level`, `categories`, `action`: `none`,
  `warn`, `blur` or `withhold`); a withheld reply comes with no content or parts. The mock flags replies to sends
  that say "flagged reply" (`SAFETY_TRIGGERS`).

### Reach

Web push, mobile device tokens and notification preferences (`src/api/contract/push.ts`, capability group
`reach`); deep links and the share target need no endpoint. Backend checklist:
[push-and-deep-links](recipes/push-and-deep-links.md).

- `createPushSubscription` registers a browser's push subscription (its endpoint and `keys`, from the VAPID key in
  `config/app.config.ts`); `deletePushSubscription` drops it (an unknown id is gone either way). The server sends
  `PushPayload` JSON (`title`, `body`, `tag`, `link`: a path of the app, `/l/<kind>/<id>`).
- `registerPushDevice` / `unregisterPushDevice` are the mobile contract (an APNs or FCM token per installed app),
  for the Tauri mobile builds; nothing in the web app calls them yet.
- `getNotificationPreferences` / `updateNotificationPreferences`: per notification kind (the core kinds and the
  features' manifest kinds), on or off per channel (`inApp`, `push`, `email`). An update patches the kinds it names.

### Realtime

One connection per app, owned by api.worker (types in `src/api/contract/realtime.ts`). The main thread subscribes:

```ts
const unsubscribe = api.subscribe((event: ApiEvent) => { … }); // the connection is open while anyone listens
api.sendTyping(conversationId, true); // best effort; dropped while not open
api.sendRealtime({ type: 'voice.commit', sessionId, segment }); // any RealtimeAction; dropped while not open
api.setViewing('project:p-1', true); // presence on a resource (a board); best effort, re-send after `open`
```

`ApiEvent` is a server event or a local state change:

| `type`                    | Payload                                                      | Meaning                                                       |
| ------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------- |
| `message.created`         | `message`                                                    | someone else sent a message (its `conversationId` says where) |
| `message.updated`         | `message`                                                    | edited, reacted to, its thread grew — the full message        |
| `message.deleted`         | `conversationId`, `messageId`                                |                                                               |
| `typing`                  | `conversationId`, `personId`, `typing`                       | hide it after ~6 s without a refresh                          |
| `presence`                | `personId`, `presence`                                       |                                                               |
| `read`                    | `conversationId`, `personId`, `messageId`                    | a read marker moved (receipts)                                |
| `delivered`               | `conversationId`, `personId`, `messageId`                    | messages up to it reached their device (receipts)             |
| `reaction`                | `conversationId`, `messageId`, `reactions`                   | the message's full new reaction summary                       |
| `conversation.updated`    | `conversation` (`ConversationSummary`)                       | new, renamed, pinned, unread count or recency changed         |
| `conversation.created`    | `conversation`, `createdBy`                                  | a conversation was created (the catalog event, for plugins)   |
| `conversation.shared`     | `conversationId`, `title`, `sharedBy`, `audience`            | a conversation was shared (the catalog event, for plugins)    |
| `notification.created`    | `notification`                                               |                                                               |
| `voice.*`                 | `sessionId`, …: see [Voice mode](#voice-mode)                | a voice session's state, transcripts, speech, errors          |
| `call.*`                  | `call`, or `callId` and …: see [Calls](#calls)               | ringing, state, negotiation, active speakers, errors          |
| `resource.changed`        | `resource` (`<kind>:<id>`, e.g. `project:p-1`, `task:t-4`)   | something a feature shows changed: refetch it (a hint)        |
| `viewers`                 | `resource`, `viewers` (`Person[]`, the user included)        | who is looking at the resource, after a `viewing` action      |
| `realtime.status` (local) | `status`: `connecting` / `open` / `reconnecting` / `offline` | for an offline banner                                         |
| `realtime.resync` (local) | —                                                            | events were missed beyond replay: refetch what is shown       |
| `session.changed` (local) | `session` (or null), `reason`                                | see [Auth and session](#auth-and-session)                     |
| `code.*`                  | see [Code](#code)                                            | terminals, test runs, diagnostics, LSP answers, file changes  |

**Wire protocol** (`GET /v1/realtime` upgraded to a WebSocket at the http(s) → ws(s) form of `API_BASE_URL`; JSON
text frames):

- Client → server: first `{ kind: 'hello', token, cursor }` (the access token, and the cursor of the last event
  seen or null), then `{ kind: 'ping' }` every 25 s and `{ kind: 'action', action }` (`typing`; voice mode's audio and
  a call's negotiation; or `viewing`: `{ type: 'viewing', resource, viewing }`, answered with `viewers` to everyone on
  that resource; the server drops a viewer whose connection closes).
- Server → client: `{ kind: 'ready', cursor }` (authenticated, replaying from `cursor`; the client keeps it as its
  resume cursor, so a reconnect before any event misses nothing), `{ kind: 'event', cursor,
event }`, `{ kind: 'resync', cursor }` (the client's cursor is too old: continue from this one after a refetch),
  `{ kind: 'pong' }`. A frame that fails validation is dropped.
- **Heartbeat**: when nothing arrives within 10 s of a ping the connection is presumed dead and replaced.
- **Backoff**: reconnect after `min(30 s, 0.5 s · 2^attempt)`, scaled by a random factor in [0.5, 1); reset by
  `ready`.
- **Auth**: the `hello` carries the launch token, or `null` when the upgrade carries the credential (the LAN page:
  its gateway adds the token). Close code 4401 means the token was refused: the worker asks where the engine is now
  once and reconnects to a new one, or stays `offline`. Nothing is refreshed (L.13).
- **CSP**: the socket is opened only when its origin is allowed by `connect-src` — an `API_ORIGINS` entry
  (`https://host` also covers `wss://host`) or the app's own origin. Otherwise the status is `offline`.

In mock mode `MockRealtime` reports `connecting` → `open` (`?mock=realtime:error` stays `reconnecting`,
`realtime:loading` stays `connecting`) and is otherwise quiet. The dev hook `window.__app.simulateIncoming()` plays
one exchange: Sam Rivera types in the mock `direct` conversation (`conv-direct-sam`, listed from then on), then
sends a message, which is stored in the thread and announced with `message.created` and `conversation.updated`;
`simulateIncoming(conversationId)` does the same in another conversation. `window.__app.simulatePresence(personId?,
presence?)` changes someone's presence (default: Sam, to the next state) and announces it with `presence`; later
directory reads report it too. `window.__app.simulateConnection(online)` takes the connection down (`reconnecting`,
and every mock request fails with `network`) or brings it back (`open`, then `realtime.resync`).

### The session

Types in `src/api/contract/auth.ts`. There is no sign-in: `GET /v1/auth/session` answers the app's one person
(`Session`: `user`, `expiresAt`). The engine answers only this machine (loopback, the Host checked) and only with the
launch token (`Authorization: Bearer <LOCAL_TOKEN>`), which the desktop app hands the API worker over IPC and the CLI
reads from the app folder's 0600 attach file; the LAN page has its own optional password. **The token never leaves
api.worker.** Sign-up, sign-in, two-factor, passkeys, sessions, device sign-in and the account-security endpoints went
with server mode (L.11, `archive/server-mode`), and the token transport's refresh with them (L.13): there is no token
pair and no `/v1/auth/refresh`; a 401 means the engine was replaced, and api.worker asks where it is now.

### Agents and tools

The agent and tools API (`src/api/contract/agents.ts`): background runs, custom assistants, the prompt library,
memory, custom instructions, connectors (MCP servers) and the tool registry, per-conversation context, spaces,
knowledge bases and the import of exports. The Agents tab manages them (`CAPABILITIES.agents`); the chat calls
`listAssistants`, `listPrompts` and the conversation context (`chat.assistantPicker`, `chat.promptInsert`,
`chat.contextTools`), so `pnpm feature:remove agents` keeps this API while chat calls it. What the backend has to do
behind each endpoint: [connect-agent-backends](recipes/connect-agent-backends.md).

- **Runs.** `startAgentRun` answers the run `queued`; the server moves it through `running` (its `steps`, `progress`
  0–1) to `succeeded` (`result`: a summary and the conversation holding the report), `failed` (`error`) or
  `cancelled` (`cancelAgentRun`). When one ends it adds a notification (`notification.created`, `conversationId`:
  the report). The client follows unfinished runs by polling the list (1.5 s while any is queued or running).
- **Connectors.** No secret crosses the contract: `authMethod` `oauth` or `api_key` starts `needs_auth`;
  `authorizeConnector` answers an `authorizationUrl` the user opens (an external link) to sign in on the backend's
  page; the backend then lists the server's tools and the connector becomes `connected`. `refreshConnector` checks
  again. Each tool (`ToolInfo`, built-in or a connector's) has a `permission`: `allow`, `ask` (the user approves each
  call) or `deny`, set with `setToolPermission`.
- **Conversation context.** What one conversation may use besides the model: `useMemory` (only while
  `memoryAvailable`: memory on in Personalization and not a temporary chat), the connectors and the knowledge bases,
  each `enabled` there and `available` (connected; documents ready). A conversation started with an assistant takes
  its knowledge bases. A reply that searched knowledge bases cites their documents as `citation` parts.
- **Spaces** hold instructions and files (`addSpaceFile` with a finished upload) shared by the conversations
  created in them (`CreateConversationRequest.spaceId`); `listSpaceConversations` pages them like the conversation
  list. Named so they never clash with the coding workspace's projects.
- **Knowledge bases.** `addKnowledgeDocument` takes a finished upload (`ApiClient.upload`); the document goes
  `queued` → `indexing` (`progress`) → `ready` (`chunkCount`) or `failed` (`error`). The client polls the knowledge
  base while any document is unfinished.
- **Import.** The app parses a ChatGPT or Claude `conversations.json` on the device (a worker) and sends the chosen
  conversations in batches of 25 (`importConversations`); the server skips a `sourceId` it already imported.
- **Chat fields.** `Conversation.temporary` (never listed, never used for memory), `assistantId`, `spaceId` and
  `usage` (`ConversationUsage`: the context the next request carries against the model's window, token totals,
  cost in micros of `currency`); `Message.usage` on finished replies; `ModelInfo.contextWindow`.

The mock (`src/mocks/agents.mock.ts`, served by `src/api/worker/mock/agents.ts` over its `AgentsStore`) seeds two
runs, three assistants, five prompts, five memories, three connectors (connected, waiting for sign-in, failing), two
spaces and two knowledge bases. A run takes about 8 s (a prompt with "fail" fails at its second step); a document
indexes in about 3 s (a name with "corrupt" fails); a connector connects 2.5 s after `authorizeConnector`.

### Uploads

`api.upload(file, { name?, mimeType?, conversationId?, onProgress? })` returns an `UploadHandle` (`uploadId`,
`done`, `cancel()`), shaped like a `StreamHandle`: `done` never rejects and settles with `{ kind: 'completed',
attachment }`, `{ kind: 'cancelled' }` (the user's own stop) or `{ kind: 'error', error }`. Progress
(`UploadProgress`: `uploadId`, `loadedBytes`, `totalBytes`) arrives after every chunk. The protocol, all inside
api.worker:

1. `POST /v1/uploads` `{ name, mimeType, sizeBytes, conversationId? }` → `{ uploadId, chunkSizeBytes }`;
2. `PUT /v1/uploads/:uploadId/chunks/:index` with the raw bytes of each chunk (0-based, in order);
3. `POST /v1/uploads/:uploadId/complete` → `Attachment` (`id`, `name`, `mimeType`, `sizeBytes`, `url` — remote,
   loaded through the media proxy, null while processing — `width?`, `height?`, `createdAt`).

Cancel aborts the chunk in flight and sends `DELETE /v1/uploads/:uploadId`. Send the file with a message through
`SendMessageRequest.attachmentIds`; it comes back as an `attachment` part. The mock simulates at least four
progress steps of 150 ms (256 KiB chunks); `?mock=createUpload:error`, `:slow` and `:loading` work as for any
mutation.

### Service status

`GET /v1/status?platform=web|desktop|android|ios&version=x.y.z` (anonymous: it must answer when sign-in is broken)
answers a `ServiceStatus` (`src/api/contract/lifecycle.ts`, capability `lifecycle.statusChecks`): `state` (`ok`,
`degraded`, `maintenance`), `minClientVersion` for the asking platform (semver; null: any), `latestVersion`, `until`
(maintenance end), `statusUrl` and `updateUrl` (`https:` links, opened outside the app). The app asks at start, every
5 minutes and on focus. Below the minimum it shows only the "Update required" screen (the library's `BlockingScreen`):
"Get the update" opens `updateUrl`, or reloads the web app. Maintenance and degraded service show a `Banner` above the
page. The answer carries no UI text: the copy is the catalog's (`lifecycle.status.*`). A failed check never blocks the
app. Dev and e2e builds show each state with `?serviceStatus=maintenance|degraded|update-required`.

### Code

The coding workspace (types in `src/api/contract/code.ts` and `src/api/contract/agent-parts.ts`; architecture,
the tool-host protocol and the security model: [coding architecture](coding-architecture.md)). A project is a root
plus settings (`testCommand`, command allow and deny patterns, protected globs, `runGitHooks`) plus a default
permission mode (`ask`, `acceptEdits`, `plan`, `bypass`). `runGitHooks` (default false) decides whether a commit for
the project (`commitCode`, the agent's `git.commit`) runs the repository's hooks: a hook is code from the repository,
so commits skip them unless the owner turns this on.

- **Deleting a project:** `getCodeProjectDeletion` answers what `deleteCodeProject` would do: whether the caller
  may (the right to change the project), its folder and whether it is `removed` (inside the projects folder,
  PROJECTS_ROOT, and no other project's) or `kept` (somewhere else on disk: the files stay), how many sessions go
  with it, the sessions running or waiting now (the caller's own by title, other people's counted) and whether it is
  linked to a hub job. `deleteCodeProject` is refused (`conflict`) while any session runs; otherwise it unlinks the
  hub job first, closes the project's terminals and test runs, removes the project with its sessions, checkpoints
  and records, audits `project.deleted`, and answers what happened (`files: 'failed'` and `hub: 'failed'` when the
  folder could not be removed or the hub could not be told). An unknown id is `not_found`.
- **Files:** the tree is listed lazily, one directory per request (`listCodeTree`, directories first, git
  decorations). `readCodeFile` answers the content with `\n` line endings, the file's own `lineEnding`, its
  `encoding` and an `etag` (`sha256:<hex>`); `writeCodeFile` sends the whole content with the etag it read
  (`baseEtag: null` creates) and answers `conflict` when the file changed since. Paths outside the project, through
  a symlink that leaves it, or inside `.git/` answer `forbidden`. `readCodeFileBytes` answers a file's raw bytes (a
  Blob on the client) for the viewers of pictures, media, 3D models and textures: the type from the file's name (a
  page type is `application/octet-stream`; always `nosniff` and `sandbox`), `Accept-Ranges: bytes` with `Range` served
  (206, 416) so a video seeks, the same refusals as the text read, and `validation` past `CODE_FILE_BYTES_MAX` (256 MB).
  The file tree's additions: `createCodeFolder` makes
  a new folder (nested paths make their parents; a taken name is `conflict`), and `placeCodeUpload` puts a finished
  upload (the chunked uploads below, at most the one upload limit, Settings › Uploads and imports) into the project byte for byte, text or
  binary, at `path`; a taken name answers `conflict` unless `onConflict` is `replace`, `keepBoth` (`name (2).ext`) or
  `skip`, and the upload is used up by it (but not by a `conflict`). Only an upload nothing else uses is taken (not
  filed in Files, not sent with a chat message, in the caller's organisation): any other answers `validation`.
  Both refuse `.git` at any depth (also as Windows spells it: `.git.`, `GIT~1`), names with `:`, a trailing dot or
  space, or a Windows device name (`validation`), and the project's protected paths (`forbidden`, without case on
  macOS and Windows); `writeCodeFile` holds a NEW file (`baseEtag: null`) to the same rules. They check the storage
  limit, are audited (`project.filesAdded`, like a new file) and push `code.files.changed`. `listCodeFiles` ("go to file") answers the
  project's file paths (`.gitignore` respected) holding the query's characters in order, at most `limit`.
- **Git:** status, diff (working tree or staged), commits (paged: `listCodeCommits`), branches; a ref name that
  could be an option answers `validation`.
- **Terminals:** `openCodeTerminal` answers a `CodeTerminal`; its output arrives as realtime `code.terminal.output`
  (`terminalId`, `offset` = the UTF-16 code units before `data` since the terminal opened) and ends with
  `code.terminal.exit` and `code.exit`; input and resizes are the realtime actions `code.terminal.input` /
  `code.terminal.resize` (`ApiClient.sendCodeAction`). A client that reconnects sends `code.terminal.attach` with the
  offset where its output ends (null: from now) and gets the rest on that connection only, `code.terminal.reset` first
  when the server no longer keeps that far back, or `code.terminal.gone`; it applies a chunk only where it continues
  what it holds (A1.12).
- **Test runs:** `startCodeTestRun` answers the run at `running`; progress arrives as `code.output` (its id as
  `streamId`) and `code.test` (each finished case), the end as `code.exit`; `getCodeTestRun` answers the structured
  result (suites, cases, failures with message and location).
- **Language intelligence:** `getCodeDiagnostics`, and over realtime: `code.lsp.open` / `code.lsp.change` (whole
  text, increasing `version`) / `code.lsp.close`, `code.lsp.request` (`hover`, `completion`, `definition` at a
  0-based LSP position) answered by `code.lsp.response` with the same `requestId`; diagnostics are pushed as
  `code.diagnostics` (the whole list for one file).
- **Agent sessions:** `startCodeSession` (`toolHost: 'server' | 'client'`, `toolsets`, a permission mode; `bypass`
  is refused for server-hosted sessions). `sendCodeMessage` answers `text/event-stream` with the
  [StreamEvents](#streaming-sse) of chat (the stream kind `code`; messages carry the session id as
  `conversationId`); the reply's parts include the agent parts below, updated in place. `code.session.updated`
  reports status (`idle`, `running`, `waiting`), mode and the session's "allow for this session" rules;
  `code.files.changed` names files the agent or a checkout changed.
- **Mid-turn messages and settings** (2026-11-29): while a reply runs, `steerCodeMessage` (`clientMessageId`,
  `assistantClientMessageId`, `content`) queues a message for it (`{ status: 'queued', replyId }`; `idle` when none
  runs: send it with `sendCodeMessage`). It lands between two of the reply's steps (this app's agent: before its next
  model call, after the round's results; Claude Code: at its next tool boundary, or as a turn of its own right after
  its last answer, inside the same reply) and shows there as a `steer` part, `delivered`, with `afterStep`. One that
  misses the reply is `carried`: the server starts the next reply with it under `assistantClientMessageId`
  (`nextReplyId`); one the person stopped the reply before is `returned`. A second `sendCodeMessage` while a reply
  runs is still refused. Settings changed mid-turn wait for the reply's end: the model, effort and Claude account
  (`updateCodeSession`) are read when the next reply starts, and `setCodeSessionRunsOn` (harness, carry, Ultracode, a
  move) answers with `pending` and applies when the reply ends (the last value of each wins). The permission mode
  applies live, from the agent's next action.
- **The crew** (A2.7): a reply's subagents, nested ones included. `listCodeSubagents` answers them as their cards
  draw them (`SubagentNode`: `parentId` for the tree, `doingNow` from the current tool call, `modelId` and
  `modelReason` from the router's record, `costUsd` rolled up over its subtree, `paused`; `allowed` is the
  concurrency cap), and every change arrives whole as `{ type: 'code.crew', sessionId, crew }` on the realtime
  connection. A crew card's pause, resume or stop is `actOnCodeSubagent` (`{ op }`, also the `subagent`
  `AgentPartAction`); stopping one stops every subagent below it. A subagent's own transcript is
  `listCodeSessionMessages` on its id. After the reply the list keeps how each ended.

**Agent parts** (`MessagePart` members; each carries everything its card shows, keyed by `AGENT_PART_TYPES`):

| `type`               | Carries                                                                                                                        | The user acts with                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `plan`               | `todos` (`content`, `status`: `pending` / `in_progress` / `completed`)                                                         | —                                                               |
| `file_edit`          | `path`, `action`, `baseHash`, `hunks` (unified-diff lines, `decision` each), `status`                                          | `decideCodeEdit` (the rest: `decision`; per hunk: `hunks`)      |
| `review_hunk`        | one hunk of a pending `file_edit` (`path`, `hunk`), `by` (`person` / `reviewer`), `verdict`, `comment`                         | `reviewCodeHunk` (`approved` / `changes_requested`, a note)     |
| `command`            | `command`, `cwd`, `streamId` (live `code.output`), `status`, `exitCode`, `output` tail                                         | stop the turn (the stream's cancel)                             |
| `permission_request` | `action` (`edit` / `execute` / `vcs`), `tool`, `target`, `cwd`, `sessionRule`, `options`, `status`                             | `respondCodePermission` (`allow_once`, `allow_session`, `deny`) |
| `test_run`           | `runId`, `command`, `status`, `summary`, `failures` (name, message, path, line)                                                | —                                                               |
| `checkpoint`         | `checkpointId`, `label`, `files`, `createdAt`, `restoredAt`                                                                    | `restoreCodeCheckpoint`                                         |
| `steer`              | `text`, `status` (`delivered` / `carried` / `returned`), `sentAt`, `afterStep`, `nextReplyId`                                  | — (sent with `steerCodeMessage`)                                |
| `peer_message`       | `fromName`, `fromSessionId`, `fromTitle`, `fromProjectId`, `fromProjectName`, `text`, `sentAt`, `delivery` (`live` / `queued`) | — (another chat's `send_message`; untrusted, never an approval) |

Every card action is one `AgentPartAction`; `ApiClient.actOnCodePart(sessionId, action)` sends it.

**Client-hosted sessions** add one event to the stream, after `message.created` and only for that message:
`{ type: 'tool.request', messageId, call: { id, tool, input, protocol } }` — run `call` on the local tool host
(protocol v1) and post the result with `submitCodeToolResult` (`{ callId, result: { ok: true, output } | { ok:
false, error: { code, message } } }`, the tool host's closed error codes); the reply continues once it arrives. A
chat stream carrying a `tool.request` is out of order (the client ends it with an error). Stopping a turn is
`POST …/sessions/:sessionId/messages/:messageId/cancel` (`StreamHandle.cancel`), as for chat.

**What the turn is doing between its parts** (2026-11-25): a client that sends `liveActivity: true` with
`sendCodeMessage` also gets `{ type: 'message.activity', messageId, activity }` (after `message.created`, only for
that message): `{ kind: 'model', since, note? }` (a model call has started and nothing has come back yet; `note`
`model-starting` / `model-busy` when a local model server says so; `detail` where the GPU fleet is loading it,
"qwen4-35b-a3b on node7 (RTX 5090)", shown as "Loading … 0:42"), `{ kind: 'writing_tool', since, tool, target }`
(the model is writing a tool call's arguments; `target` once readable: the file, the command), `{ kind: 'reviewing',
since, target }` (the reviewer is deciding an action), or `null` once a part says it again. Sent only when asked: an
older client's parser refuses an event type it does not know, and `resumeAfter` counts the events only then. The Code
tab's status line under a running reply reads it with the parts (`src/features/code/state/turn-status.ts`).

**Re-attaching as it stands** (2026-11-29): a page that opens a session whose reply is running re-attaches with
`sendCodeMessage` (the same `assistantClientMessageId`, empty `content`) and `snapshot: true`. The server then sends
the reply as it stands in ONE `message.created` (its `content` and `parts` so far), the stretch of words still open
again whole (`message.part` at its index: its words stream on into its render document), the latest
`message.activity`, then only the events after them; the end too when the reply already ended. Without it every event
since the reply began is sent again (a long reply's thinking parts made that tens of megabytes), and the page drew the
reply growing back from nothing. Ignored with `resumeAfter`, which counts the events one by one (the hub's relay).
The mock's big sessions (`code-session-long`, `code-session-running`, and the `code-chat-…` projectless pair) are made
the first time one is opened by id (`src/mocks/code/long-sessions.ts`): what opening a chat is measured on.

**The chat strip** (2026-11-29; `server/features/sessions/chat-strip.ts`): `listCodeChatStrip` answers the
person's open chats across projects and their projectless chats, built from session rows alone (never a turn or a
message). A project's chats are listed in the views that list the project (as `listCodeProjects`, accounts phase 3c: an
organisation's view never shows a personal project's), a projectless chat in every view. The first page holds every
running chat, then every chat waiting on the person (a question, an approval, an edit to review), then the rest, the
newest activity first (`orderChatStrip`); `before` (the page's `nextCursor`) continues the rest. `limit` is 1–100
(default 20); `total` counts every open chat. A chat's `activityAt` is when its newest reply ended (or its start), and
`unseen` says a reply ended after the person last opened it, which `markCodeSessionSeen` records (the session's person
only, on every device). `status` is any string: a state the client does not know sorts last instead of failing the list.
Every change the strip shows sends the person a realtime `resource.changed` for `CODE_CHATS_RESOURCE` (at most one per
750 ms): the client asks again, never polls.

The mock serves the sample project "tiny-math" (a TypeScript library with one failing test) from an in-memory tool
host and plays the mock agent's scenarios ([coding architecture › The mock agent](coding-architecture.md#the-mock-agent)).
With `CAPABILITIES.code.enabled` off, every code endpoint answers `unavailable`.

### Working trees and MCP credentials

The worktree routes (`machinesApi`) list, make, sync, push and wipe a project's working trees on any device; the
canonical repository is never one of them, a tree holding work answers `needs_choice` until a `mode` is given, and a
wipe for an offline device answers `queued`. The MCP credential routes (`mcpServersApi`) answer names and states only,
never a value. [Devices and credentials](architecture/devices-and-credentials.md) has the rules.

### Billing

Capability `billing` ([connect-billing](recipes/connect-billing.md): the flows, the provider and the backend
checklist with webhooks). The payment provider is the backend's; the app never sees card data.

- `Plan`: `id`, `name`, `description`, `highlights` (data), `price` (`{ month, year }` as `Money` — integer
  `amountMinor` and an ISO-4217 `currency` — or `null` for a free plan), `entitlements` (one boolean per
  `ENTITLEMENT_KEYS`), `limits` (per `METER_IDS`: `messages`, `tokens`, `storage` in bytes, `seats`; `null` =
  unlimited), `recommended`. `PlanCatalog.plans` is cheapest first.
- `Subscription`: `planId`, `status` (`active`, `trialing`, `past_due`, `canceled`), `interval` (`month`, `year`,
  `null` when free), `currentPeriodEnd`, `pendingChange` (a change at the period's end), `paymentMethod` (`brand`,
  `last4`, expiry; never a card number) or `null`.
- `Entitlements`: what the user may do now — `features` per entitlement key and `meters` (`used`, `limit`,
  `resetsAt` for monthly meters). The app gates and warns from it; the server enforces with `limit_reached`.
- `changePlan` answers `PlanChangeResult`: `{ status: 'changed' | 'scheduled', subscription }`, or
  `{ status: 'checkout', url }` (the provider's hosted checkout; it returns the user to `?checkout=success` or
  `?checkout=cancel`). `openBillingPortal` answers a short-lived customer-portal `url`.
- `Invoice`: `number` (data), `issuedAt`, `total` (`Money`), `status` (`paid`, `open`, `void`, `uncollectible`),
  `url` (the provider's hosted invoice) or `null`.
- Mock: Plus, paid monthly with a card, within every limit. A plan change applies at once and shows that plan's
  usage fixture (Free: messages spent, tokens past 80 %, storage nearly full); a paid plan without a card answers
  `checkout`. `getSubscription:empty` is a new account (Free, no card) and seeds the state; `getPlans:empty` offers
  no plans.

### Feature flags

Capability `flags.remote` ([add-a-feature-flag](recipes/add-a-feature-flag.md)). `GET /v1/flags` answers
`FlagValues`: `flags` (name → boolean, evaluated for the signed-in user and workspace) and `subject` (who it was
evaluated for). Unknown names are ignored by the app and missing ones keep their default from `config/flags.ts`.
The mock answers every default; `getFlags:empty` knows no flag.

### Help, feedback and release notes

Capability group `help` ([write-help-articles-and-changelog](recipes/write-help-articles-and-changelog.md):
the content formats, the CMS option and the backend checklist). `src/api/contract/help.ts`:

- **Articles** (`HELP_SOURCE.articles = 'remote'` in `config/help.ts`; the default `local` reads help/*.md and
  never calls these): `GET /v1/help/articles?locale=` answers `HelpIndex` — every article's metadata
  (`HelpArticleMeta`: `id` slug, `title`, `summary`, `category`, `keywords`, `features` (feature ids the "?" of
  their pages opens it for), `related` ids, `updated`, `order`), no bodies. `GET /v1/help/articles/:articleId`
  answers one `HelpArticleDocument` with its markdown `body` (`not_found` for an unknown id). The app falls back to
  its own files when either fails, so help works offline and while the CMS is down.
- **Feedback**: `POST /v1/feedback` takes `FeedbackRequest` — `category` (`bug`, `idea`, `praise`, `other`),
  `message` (1–5000 characters), `attachmentIds` (screenshots uploaded first through the upload protocol, at most 5)
  and `diagnostics` (null unless the person included them: app version, platform, OS, locale, the route id and up to
  20 recent errors, already scrubbed by the crash hook) — and answers a `FeedbackReceipt` (`id`, `receivedAt`).
- **Release notes** (`HELP_SOURCE.changelog = 'remote'`; the default reads CHANGELOG.md): `GET /v1/changelog?locale=`
  answers `Changelog.releases`, newest first: `version`, `date`, `sections` (`title`, `items`) and an optional
  `image` (`https:` URL, loaded through the media proxy, and its `alt`).
- **What's new in the account** (accounts phase 6; a build with people, `help.whatsNew` on):
  `GET /v1/settings/whats-new` answers the signed-in person's own `WhatsNewSettings` — `seenVersion` (the newest
  release whose notes they read) and `autoOpenedVersion` (the version What's new last opened for by itself), each
  null until recorded. `PATCH` takes either (`x.y.z`, at most 64 characters) and answers the whole record; each
  field keeps the newer of the held and the sent version, so it never moves backwards. The address names nobody: each
  person reads and writes only their own. The app falls back to the device's copy when it cannot read it.
- Mock: two sample CMS articles, release notes for 0.2.0 and 0.1.0, a receipt per feedback, a What's new record in
  memory (nothing recorded at start); `:empty` is a CMS with nothing in it.

### Display preferences

Capability `personalize.sync` ([accessibility-settings](recipes/accessibility-settings.md)). `GET
/v1/settings/display` answers the person's `DisplayPreferences`: `theme` (`default` or a selectable variant's id),
`motion` (`system`, `reduce`, `full`), `contrast` (`system`, `more`, `standard`), `textSize` (a step id of
`config/personalize.ts`), `font` (`brand`, `reading`), `underlineLinks`, `focusEmphasis`, and `updatedAt` (null:
never changed, the defaults). `PATCH` takes any subset and answers the full record. The device keeps a copy that
theme-boot applies before the first paint; at start the app takes the server's record when it is newer, and pushes
its own when the server has none. Unknown theme or text-size ids are the defaults (a theme a build no longer
offers). Mock: the defaults, saved; `:empty` a new account.

### Approvals

`src/api/contract/approval-requests.ts` (the record, shared by every feature) and `approvals.ts` (the endpoints;
version `APPROVAL_CONTRACT_VERSION`, carried as `v` on every record). Any source (an agent, a model, an automation,
a plugin, mail, the coding agent) asks before it acts with `createApproval`; the record lists in the center and,
with a `conversationId`, is also written into the reply as an `approval_request` part.

- **Record.** `tool`, `args` and `argsHash` (sha256 hex of `canonicalArgs(args)`: sorted keys, no spaces),
  `preview` (`{ kind, data }`; the kinds the library draws: `diff`, `command`, `email`, `calendar_event`,
  `http_request`, `payment`, `file_operation`, `form`, `plan`, `key_value`; an unknown kind falls back to key-value),
  `risk` (`low` / `medium` / `high` / `critical`, or your own), `actions` (`{ id, effect, scopes, requireComment,
confirm }`, server-defined buttons), optional `fields` (a JSON-schema subset: the arguments a person may edit),
  `mode` (`live` / `dry_run`), `assignee` (a user or a role), `expiresAt` + `expiryAction` (reject by default).
- **Lifecycle.** `pending` → `approved` / `rejected` / `expired` / `cancelled`; an approved live request then
  `running` → `done` / `failed`. A dry run stops at `approved` / `rejected`: it is never executed.
- **Deciding.** `respondToApproval` names the action and the `argsHash` the person saw (`conflict` if the arguments
  changed), the scope (`once`, or a grant: `tool` / `session` / `conversation`), `editedArgs` (validated against
  `fields`; the decision's `approvedArgsHash` then binds the edited arguments), a `comment` (required when the action
  says so) and a `payload`. The session that created a request cannot decide it (`forbidden`): an agent never
  approves itself. High and critical risk need a recent sign-in (`reauth_required`). `respondToApprovals` decides
  several at once; approving in bulk is for low risk only.
- **Person-only cards** (local mode, D.7). A card for a tool in `PERSON_ONLY_TOOLS` (`request_deploy`) that its filer
  marked `meta.personOnly` (the deploy desk's) is decided only by a request carrying the person's press key (the app's
  window, the signed-in LAN page): the launch token alone is `forbidden`, either way, and `respondToApprovals` never
  answers one. A code typed into such a card's `editedArgs.code` is kept out of the stored decision (it goes to the
  desk in memory). No trust policy, mode or grant answers one.
- **Executing.** `createApproval` answers an `executionToken` once (the server keeps only its hash).
  `claimApprovalExecution` with that token and the hash of the arguments it will run succeeds once, for an approved
  live request whose `approvedArgsHash` matches, and answers the approved arguments; `completeApprovalExecution`
  reports `done` or `failed`.
- **Hand-backs** (A2.42, `hand-backs.ts`). A command the agent was refused, or asks the person to run, is a
  `hand_back` part: the rule that refused it (`refusal`: the gate's rule id and its words), the exact command, and
  `argsHash` (sha-256 of the canonical `{command, cwd}`). `runHandBack` is the one-time approval of exactly that
  command and then the run, audited (`approval.requested` / `.executed` / `.completed`): a second Run, another
  command or another hash is `conflict` and runs nothing (a changed command needs a fresh hand-back). Copy is the
  client's own clipboard (the terminal writes OSC 52).
- **Trust policies.** `TrustPolicy` per subject (default, model, agent, assistant, automation, tool, plugin) and
  scope (org defaults, user overrides): `level` (`autonomous` / `ask_risky` / `ask_all` / `dry_run`), per-tool
  overrides, spend and rate caps, quiet hours. `evaluateTrustPolicy` answers `execute` / `ask` / `dry_run` and why
  (the pure engine is `evaluateTrust`, `approvals-policy.ts`; the coding permission modes map onto the levels:
  `PERMISSION_MODE_LEVELS`). Routing (`ApprovalRouting`): escalate after N minutes to a user or role, delegate while
  away, a default expiry, and whether low-risk notifications may carry a one-tap Approve.
- **Events.** Every change publishes `resource.changed` `approval:<id>` and `approvals`; a new request notifies its
  assignee (`kind: 'review'`, subject `{ kind: 'approval', id }`, deep link `approval/<id>`). Every request, decision
  and execution is an audit entry. A backend of your own:
  [connect-an-approvals-backend](recipes/connect-an-approvals-backend.md).
- **The engine.** `server/features/approvals/` implements all of it ([the engine](backend/README.md)).

## Pagination

Every collection uses cursor (keyset) pagination in **both directions**:

```ts
interface PageQuery {
  limit: number;
  before?: Cursor; // older items
  after?: Cursor; //  newer items
}
interface CursorPage<T> {
  data: T[];
  prevCursor: Cursor | null; // fetches OLDER items (null at the oldest end)
  nextCursor: Cursor | null; // fetches NEWER items (null at the newest end)
}
const MAX_PAGE_LIMIT = 100;
```

- **Order.** Each collection has one ascending order — messages by `position`; conversations and workspace items
  by `(updatedAt, id)`; files and the people directory by the reverse of their listing order (see [Files](#files))
  — and `data` is always in that order, oldest first, in both directions. A UI that lists newest first (the
  conversation sidebar) or top-down (Files, People) reverses each page for display.
- **No cursor** returns the **newest** `limit` items. `before` returns up to `limit` items immediately older than
  the cursor; `after` up to `limit` items immediately newer. `before` and `after` together are invalid.
- **Cursors are opaque gaps** between two adjacent items, expressed through a neighbour's sort key, never an
  offset. A page fetched later continues exactly where its neighbour ended even after items were appended, moved
  (a conversation's `updatedAt` changed) or replaced in place (regenerate keeps `position`), and either cursor
  works in either direction — which is what lets a client refetch a window of pages and get the same window.
- Both cursors are always present (`null` at the ends), so a client can refetch any window without collapsing it.
- **`limit`** above `MAX_PAGE_LIMIT` (100) is clamped by the server. A `limit` below 1, a malformed cursor or both
  cursors at once answer `validation`.

## Streaming (SSE)

`POST …/messages` (send), `POST …/messages/:messageId/regenerate` and `POST …/messages/:messageId/edit` answer
`text/event-stream`. Each event's
`data` is one JSON `StreamEvent`; the SSE `event` and `id` fields are not used. The parser follows the WHATWG
"interpreting an event stream" rules (any line ending, BOM, comments, multi-line `data`); chunk boundaries never
change the result.

```ts
type StreamEvent =
  | { type: 'message.accepted'; message: Message } // the persisted user message (send; edit: the edited copy)
  | { type: 'message.created'; message: Message } // the assistant reply exists (status 'streaming')
  | { type: 'message.delta'; messageId: Id; seq: number; delta: string }
  | { type: 'message.part'; messageId: Id; index: number; part: MessagePart } // parts[index] = part (not text)
  | { type: 'message.completed'; message: Message } // final content and status
  | { type: 'message.stopped'; message: Message } // stopped by a cancel; content so far
  | { type: 'message.error'; messageId: Id | null; error: ApiErrorBody }
  | { type: 'tool.request'; messageId: Id; call: CodeToolCall } // coding sessions only, see Code
  | { type: 'message.activity'; messageId: Id; activity: ReplyActivity | null }; // coding sessions, when asked
```

**Order:** `[message.accepted]` → `message.created` → (`message.delta` | `message.part`)\* → exactly one of `message.completed` |
`message.stopped` | `message.error`. The client enforces it and ends the stream with an error on any violation:

- `message.accepted` only for send and edit, at most once, before `message.created`;
- `message.created` once, for a message with role `assistant`;
- deltas only after `message.created`, only for that message id, with strictly increasing `seq`;
- parts (reasoning, tool calls and results, citations: coarse, never per token) only after `message.created`, only
  for that message id; `index` equal to the current length appends; a `thinking` part is unfinished until it carries
  `durationMs`. Reasoning grows in place: each model call's reasoning is ONE `thinking` part, sent again at the same
  index with its whole text so far (a line or so at a time), and a call after tool calls starts a new one. The terminal
  message carries the final `parts`, and the saved reply (`listMessages`, `listCodeSessionMessages`) the same thinking
  parts;
- `message.completed` / `message.stopped` only for the created message; `message.error` at any point before a
  terminal event (`messageId` null before the reply exists).

The terminal message carries the **authoritative content**; the client renders the final markdown from it and only
uses deltas for live progress. A stream that ends without a terminal event is `stream_interrupted`.

**Cancel:** once `message.created` has arrived, the client sends `POST …/messages/:messageId/cancel` and the server
ends the stream with `message.stopped`. Before that there is nothing to cancel on the server: the client aborts the
request, and the outcome is an `error` coded `cancelled` (the user's own stop, never shown as a failure). The user
message exists on the server only if `message.accepted` arrived first. A refused cancel ends the stream with the
refusal as its error.

**On the client** (`ApiClient.sendMessage` / `regenerateMessage`): lifecycle events reach `onEvent` in order, deltas
never do (they go from `api.worker` straight to `markdown.worker`; see
[architecture](architecture/threads-and-data.md#streams-and-the-delta-channel)), and the handle's `done` promise settles once with
`{ kind: 'completed' | 'stopped', message }` or `{ kind: 'error', error, partial }` — it never rejects.

## Errors

Every non-2xx response, and every stream failure, uses one envelope:

```ts
interface ApiError {
  error: {
    code: ApiErrorCode;
    message: string; // developer-facing, not localized, NEVER shown as UI copy
    retryable: boolean;
    requestId: string; // '' for failures detected on the client
  };
}
```

| `code`                | HTTP status (when the body has no envelope) | Meaning / when the client produces it                                                   |
| --------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------- |
| `network`             | —                                           | the request could not be made (offline, DNS, connection reset)                          |
| `timeout`             | 408, 504                                    | the server or a gateway timed out                                                       |
| `unauthorized`        | 401                                         | no or expired session                                                                   |
| `forbidden`           | 403                                         | authenticated but not allowed                                                           |
| `not_found`           | 404                                         | the conversation, message or item does not exist                                        |
| `conflict`            | 409                                         | e.g. a second stream in the same conversation, or a cancel for a finished stream        |
| `rate_limited`        | 429                                         | back off and retry                                                                      |
| `validation`          | 400, 422                                    | bad page query, blank content, regenerating a user message, unknown settings field      |
| `server`              | other 5xx                                   | server failure                                                                          |
| `unavailable`         | 503                                         | service unavailable; also a crashed or degraded `api.worker` on the client              |
| `stream_interrupted`  | —                                           | a stream ended without a terminal event, or its worker died mid-stream                  |
| `cancelled`           | —                                           | the caller aborted, or a stream was stopped before the reply existed                    |
| `unknown`             | other 4xx                                   | anything else, including a response that fails validation (issue paths only, no values) |
| `limit_reached`       | 402                                         | a plan's usage limit is spent (capability `billing`): upgrade, or wait for the reset    |
| `quota_exceeded`      | —                                           | a per-item quota is used up (an app's records or storage, `APP_QUOTAS`)                 |
| `reauth_required`     | — (sent with 403)                           | a sensitive action needs a fresh proof of identity first (capability group `security`)  |
| `signed_out`          | — (a relay's or gateway's bare answer)      | the server signed this window or page out: sign in again (`src/app/server-access`)      |
| `certificate_changed` | — (a relay's bare answer)                   | the server presented another certificate than the pinned one; nothing was sent          |
| `engine_unreachable`  | — (a relay's or gateway's bare answer)      | the engine (or the server a window works on) did not answer; retryable                  |
| `model_unavailable`   | — (a reply's `message.error`)               | the person's picked model could not answer and no other model did; pick another, Retry  |
| `session_in_terminal` | — (sent with 409)                           | the session is open in its terminal (terminal mode), its one writer: end that first     |
| `reply_running`       | — (sent with 409)                           | a reply still streams in the conversation: wait for it (the chat queues a send)         |
| `ssh_<problem>`       | — (sent with 409)                           | an SSH machine’s test failed on an add or a change (`SshMachineProblem`); nothing saved |

- A response that carries the envelope keeps its own `code`, `retryable` and `requestId`. A desktop window's relay
  and the LAN page's gateway answer a bare `{ "error": "<code>" }` instead (`server-sign-in-needed`,
  `password-required`, `server-certificate-changed`, `engine-unavailable`): the client reads those as the last three
  codes above (`src/api/worker/access-errors.ts`); the engine itself never sends them. Without either, the client
  derives `code` from the status and treats 5xx, `rate_limited` and `timeout` as retryable.
- The UI maps `code` to copy (`errors.code.<code>` in `src/copy/en/errors.ts`) and shows `requestId` in a collapsed
  "Details" disclosure. TanStack Query retries a failed request once, and only when `retryable` is true.
- A message whose stream failed keeps its partial content with `status: 'error'` and the `error` body.

## Mock variants and the mock grammar

`src/mocks/*.mock.ts` hold **all** mock data; `api.worker` holds none (a test enforces that its code contains only
protocol constants). The mock backend (`src/api/worker/mock-backend.ts`) serves that data the way a server would:
simulated latency (120 ms per request, 180 ms to accept a stream, 450 ms to the first token, about 60 tokens/s),
cursor pagination, in-memory mutations, paced and cancellable streams. Data is deterministic per seed and lives in
the worker's memory, so it resets on reload.

Every shape has typed variants (`src/mocks/types.ts`):

| Kind                                              | Variants                                                                                                                                                                               |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MockVariants<T>` (every GET)                     | `populated`, `empty`, `error` (an `ApiError`), `loading` (`delayMs`, also the `slow` delay)                                                                                            |
| `MockStreamVariants` (send, regenerate)           | `populated`, `empty` (created → completed, no deltas), `errorBeforeStart` (the POST fails), `errorMidStream` (some deltas, then `message.error`), `loading` (`firstTokenDelayMs`: 8 s) |
| `MockMutationVariants<Res>` (POST, PATCH, cancel) | `success`, `error`                                                                                                                                                                     |

Fixtures worth knowing: `/chat/conv-huge` (10,000 messages), `conv-welcome`, `conv-formatting` (tables, footnotes,
code, multilingual text), `conv-long-answer`, `conv-stopped`, `conv-failed`, `conv-empty`, plus 53 generated
conversations so the list pages. Settings `empty` is the server defaults. `{appName}` placeholders in mock text are
filled from the brand.

### `?mock=` grammar

In the dev server and the `--mode e2e` build (never in production builds) the URL query parameter `mock` selects a
scenario, a comma-separated list of tokens:

```text
mock      = token *( "," token )
token     = global-state / endpoint-override
global-state      = "populated" / "empty" / "error" / "loading"          ; applies to every endpoint
endpoint-override = endpointId ":" variant [ "@page" N ]                  ; N ≥ 1
variant   = "populated" / "empty" / "error" / "loading" / "slow" / "errorOnce"
          / "success" / "errorBeforeStart" / "errorMidStream" / "member"
```

Examples:

| URL                                                | Effect                                                                       |
| -------------------------------------------------- | ---------------------------------------------------------------------------- |
| `/files?mock=empty`                                | every endpoint answers with its `empty` variant                              |
| `/chat?mock=loading`                               | every query and mutation stays pending; replies wait 8 s for the first token |
| `/chat?settings&mock=getSettings:errorOnce`        | the first settings request fails, Retry then succeeds                        |
| `/chat/conv-huge?mock=listMessages:error@page3`    | the third page fetched for that thread fails                                 |
| `/chat?mock=sendMessage:errorMidStream`            | replies stream partially, then fail                                          |
| `/chat?mock=sendMessage:slow,updateSettings:error` | slow token stream; settings changes fail                                     |

Rules (`src/api/worker/mock-scenario.ts`):

- An endpoint override beats the global state. `@pageN` limits an override to the Nth request of that endpoint (for
  `listMessages`, the Nth page fetched for the same conversation); every other request falls back to the global
  state.
- `errorOnce` fails the first request that resolves to it and serves normally afterwards.
- `member` (accounts phase 5) is who the mock acts as: `getSession:member` is its member Alan, signed in and not one of
  this app's admins, with one machine assigned to him; the mock then answers as the engine does such a person (GET
  /v1/machines lists only his machine, the fleet board and who holds which machine are refused). Anywhere else it serves
  like `populated`.
- `empty` that applies to every request seeds that collection empty at start-up, so mutations (a first
  conversation, a first message) still appear afterwards.
- How a variant applies per endpoint kind:

  | Variant                                  | GET                               | POST / PATCH / cancel | Stream (send, regenerate)           |
  | ---------------------------------------- | --------------------------------- | --------------------- | ----------------------------------- |
  | `populated`, `success`                   | serve the data                    | succeed               | full reply                          |
  | `empty`                                  | `empty` variant                   | succeed               | created → completed, no text        |
  | `loading`                                | never resolves                    | never resolves        | 8 s to the first token              |
  | `slow`                                   | answers after the `loading` delay | answers after 1.6 s   | 4× slower tokens                    |
  | `error`, `errorOnce`, `errorBeforeStart` | fail                              | fail                  | the POST fails before any event     |
  | `errorMidStream`                         | fail                              | fail                  | partial reply, then `message.error` |

- Unknown tokens are ignored and logged (`mock.scenario.ignored`). While any scenario is active, TanStack Query does
  not retry, so error states surface deterministically.

The mock backend also enforces the contract's own rules — invalid page queries, blank content, unknown ids,
regenerating a user message, a second stream in the same conversation, cancelling a finished stream and unknown
settings fields all answer the matching error (`src/mocks/errors.ts`).

## Composed API: one fragment per feature

Each feature's API lives in its own files, one per layer; the central files only list the fragments, one line each
(explicit lists, no globs, so a generator can add and remove the lines):

| Layer             | The feature's file                 | Exports                                                                         | Listed in (one import + one line)                                                               |
| ----------------- | ---------------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Contract + client | `src/api/contract/<feature>.ts`    | types, `<feature>Api = defineApi({ endpoints, client })`                        | `src/api/contract/endpoints.ts` (`FEATURE_APIS`), and `export *` in `src/api/contract/index.ts` |
| HTTP (zod)        | `src/api/worker/http/<feature>.ts` | schemas, `<feature>Http` (one route per request endpoint)                       | `HTTP_FRAGMENTS` in `src/api/worker/http/routes.ts`                                             |
| Mock behaviour    | `src/api/worker/mock/<feature>.ts` | `create<Feature>Mock(mock)` (one handler per endpoint), `<feature>MockFragment` | `MOCK_FRAGMENTS` in `src/api/worker/mock/fragments.ts`                                          |
| Mock data         | `src/mocks/<feature>.mock.ts`      | the variants per endpoint (`MockVariants`, …)                                   | `createMockDataset` in `src/mocks/index.ts` (the boot path's: `src/mocks/core.ts`)              |

Everything else is derived from `FEATURE_APIS`: the endpoint table and ids (and so the `?mock=` grammar), the
api.worker RPC methods (`src/api/protocol.ts`, `src/api/worker/handlers.ts`), and the `ApiClient` type
(`src/api/client.ts`). The compiler checks the HTTP and mock tables are complete (`HttpRoutesFor<typeof
featureApi>`, `MockFeature<typeof featureApi>`, the dataset's `satisfies Record<EndpointId, …>`);
`tests/unit/api/composition.test.ts` checks ids and client methods are unique and every endpoint is served;
`tests/unit/api/schemas.test.ts` validates every endpoint's mock variants with its route schema.

**Fragments load on demand.** The two fragment tables (`src/api/worker/fragments.ts`) route each endpoint to its
feature's fragment by the feature's contract API, so a table cannot send an endpoint to the wrong feature. Each
entry is one line:

- `boot(chatApi, createChatMock)` / `boot(chatApi, chatHttp)`: the **boot path**, bundled with api.worker's start-up
  code: the shell's and the chat's features (what the first screen of the default tab calls). Their variants are in
  `src/mocks/core.ts`. Both tables list the same core features (`tests/unit/api/fragments.test.ts`).
- `onDemand(financeApi, async () => (await import('./finance.ts')).financeMockFragment)` (the HTTP table:
  `.financeHttp`): every other feature, loaded the first time one of its endpoints is called. On the web the module
  is a worker chunk of its own (`worker-chunk-*.js`); the desktop app's workers are single files (WebView2), so there
  it is inlined and evaluated then. A mock fragment brings its variants with it (`MockFragment.data`, merged into
  `mock.data.endpoints`), may name fragments whose state it uses (`needs: [agentsApi]`) and lend state of its own
  (`provides`: `mock.apps`, `mock.documents`, `mock.images`, `mock.agents`, `mock.code`). A handler that reads another
  fragment's state only sometimes awaits `mock.need(appsApi)` first (moderation's report of an app). A failed load
  answers `unavailable` (retryable) and is tried again by the next request.

A production build carries only the backend its `__API_MODE__` names (api.worker): a mock build ships no zod and no
schemas, an http build no mock data. `pnpm new:feature` adds both tables' lazy lines; `pnpm feature:remove` takes
them out.

**Add an endpoint** with `pnpm new:endpoint <feature> <name> --method GET|POST|PATCH|DELETE --path /v1/...`: it
writes every step below with placeholder `<Name>Result` / `<Name>Request` types (and their schemas, mock handler and
variants, type-equality test and table row) at the files' `// @gen:<name>` anchors; then replace the TODOs. By hand
(example: a made-up feature `things` gets `PATCH /v1/things/:thingId` to rename a thing):

1. `src/api/contract/things.ts`: the request type (`ThingPatch`), a row in `thingsApi.endpoints` —
   `updateThing: endpoint.patch('/v1/things/:thingId').body<ThingPatch>().returns<Thing>()` — and a client method —
   `updateThing: (thingId: Id, patch: ThingPatch, options?: RequestOptions) =>
request('updateThing', { path: { thingId }, body: patch }, options)`.
2. `src/api/worker/http/things.ts`: `updateThing: thingSchema` in `thingsHttp` (and a patch schema plus its
   type-equality line in `tests/unit/features/things/schemas.test.ts`).
3. `src/api/worker/mock/things.ts`: an `updateThing` handler (`mock.mutation('updateThing', …)`).
4. `src/mocks/things.mock.ts`: `updateThing: { success, error }` in `createThingsMocks`.
5. This page: a row in the endpoint table.

No central file changes: the fragment tables route by the feature's contract API, so the new endpoint loads with its
feature's fragment. The feature calls `api.updateThing(id, patch)`.

**Remove a feature's API**: `pnpm feature:remove <id>` removes it with the rest of the feature. By hand (a feature
`<id>`): delete `src/api/contract/<id>.ts`,
`src/api/worker/http/<id>.ts`, `src/api/worker/mock/<id>.ts` and `src/mocks/<id>.mock.ts`, then the one
import and one line in each of `src/api/contract/endpoints.ts`, `src/api/contract/index.ts`,
`src/api/worker/http/routes.ts`, `src/api/worker/mock/fragments.ts` and `src/mocks/index.ts` (plus the feature's
tests and its rows on this page). The compiler then points at any code still calling one of its endpoints.

## How a real backend connects

A checklist for switching `API_MODE` to `'http'` (`config/app.config.ts`):

1. **Base URL and CSP.** Set `API_BASE_URL` and add its origin to `API_ORIGINS` (the `connect-src` allowlist, which
   also covers the WebSocket: `https://api.example.com` allows `wss://api.example.com`). Web builds should prefer a
   same-origin reverse proxy for `/v1/*` (then `'self'` suffices). Never put API keys in the bundle.
2. **Contract.** Serve the endpoints above with these shapes; `pnpm test` validates the mock data against the same
   zod schemas the client uses, so the mocks are the fixtures to compare a server's answers with. Errors use the
   envelope in [Errors](#errors); send `x-request-id`.
3. **Auth.** There is no sign-in (L.11) and no token pair (L.13): accept the per-launch token as
   `Authorization: Bearer` on every request and in the realtime `hello`, answer 401 without it or with a wrong one,
   and answer `GET /v1/auth/session` for the one local person (docs/architecture/local-mode.md › The guard). There
   is no `/v1/auth/refresh`.
4. **Streaming (SSE).** `POST …/messages` and `…/regenerate` answer `text/event-stream` with the event order in
   [Streaming](#streaming-sse); disable proxy buffering for those routes (e.g. `X-Accel-Buffering: no`) and keep
   the connection open until the terminal event; implement `…/cancel`.
5. **WebSocket.** Upgrade `GET /v1/realtime`; expect `hello` (validate the token — close with 4401 when it is
   refused), answer `ready`, number every event with an opaque, increasing `cursor`, replay from a resume cursor or
   answer `resync`, answer every `ping` with `pong` within 10 s. Proxies must allow upgrades and idle timeouts above
   the 25 s heartbeat.
6. **Uploads.** Implement the three upload steps and `DELETE`; choose `chunkSizeBytes` (e.g. 1–8 MiB), enforce
   size and type limits at create time (answer `validation`), expire abandoned uploads. Serve the stored files
   through the media proxy (`GET /v1/media/proxy?url=…`, raster images only).
7. **Service status.** Serve `GET /v1/status` ([Service status](#service-status)); raise `minClientVersion` per
   platform only after the new version is installable there.
8. **Verify.** Run `pnpm check:backend --url <engine> --token … --writes`: the conformance kit checks
   every endpoint's shape, the envelopes, the cursors, the stream grammar, the WebSocket frames, the launch token and uploads
   with the app's own client ([verify-your-backend](recipes/verify-your-backend.md)). Then run the app with
   `API_MODE = 'http'` against the staging server; `window.__app.requestLog()` (dev/e2e
   builds) lists every request with its outcome, and the CSP violation log (`window.__app.cspViolations()`) must stay
   empty.

## OpenAPI export

`pnpm contract:openapi` writes this contract as OpenAPI 3.1 to [openapi.json](openapi.json), from the endpoint
table, the contract files and the zod schemas (`scripts/contract-openapi.ts`); `pnpm check:static` fails while the
file is stale. Hand it to a backend team or a client generator. Every `<name>Schema` exported by an HTTP fragment
is a component; a request body without a schema is named by its TypeScript type (`x-ts-type`). Two protocols do not
fit OpenAPI and are described as extensions, with this page as the reference:

- **SSE** (`sendMessage`, `regenerateMessage`): the `text/event-stream` answer carries `x-sse-data`, the schema of
  each event's `data` (`StreamEvent`). Order and cancel rules: [Streaming](#streaming-sse).
- **WebSocket** (`realtime`): the operation answers `101` and carries `x-websocket`: the server frames
  (`RealtimeServerFrame`), the client frames (`RealtimeClientFrame`, by type name), the heartbeat and close code 4401. Protocol: [Realtime](#realtime).
