/**
 * Protocol 1.3's frames and reports (W3, lane cc27): each one a peer may send parses back to itself, an unknown field
 * or a malformed value is refused with `protocol_error`, and the person-away rule reads the report it is given.
 */
import { describe, expect, it } from 'vitest';
import {
  FRAMES_ADDED_IN_1_3,
  isAway,
  isWorkerFrame13Type,
  parseCapabilityReport,
  parseIdleReport,
  parseWorkerFrame13,
  peerHasMinor,
  TOOL_PROTOCOL_VERSION,
  ToolFailure,
  XFER_FRAMES,
  TTY_DATA_MAX,
  WORKER_FRAMES_1_3,
  type CapabilityReport,
  type IdleReport,
  type WorkerFrame13,
} from '../src/protocol/index.ts';

const SHA = 'a'.repeat(64);
const COMMIT = 'b'.repeat(40);

const SAMPLES: Readonly<Record<WorkerFrame13['type'], WorkerFrame13>> = {
  'screen.capture': { type: 'screen.capture', s: 's1', id: 'c1', display: 0, maxEdge: 1280, format: 'jpeg' },
  'screen.capture.result': {
    type: 'screen.capture.result',
    s: 's1',
    id: 'c1',
    ok: true,
    mediaType: 'image/jpeg',
    width: 1280,
    height: 720,
    bytes: 50_000,
    sha256: SHA,
    capturedAt: 1_700_000_000_000,
  },
  'lane.clone': {
    type: 'lane.clone',
    s: 's1',
    id: 't1',
    laneId: 'lane-1',
    path: '/v1/machines/transfers/t1',
    token: 'one-use',
    branch: 'lane/one',
    folder: 'lane-one',
    base: COMMIT,
    head: COMMIT,
    size: 4096,
    sha256: SHA,
  },
  'lane.push': {
    type: 'lane.push',
    s: 's1',
    id: 't2',
    laneId: 'lane-1',
    path: '/v1/machines/transfers/t2',
    token: 'one-use',
    branch: 'lane/one',
    base: COMMIT,
    maxBytes: 1_048_576,
  },
  'lane.result': {
    type: 'lane.result',
    s: 's1',
    id: 't2',
    laneId: 'lane-1',
    op: 'push',
    ok: true,
    head: COMMIT,
    size: 0,
  },
  'port.open': { type: 'port.open', s: 's1', id: 'p1', port: 9100 },
  'port.data': { type: 'port.data', s: 's1', id: 'p1', data: 'aGVsbG8=' },
  'port.end': { type: 'port.end', s: 's1', id: 'p1', error: 'cc-forward: ECONNREFUSED' },
  'tty.open': { type: 'tty.open', s: 's1', id: 't1', cols: 120, rows: 40, cwd: 'src/app', from: 4096 },
  'tty.input': { type: 'tty.input', s: 's1', id: 't1', data: 'echo hi\r' },
  'tty.resize': { type: 'tty.resize', s: 's1', id: 't1', cols: 100, rows: 30 },
  'tty.output': { type: 'tty.output', s: 's1', id: 't1', offset: 4096, data: '\u001b[32mok\u001b[0m\r\n', reset: true },
  'tty.exit': { type: 'tty.exit', s: 's1', id: 't1', exitCode: null, offset: 8192 },
};

const refused = (value: unknown): string => {
  try {
    parseWorkerFrame13(value);
  } catch (error) {
    if (error instanceof ToolFailure) return error.error.code;
    throw error;
  }
  return 'accepted';
};

describe('protocol 1.3 frames', () => {
  it('is version 1.3, and names each frame once with its sender', () => {
    // 1.3 or a later minor (1.4 added only tools: A5.4).
    expect(TOOL_PROTOCOL_VERSION.major).toBe(1);
    expect(TOOL_PROTOCOL_VERSION.minor).toBeGreaterThanOrEqual(3);
    // Transfer in frames (L.20) is negotiated with them, its own module (../src/protocol/worker-xfer.ts).
    expect([...FRAMES_ADDED_IN_1_3].sort()).toEqual([...Object.keys(WORKER_FRAMES_1_3), ...XFER_FRAMES].sort());
    expect(Object.keys(SAMPLES).sort()).toEqual(Object.keys(WORKER_FRAMES_1_3).sort());
    expect(isWorkerFrame13Type('transfer')).toBe(false);
    expect(peerHasMinor('1.2', 3)).toBe(false);
    expect(peerHasMinor('1.3', 3)).toBe(true);
  });

  it('round-trips every frame through JSON and its check', () => {
    for (const sample of Object.values(SAMPLES)) {
      expect(parseWorkerFrame13(JSON.parse(JSON.stringify(sample)))).toEqual(sample);
    }
    const refusal = { type: 'screen.capture.result', s: 's1', id: 'c1', ok: false, reason: 'locked', error: 'locked' };
    expect(parseWorkerFrame13(refusal)).toEqual(refusal);
    const failed = { type: 'lane.result', s: 's1', id: 't1', laneId: 'l', op: 'clone', ok: false, error: 'disk full' };
    expect(parseWorkerFrame13(failed)).toEqual(failed);
    expect(parseWorkerFrame13({ type: 'screen.capture', s: 's1', id: 'c2' })).toEqual({
      type: 'screen.capture',
      s: 's1',
      id: 'c2',
    });
  });

  it('refuses unknown fields, bad values and frames that are not 1.3', () => {
    expect(refused({ ...SAMPLES['screen.capture'], extra: 1 })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['screen.capture'], format: 'gif' })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['lane.clone'], folder: '../escape' })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['lane.clone'], path: 'https://elsewhere/x' })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['lane.push'], base: 'main' })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['screen.capture.result'], ok: false })).toBe('protocol_error');
    expect(refused({ type: 'transfer', s: 's1', id: 'x' })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['port.open'], port: 80 })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['port.open'], id: '../x' })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['port.data'], data: 'not base64!' })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['port.data'], data: 'A'.repeat(50_000) })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['port.end'], host: '10.0.0.1' })).toBe('protocol_error');
    expect(parseWorkerFrame13({ type: 'port.data', s: 's1', id: 'p1', data: '' })).toMatchObject({ data: '' });
    expect(parseWorkerFrame13({ type: 'port.end', s: 's1', id: 'p1' })).toEqual({
      type: 'port.end',
      s: 's1',
      id: 'p1',
    });
    expect(refused(null)).toBe('protocol_error');
  });

  it('checks the terminal frames (A3.6): sizes, offsets, a folder inside the session, bounded text', () => {
    expect(refused({ ...SAMPLES['tty.open'], cols: 0 })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['tty.open'], rows: 5000 })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['tty.open'], cwd: '/etc' })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['tty.open'], cwd: 'src/../../up' })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['tty.open'], cwd: '..' })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['tty.open'], from: -1 })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['tty.open'], shell: '/bin/bash' })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['tty.open'], id: '../x' })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['tty.input'], data: 'k'.repeat(TTY_DATA_MAX + 1) })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['tty.output'], offset: 1.5 })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['tty.output'], reset: false })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['tty.exit'], exitCode: 'zero' })).toBe('protocol_error');
    expect(refused({ ...SAMPLES['tty.resize'], cols: 80 })).toBe('accepted');
    // A fresh open (no folder, no `from`), an empty output (the shell runs), a refusal, a hub's close.
    for (const frame of [
      { type: 'tty.open', s: 's1', id: 't2', cols: 80, rows: 24 },
      { type: 'tty.output', s: 's1', id: 't2', offset: 0, data: '' },
      { type: 'tty.exit', s: 's1', id: 't2', error: 'this worker runs no terminals' },
      { type: 'tty.exit', s: 's1', id: 't2' },
      { type: 'tty.exit', s: 's1', id: 't2', exitCode: 3, offset: 12 },
    ])
      expect(parseWorkerFrame13(frame)).toEqual(frame);
  });
});

describe('protocol 1.3 reports', () => {
  const idle: IdleReport = { inputIdleSeconds: 1200, screenLocked: null, outsideHours: false, sampledAt: 5 };
  const caps: CapabilityReport = {
    os: 'windows',
    osVersion: '10.0.26100',
    arch: 'x86_64',
    cpu: { cores: 32, model: 'AMD Ryzen' },
    memoryBytes: 68_719_476_736,
    gpus: [{ vendor: 'nvidia', name: 'RTX 3090', vramBytes: 25_769_803_776 }],
  };

  it('round-trip, and refuse what they do not know', () => {
    expect(parseIdleReport(JSON.parse(JSON.stringify(idle)))).toEqual(idle);
    expect(parseCapabilityReport(JSON.parse(JSON.stringify(caps)))).toEqual(caps);
    expect(parseIdleReport({ ...idle, mood: 'away' })).toBeNull();
    expect(parseIdleReport({ ...idle, inputIdleSeconds: -1 })).toBeNull();
    expect(parseCapabilityReport({ ...caps, cpu: { cores: 0, model: null } })).toBeNull();
    expect(parseCapabilityReport({ ...caps, gpus: [{ vendor: 'matrox', name: 'G200', vramBytes: null }] })).toBeNull();
  });

  it('away: any one known signal is enough, and an unknown report is never away', () => {
    expect(isAway(idle, 600)).toBe(true);
    expect(isAway({ ...idle, inputIdleSeconds: 30 }, 600)).toBe(false);
    expect(isAway({ ...idle, inputIdleSeconds: 30, screenLocked: true }, 600)).toBe(true);
    expect(isAway({ ...idle, inputIdleSeconds: 30, outsideHours: true }, 600)).toBe(true);
    expect(isAway({ inputIdleSeconds: null, screenLocked: null, outsideHours: null, sampledAt: 1 }, 0)).toBe(false);
    expect(isAway(undefined, 0)).toBe(false);
  });
});
