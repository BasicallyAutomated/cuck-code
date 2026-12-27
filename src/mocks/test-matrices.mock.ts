/**
 * Stub data for test matrices (A4.5): one matrix run over two browsers and two viewports on the server host, with a
 * planted change in one cell (its baseline, its shot and the diff image are tiny PNGs), a flaky cell, a new one and a
 * pass, plus a target no machine fits. Timestamps are fixed relative to MOCK_EPOCH_MS.
 */
import type { MatrixCell, MatrixCellState, MatrixImage, MatrixRun, MatrixRunsList } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

export const MOCK_MATRIX_PROJECT = 'proj-tiny-math';
export const MOCK_MATRIX = 'matrix-0001';

const at = (secondsAgo: number): string => new Date(MOCK_EPOCH_MS - secondsAgo * 1000).toISOString();

const PNG = {
  baseline:
    'iVBORw0KGgoAAAANSUhEUgAAAGAAAAA8CAYAAACZ1L+0AAAAm0lEQVR4nO3RMQ2AQAAEwZeDCIQhkRovJHRgge4hO8X2l5uxrNuteY3ZA+oBANAOAIB2AAC0AwCgHQAA7cZ5XrfmBQBAOwAA2gEA0A4AgHavAPb9+G2zDwbwgZMBfDgAAAAAAAAAAAAAAAAAEIBWAAC0AwCgHQAA7QAAaAcAQDsAANoBANAOAIB2AAC0AwCgHQAA7QAAaAcAQLsH4b8thMJgXjsAAAAASUVORK5CYII=',
  current:
    'iVBORw0KGgoAAAANSUhEUgAAAGAAAAA8CAYAAACZ1L+0AAAAqElEQVR4nO3RsQ3CUBQEwV+Oi3BhlOiYmDYskZkWSNAz2gk2P92sbX9cmmtND6gHAEA7AADaAQDQDgCAdgAAtFvn+b40FwAA7QAAaAcAQDsAANp9BXAcz79t+mAANzgZwI0DAAAAAAAAAAAAAAAAAAFoBQBAOwAA5npt+88DAOC+AQAAAACA+SMARAMAAAAAAPNHAIgGAAAAAPEAAGgHAEA7AADaARjuA1qVyQmeBUkjAAAAAElFTkSuQmCC',
  diff: 'iVBORw0KGgoAAAANSUhEUgAAAGAAAAA8CAYAAACZ1L+0AAAAlUlEQVR4nO3RsQ2AMBAEQRdBOfTfhxPagCqsR9oJNj/drL33q7nW9IB6AAC0AwCgHQAA7QAAaAcAQDsAANoBANAOAIB2AAC0AwCgHQAA7QAAaAcAQDsAANoBANAOAIB2AAC0AwBgrue6jwcAwH8DAAAAAADzRwCIBgAAAAAA5o8AEA0AAAAA4gEA0A4AgHYAALQDMNwHJEeq96EQneAAAAAASUVORK5CYII=',
} as const;

const DESKTOP = { name: 'desktop', width: 1280, height: 800 } as const;
const PHONE = { name: 'phone', width: 390, height: 844 } as const;

function cell(fields: Partial<MatrixCell> & Pick<MatrixCell, 'id' | 'browser' | 'viewport' | 'state'>): MatrixCell {
  return {
    os: 'linux',
    machineId: 'hub',
    machineName: 'server host',
    attempts: [{ at: at(50), machineName: 'server host', outcome: 'shot', note: '18432 bytes' }],
    diffShare: 0,
    changedPixels: 0,
    baselineAt: at(86_400),
    reason: null,
    images: { baseline: true, current: true, diff: true },
    ...fields,
  };
}

export const MOCK_MATRIX_RUN: MatrixRun = {
  id: MOCK_MATRIX,
  projectId: MOCK_MATRIX_PROJECT,
  name: 'landing page',
  page: { kind: 'file', path: 'site/index.html' },
  state: 'changed',
  createdAt: at(60),
  endedAt: at(20),
  tolerance: 24,
  thresholdShare: 0.002,
  retries: 2,
  retryRules: [
    'A shot that could not be taken is tried again up to 2 times, on another machine that fits when there is one.',
    'A shot with more than 0.20 % of its pixels moved (a channel by more than 24) is taken once more on the same machine: it is changed only when both shots differ from the baseline; when they differ from each other it is flaky.',
    'A shot under the threshold passes and is never retried.',
    'When no cell changed, failed or was flaky, the shots become the last good version; a changed cell keeps its baseline until someone accepts the new shot.',
  ],
  cells: [
    cell({
      id: 'chromium-linux-desktop',
      browser: 'chromium',
      viewport: DESKTOP,
      state: 'changed',
      diffShare: 0.0712,
      changedPixels: 410,
      attempts: [
        { at: at(55), machineName: 'server host', outcome: 'shot', note: '18432 bytes' },
        { at: at(52), machineName: 'server host', outcome: 'reshot', note: '18440 bytes' },
      ],
      reason: '7.12 % of pixels moved against the last good version, in both shots.',
    }),
    cell({ id: 'chromium-linux-phone', browser: 'chromium', viewport: PHONE, state: 'passed' }),
    cell({
      id: 'firefox-linux-desktop',
      browser: 'firefox',
      viewport: DESKTOP,
      state: 'flaky',
      diffShare: 0.0041,
      changedPixels: 23,
      reason: 'The two shots differ from each other (0.31 % of pixels): not a stable picture.',
    }),
    cell({
      id: 'firefox-linux-phone',
      browser: 'firefox',
      viewport: PHONE,
      state: 'new',
      diffShare: null,
      changedPixels: null,
      baselineAt: null,
      reason: 'No last good version yet: this shot becomes it when the run passes.',
      images: { baseline: false, current: true, diff: false },
    }),
    cell({
      id: 'webkit-macos-desktop',
      browser: 'webkit',
      os: 'macos',
      viewport: DESKTOP,
      state: 'unplaced',
      machineId: null,
      machineName: null,
      attempts: [],
      diffShare: null,
      changedPixels: null,
      baselineAt: null,
      reason: 'No machine fits webkit on macos: server host is not macos.',
      images: { baseline: false, current: false, diff: false },
    }),
  ],
};

export function createMatrixMocks() {
  return {
    listMatrices: {
      populated: { matrices: [MOCK_MATRIX_RUN] },
      empty: { matrices: [] },
      error: apiError('unavailable', 'Test matrices are temporarily unavailable.', 'mock-req-list-matrices', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<MatrixRunsList>,
    startMatrix: {
      success: { ...MOCK_MATRIX_RUN, state: 'running', endedAt: null },
      error: apiError('validation', 'The page is a path inside the project’s folder.', 'mock-req-start-matrix', false),
    } satisfies MockMutationVariants<MatrixRun>,
    getMatrix: {
      populated: MOCK_MATRIX_RUN,
      empty: MOCK_MATRIX_RUN,
      error: apiError('not_found', 'No such matrix run.', 'mock-req-get-matrix', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<MatrixRun>,
    getMatrixImage: {
      populated: { kind: 'diff', width: 96, height: 60, pngBase64: PNG.diff },
      empty: { kind: 'diff', width: 96, height: 60, pngBase64: PNG.diff },
      error: apiError('not_found', 'No such image.', 'mock-req-get-matrix-image', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<MatrixImage>,
    acceptMatrixCell: {
      success: MOCK_MATRIX_RUN,
      error: apiError('conflict', 'Only a changed, flaky or new shot can be accepted.', 'mock-req-accept-cell', false),
    } satisfies MockMutationVariants<MatrixRun>,
  };
}

/** The image of one kind (the mock keeps one of each). */
export const mockMatrixPng = (kind: MatrixImage['kind']): string => PNG[kind];

/** The states a person may accept (the server's rule). */
export const MATRIX_ACCEPTABLE: ReadonlySet<MatrixCellState> = new Set<MatrixCellState>(['changed', 'flaky', 'new']);

/** A cell once accepted. */
export const acceptedCell = (cell: MatrixCell): MatrixCell => ({
  ...cell,
  state: 'accepted',
  reason: 'Accepted as the last good version.',
});
