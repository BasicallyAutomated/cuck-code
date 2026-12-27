/**
 * The coding workspace's switches (config/capabilities.ts › code), read in one place for the app: the Code tab
 * (src/features/code) and anything else that starts agent sessions or shows terminals, git, tests or diagnostics asks this,
 * never CAPABILITIES directly, so the toolsets a session gets always match what the UI shows.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { CodeToolHostKind, CodeToolset, StartCodeSessionRequest } from '../../api/contract/index.ts';
import type { PlatformKind } from '../../platform/types.ts';

export interface CodeWorkspaceSwitches {
  readonly enabled: boolean;
  /** Local mode can be offered: the switch is on and this is the desktop app. */
  readonly localMode: boolean;
  readonly terminal: boolean;
  readonly git: boolean;
  readonly tests: boolean;
  readonly languageServer: boolean;
  /** The toolsets a new agent session asks for (files always; the rest by their switches). */
  readonly toolsets: readonly CodeToolset[];
}

const ENABLED: boolean = CAPABILITIES.code.enabled;
/** Dev/e2e builds: `?localMode` offers local mode for that page load (the native e2e specs; the switch is off). */
export const LOCAL_MODE_PARAM = 'localMode';

/** Whether this page load asked for local mode with `?localMode` (only read in dev/e2e builds). */
export function localModeRequested(
  search: string = typeof window === 'undefined' ? '' : window.location.search,
): boolean {
  return new URLSearchParams(search).has(LOCAL_MODE_PARAM);
}

function localModeWanted(): boolean {
  return CAPABILITIES.code.localMode || (__DEV_SURFACES__ && localModeRequested());
}
const TERMINAL: boolean = CAPABILITIES.code.terminal;
const GIT: boolean = CAPABILITIES.code.git;
const TESTS: boolean = CAPABILITIES.code.tests;
const LANGUAGE_SERVER: boolean = CAPABILITIES.code.languageServer;

/** `values` is the test seam (defaults to the build's switches). */
export function codeWorkspaceSwitches(
  platform: PlatformKind,
  values: Omit<CodeWorkspaceSwitches, 'toolsets'> = {
    enabled: ENABLED,
    localMode: localModeWanted(),
    terminal: TERMINAL,
    git: GIT,
    tests: TESTS,
    languageServer: LANGUAGE_SERVER,
  },
): CodeWorkspaceSwitches {
  const on = values.enabled;
  const wanted: readonly (readonly [CodeToolset, boolean])[] = [
    ['files', true],
    ['commands', values.terminal],
    ['git', values.git],
    ['tests', values.tests],
  ];
  const toolsets = on ? wanted.flatMap(([toolset, wantedOn]) => (wantedOn ? [toolset] : [])) : [];
  return {
    enabled: on,
    localMode: on && values.localMode && platform === 'tauri',
    terminal: on && values.terminal,
    git: on && values.git,
    tests: on && values.tests,
    languageServer: on && values.languageServer,
    toolsets,
  };
}

/** The request that starts an agent session under these switches (`local`: on the user's granted folder). */
export function startSessionRequest(
  switches: CodeWorkspaceSwitches,
  options: { readonly local?: boolean; readonly title?: string } = {},
): StartCodeSessionRequest {
  const toolHost: CodeToolHostKind = options.local === true && switches.localMode ? 'client' : 'server';
  return { toolHost, toolsets: switches.toolsets, ...(options.title === undefined ? {} : { title: options.title }) };
}
