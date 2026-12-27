/**
 * Desktop local mode's engine (`Platform.localEngine`) over the `local_engine` command of src-tauri/src/engine.rs
 * (granted to the main window by src-tauri/capabilities/local-mode.json, desktop only). Loaded on first use.
 */
import { invoke } from '@tauri-apps/api/core';
import { PERSON_PRESS_KEY } from '../../api/worker/local-engine.ts';
import type { LanPatch, LanStatus, LocalEngineEndpoint } from '../types.ts';

const ERROR_CODES = ['not-enabled', 'engine-missing', 'engine-unavailable'] as const;

interface EnginePayload {
  readonly port: number;
  readonly token: string;
  /** The window's press key (src-tauri/src/engine.rs `parse_press`); absent on an engine another launcher holds. */
  readonly press?: unknown;
}

function isPayload(value: unknown): value is EnginePayload {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record['port'] === 'number' && typeof record['token'] === 'string';
}

export async function localEngineEndpoint(): Promise<LocalEngineEndpoint> {
  let payload: unknown;
  try {
    payload = await invoke<unknown>('local_engine');
  } catch (reason) {
    throw new Error(ERROR_CODES.find((known) => known === reason) ?? 'engine-unavailable', { cause: reason });
  }
  if (!isPayload(payload)) throw new Error('engine-unavailable');
  const base = { baseUrl: `http://127.0.0.1:${String(payload.port)}`, token: payload.token };
  return typeof payload.press === 'string' && PERSON_PRESS_KEY.test(payload.press)
    ? { ...base, press: payload.press }
    : base;
}

/** The LAN page's control route on the engine (GET reads, PUT changes), with the launch token only this app holds. */
export async function lanControl(patch?: LanPatch): Promise<LanStatus> {
  const endpoint = await localEngineEndpoint();
  const response = await fetch(`${endpoint.baseUrl}/v1/lan`, {
    method: patch === undefined ? 'GET' : 'PUT',
    headers: {
      authorization: `Bearer ${endpoint.token}`,
      ...(patch === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(patch === undefined ? {} : { body: JSON.stringify(patch) }),
  });
  if (!response.ok) throw new Error(`lan-${String(response.status)}`);
  return (await response.json()) as LanStatus;
}
