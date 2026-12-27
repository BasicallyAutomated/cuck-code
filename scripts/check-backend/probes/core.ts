/** Probes for core endpoints (service status, media, chat, settings, notifications, storage limits). */
import { idOf, type Probes } from './types.ts';

export const coreProbes: Probes = {
  getServiceStatus: { query: () => ({ platform: 'web', version: '0.0.0' }) },
  // A required filter: which subjects (the server's own storage limits, L.11).
  listStorageLimits: { query: () => ({ kind: 'org' }) },
  proxyMedia: { skip: 'binary: needs a remote image URL that the data names (the app’s media tests cover it)' },
  fetchAudio: { skip: 'binary: needs an uploaded voice message (the app’s voice-note tests cover it)' },
  proxyModel: { skip: 'binary: needs a remote glTF URL that the data names (the app’s 3D tests cover it)' },
  createConversation: {
    write: {
      body: () => ({ title: 'Conformance kit' }),
      cleanup: { endpoint: 'deleteConversation', path: (result) => ({ conversationId: idOf(result) }) },
    },
  },
  updateSettings: { write: { body: () => ({}) } },
  markNotificationsRead: { write: { body: () => ({ ids: [] }) } },
};
