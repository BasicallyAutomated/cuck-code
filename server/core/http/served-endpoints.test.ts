/**
 * Every contract endpoint the shipped app calls is one the engine serves (the shakeout of 2026-11-19: Use memory,
 * Personalization, Lab › Knowledge, Runs, Billing… all answered 404 "No route" because the template's UI was backed by
 * the mock worker only). An endpoint the engine does not register must be one no app code calls, or one whose screen
 * a capability switch or a workbench placement turns off (UNSERVED below, each with its switch and why).
 *
 * "Called" is read from the source: `.<endpointId>(` anywhere under src/ but the API layer (src/api) and the mocks
 * (src/mocks). The negative control turns a switch of the table back on and expects the check to name its endpoints.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { FEATURES } from '../../../config/features.ts';
import { WORKBENCH } from '../../../config/workbench.ts';
import { ENDPOINT_IDS, type EndpointId } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');

interface Unserved {
  /** The switch (or placement) that keeps the app from calling these, read now. */
  readonly off: boolean;
  readonly endpoints: readonly EndpointId[];
  readonly why: string;
}

/** A module's placement by its id, `'off'` when this build has no such module (its feature was removed). */
const placement = (bench: typeof WORKBENCH, id: string): string =>
  (bench as Readonly<Partial<Record<string, string>>>)[id] ?? 'off';

/** The named endpoints this build's contract still has (a removed feature takes its own). */
const contractEndpoints = (ids: readonly string[]): readonly EndpointId[] =>
  ENDPOINT_IDS.filter((id) => ids.includes(id));

const UNSERVED = (caps = CAPABILITIES, bench = WORKBENCH): readonly Unserved[] => [
  {
    off: !caps.agents.runs,
    endpoints: ['listAgentRuns', 'getAgentRun', 'startAgentRun', 'cancelAgentRun'],
    why: 'background agent runs: code sessions are the engine’s runs',
  },
  {
    off: !caps.agents.prompts && !caps.chat.promptInsert,
    endpoints: ['listPrompts', 'createPrompt', 'updatePrompt', 'deletePrompt'],
    why: 'the prompt library was never built on the engine',
  },
  {
    off: !caps.agents.connectors,
    endpoints: [
      'listConnectors',
      'getConnector',
      'createConnector',
      'updateConnector',
      'deleteConnector',
      'authorizeConnector',
      'refreshConnector',
    ],
    why: 'outside MCP servers are Settings › MCP servers (/v1/mcp-servers)',
  },
  {
    off: !caps.agents.tools,
    endpoints: ['listTools', 'setToolPermission'],
    why: 'the tool library and Approvals and trust replace the template’s tool registry',
  },
  {
    off: !caps.agents.spaces,
    endpoints: [
      'listSpaces',
      'getSpace',
      'createSpace',
      'updateSpace',
      'deleteSpace',
      'addSpaceFile',
      'removeSpaceFile',
      'listSpaceConversations',
    ],
    why: 'spaces were never built on the engine (code projects are the context)',
  },
  { off: !caps.agents.import, endpoints: ['importConversations'], why: 'conversation import was never built' },
  {
    off: !caps.billing.enabled,
    endpoints: ['getPlans', 'getSubscription', 'getEntitlements', 'changePlan', 'openBillingPortal', 'listInvoices'],
    why: 'billing’s server side left with the hosted build (d57a1806)',
  },
  {
    off: !caps.moderation.report && !caps.moderation.blockMute,
    endpoints: [
      'createReport',
      'listMyReports',
      'listBlockedPeople',
      'blockPerson',
      'unblockPerson',
      'listMutes',
      'createMute',
      'deleteMute',
    ],
    why: 'moderation’s server side left with the hosted build (d57a1806); one person has no one to block',
  },
  {
    off: !caps.sharing.conversations,
    endpoints: [
      'getConversationShare',
      'shareConversation',
      'unshareConversation',
      'getSharedConversation',
      'continueSharedConversation',
    ],
    why: 'conversation sharing was never built on the engine',
  },
  {
    off: !caps.media.voiceMode,
    endpoints: ['listVoices', 'startVoiceSession', 'endVoiceSession'],
    why: 'voice was never built',
  },
  {
    off: !caps.media.calls,
    endpoints: ['startCall', 'getCall', 'answerCall', 'declineCall', 'leaveCall', 'updateCallMedia'],
    why: 'calls were never built',
  },
  {
    off: !caps.media.videoPlayback,
    endpoints: ['fetchAttachmentMedia', 'fetchCaptions'],
    why: 'in-place playback was never built on the engine; an audio or video file opens by its signed link',
  },
  { off: !caps.messaging.voiceNotes, endpoints: ['fetchAudio'], why: 'voice messages were never built' },
  // Reached only from reply parts the engine never streams (`image_generation`, `app`) or from tabs this build does
  // not ship (Images, Apps): the calls are in the source but no person can make them. The canvas's documents are
  // served (server/features/documents).
  {
    off: !FEATURES.includes('images' as never),
    endpoints: [
      'listImageGenerations',
      'listImages',
      'getImageGeneration',
      'generateImages',
      'selectImage',
      'editImage',
      'deleteImage',
      'getImageContent',
    ],
    why: 'image cards open from `image_generation` parts, which the engine never streams; no Images tab ships',
  },
  {
    off: !caps.apps.code && !FEATURES.includes('apps' as never),
    endpoints: [
      'getApp',
      'listAppRecords',
      'createAppRecord',
      'deleteAppRecord',
      'clearAppCollection',
      'getAppStorage',
      'setAppStorageItem',
      'askAppAssistant',
      'proxyAppFetch',
    ],
    why: 'app cards open from `app` parts, which the engine never streams; no Apps tab ships (apps’ server left in d57a1806)',
  },
  // Read by name: `pnpm feature:remove lab` takes these placements and endpoints out of the build.
  {
    off: ['evals', 'experiments', 'traces'].every((id) => placement(bench, id) === 'off'),
    endpoints: contractEndpoints(['getLab', 'runLabSuite', 'updateLabExperiment']),
    why: 'the template’s Lab suites; the engine’s evaluations are Models › Routing ladder',
  },
];

/** Files under `dir` (recursively) with a script extension. */
function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sources(full));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

const APP_CODE = sources(path.join(ROOT, 'src'))
  .filter((file) => !file.includes(`${path.sep}src${path.sep}api${path.sep}`))
  .filter((file) => !file.includes(`${path.sep}src${path.sep}mocks${path.sep}`))
  .map((file) => ({ file: path.relative(ROOT, file), text: readFileSync(file, 'utf8') }));

/** The app files that call `endpoint` (`.endpoint(` in their source). */
const callersOf = (endpoint: string): string[] =>
  APP_CODE.filter((source) => new RegExp(`\\.${endpoint}\\(`).test(source.text)).map((source) => source.file);

/** Each unserved endpoint the app calls with no switch keeping it off: what is broken for a person. */
function problems(served: ReadonlySet<string>, table: readonly Unserved[]): string[] {
  const out: string[] = [];
  for (const endpoint of ENDPOINT_IDS) {
    if (served.has(endpoint)) continue;
    const callers = callersOf(endpoint);
    if (callers.length === 0) continue;
    const entry = table.find((row) => row.endpoints.includes(endpoint));
    if (entry?.off === true) continue;
    out.push(
      `${endpoint} (called in ${callers.join(', ')}) is not served${entry === undefined ? '' : ` and its switch is on: ${entry.why}`}`,
    );
  }
  return out;
}

describe('the engine serves what the app calls', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => t.close());

  it('every endpoint the shipped app calls is registered, or switched off with a reason', () => {
    expect(problems(new Set(t.built.endpoints), UNSERVED())).toEqual([]);
  });

  it('the memory, personalization, chat context and knowledge endpoints are served (shakeout items 2, 4–6)', () => {
    const served = new Set<string>(t.built.endpoints);
    for (const endpoint of [
      'getPersonalization',
      'updatePersonalization',
      'getConversationContext',
      'updateConversationContext',
      'listKnowledgeBases',
      'getKnowledgeBase',
      'createKnowledgeBase',
      'deleteKnowledgeBase',
      'addKnowledgeDocument',
      'removeKnowledgeDocument',
      'listSharedMemories',
    ]) {
      expect(served.has(endpoint), endpoint).toBe(true);
    }
  });

  it('the canvas’s documents and custom assistants are served (engine-documents-assistants)', () => {
    const served = new Set<string>(t.built.endpoints);
    for (const endpoint of [
      'listDocuments',
      'getDocument',
      'createDocument',
      'updateDocument',
      'deleteDocument',
      'getDocumentVersion',
      'listDocumentVersions',
      'listAssistants',
      'createAssistant',
      'updateAssistant',
      'deleteAssistant',
    ]) {
      expect(served.has(endpoint), endpoint).toBe(true);
    }
  });

  it('a switch turned back on is reported (the negative control)', () => {
    const on = { ...CAPABILITIES, billing: { ...CAPABILITIES.billing, enabled: true } };
    const found = problems(new Set(t.built.endpoints), UNSERVED(on));
    expect(found.some((line) => line.startsWith('getEntitlements'))).toBe(true);
  });
});
