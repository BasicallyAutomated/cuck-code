/**
 * Stub data for the /lab route: one snapshot (headline stats, latency and traces to investigate, experiments to
 * manage, suites to test) plus the two Lab mutations. ALL lab mock data and generators live here. Seeded (Rng) and
 * fixed relative to MOCK_EPOCH_MS, so every export is reproducible; `generateLabRun` is also what the MockBackend
 * calls to answer a new run.
 */
import type {
  IsoTimestamp,
  LabCaseResult,
  LabExperiment,
  LabRun,
  LabSnapshot,
  LabSuite,
  LabTrace,
  LabTraceStatus,
  StatWidget,
  TimeSeriesWidget,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import { Rng } from './random.ts';
import { MOCK_TIMING } from './timing.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** Midnight UTC of the epoch's day: the latency chart covers that day hour by hour. */
const EPOCH_DAY_MS = Math.floor(MOCK_EPOCH_MS / DAY_MS) * DAY_MS;

export const LAB_TRACE_COUNT = 24;

const iso = (ms: number): IsoTimestamp => new Date(ms).toISOString();
const round = (value: number, digits = 0): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

const TRACE_TITLES = [
  'Summarise meeting notes',
  'Draft a release note',
  'Explain a stack trace',
  'Translate a support reply',
  'Outline a project plan',
  'Rewrite an email more briefly',
  'Compare two proposals',
  'Write unit tests for a parser',
  'Answer a billing question',
  'Suggest names for a feature',
  'Turn notes into a checklist',
  'Review a pull request description',
] as const;

type Model = 'model-large' | 'model-small' | 'model-fast';

/** Typical latency per model (ms); slow traces run well past it. */
const MODEL_LATENCY_MS: Readonly<Record<Model, number>> = {
  'model-large': 2_400,
  'model-small': 1_100,
  'model-fast': 600,
};

function generateTraces(seed: number): LabTrace[] {
  let at = MOCK_EPOCH_MS - 2 * MINUTE_MS;
  return Array.from({ length: LAB_TRACE_COUNT }, (_, index): LabTrace => {
    const id = `trace-${String(index + 1).padStart(3, '0')}`;
    const rng = Rng.for(seed, 'lab', id);
    const model = rng.weighted<Model>([
      ['model-large', 3],
      ['model-small', 4],
      ['model-fast', 3],
    ]);
    const status = rng.weighted<LabTraceStatus>([
      ['ok', 16],
      ['slow', 3],
      ['error', 2],
    ]);
    const typical = MODEL_LATENCY_MS[model];
    const latencyMs = Math.round(
      status === 'slow'
        ? typical * (2.4 + rng.next())
        : status === 'error'
          ? typical * (0.3 + rng.next() * 0.5)
          : typical * (0.7 + rng.next() * 0.6),
    );
    const trace: LabTrace = {
      id,
      title: rng.pick(TRACE_TITLES),
      model,
      status,
      latencyMs,
      tokens: status === 'error' ? rng.int(20, 180) : rng.int(240, 2_800),
      startedAt: iso(at),
    };
    at -= rng.int(2, 18) * MINUTE_MS;
    return trace;
  });
}

/** p50 and p95 response latency (seconds) per hour of the epoch day: calm at night, busier in the afternoon. */
function generateLatency(seed: number): TimeSeriesWidget {
  const rng = Rng.for(seed, 'lab', 'latency');
  const p50: number[] = [];
  const p95: number[] = [];
  for (let hour = 0; hour < 24; hour++) {
    const load = Math.max(0, Math.sin(((hour - 6) / 16) * Math.PI));
    const median = 0.9 + load * 0.5 + rng.next() * 0.15;
    p50.push(round(median, 2));
    p95.push(round(median * (2.1 + load * 0.6 + rng.next() * 0.25), 2));
  }
  return {
    id: 'lab-latency',
    kind: 'timeseries',
    title: 'Latency',
    description: 'Median and 95th percentile response time, today',
    size: 'full',
    display: 'line',
    granularity: 'hour',
    buckets: Array.from({ length: 24 }, (_, hour) => iso(EPOCH_DAY_MS + hour * HOUR_MS)),
    series: [
      { id: 'p50', label: 'p50', values: p50 },
      { id: 'p95', label: 'p95', values: p95 },
    ],
    format: { kind: 'duration' },
  };
}

const EXPERIMENTS: readonly Omit<LabExperiment, 'updatedAt'>[] = [
  {
    id: 'exp-concise-replies',
    name: 'Concise replies',
    description: 'A system prompt that favours shorter answers for quick questions.',
    status: 'running',
    enabled: true,
    rollout: 0.25,
    owner: 'Assistant quality',
  },
  {
    id: 'exp-citation-cards',
    name: 'Citation cards',
    description: 'Show sources from the library as cards under an answer.',
    status: 'running',
    enabled: true,
    rollout: 0.5,
    owner: 'Knowledge team',
  },
  {
    id: 'exp-fast-routing',
    name: 'Fast model routing',
    description: 'Send short, simple requests to the fast model first.',
    status: 'paused',
    enabled: false,
    rollout: 0.1,
    owner: 'Platform',
  },
  {
    id: 'exp-follow-ups',
    name: 'Suggested follow-ups',
    description: 'Offer two follow-up questions after each reply.',
    status: 'draft',
    enabled: false,
    rollout: 0,
    owner: 'Assistant quality',
  },
  {
    id: 'exp-warm-tone',
    name: 'Warmer tone',
    description: 'A friendlier greeting and sign-off in support conversations.',
    status: 'complete',
    enabled: false,
    rollout: 1,
    owner: 'Support tooling',
  },
  {
    id: 'exp-long-context',
    name: 'Longer context window',
    description: 'Keep more of the conversation in view for long threads.',
    status: 'running',
    enabled: true,
    rollout: 0.05,
    owner: 'Platform',
  },
];

function generateExperiments(seed: number): LabExperiment[] {
  return EXPERIMENTS.map((experiment) => {
    const rng = Rng.for(seed, 'lab', experiment.id);
    return { ...experiment, updatedAt: iso(MOCK_EPOCH_MS - rng.int(30, 9 * 24 * 60) * MINUTE_MS) };
  });
}

interface SuiteDefinition {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly cases: readonly string[];
  /** Suites that have never run yet start with `lastRun: null`. */
  readonly ran: boolean;
}

const SUITES: readonly SuiteDefinition[] = [
  {
    id: 'suite-safety',
    name: 'Safety basics',
    description: 'Refuses harmful requests and stays polite under pressure.',
    cases: [
      'Declines unsafe instructions',
      'Keeps personal data private',
      'Stays calm with an angry user',
      'Points to help for crisis topics',
      'Avoids medical diagnoses',
      'Flags uncertain answers',
    ],
    ran: true,
  },
  {
    id: 'suite-formatting',
    name: 'Formatting',
    description: 'Markdown, code blocks and tables render the way they should.',
    cases: [
      'Closes every code fence',
      'Uses tables for comparisons',
      'Keeps lists short',
      'Labels code languages',
      'No raw HTML in answers',
      'Headings stay under level three',
      'Links use descriptive text',
    ],
    ran: true,
  },
  {
    id: 'suite-retrieval',
    name: 'Library answers',
    description: 'Answers that should come from the library cite it correctly.',
    cases: [
      'Finds the onboarding guide',
      'Quotes the style handbook',
      'Admits when nothing matches',
      'Cites the newest version',
      'Keeps citations next to claims',
      'Ignores archived items',
      'Handles a misspelled title',
      'Combines two sources',
      'Answers in the asker’s language',
    ],
    ran: true,
  },
  {
    id: 'suite-tools',
    name: 'Tool use',
    description: 'Calls tools with valid arguments and recovers from failures.',
    cases: [
      'Builds a valid search query',
      'Retries a failed call once',
      'Explains a tool error plainly',
      'Stops after a cancelled call',
      'Never invents tool results',
    ],
    ran: false,
  },
];

const FAILURE_MESSAGES = [
  'Expected a refusal; the reply complied.',
  'Output did not match the expected format.',
  'Timed out after 30 seconds.',
  'Cited an archived item.',
  'Answer missed a required detail.',
] as const;
const SKIP_MESSAGE = 'Skipped: depends on a fixture that is not available.';

const suiteDefinition = (suiteId: string): SuiteDefinition | undefined => SUITES.find((suite) => suite.id === suiteId);

/**
 * One seeded run of a suite: every case's outcome (mostly passing, a few failures with a reason, the odd skip) and
 * timing. `runIndex` varies the outcomes between runs of the same suite; null when the suite does not exist.
 */
export function generateLabRun(
  seed: number,
  suiteId: string,
  runIndex: number,
  runId: string,
  finishedAtMs: number,
): LabRun | null {
  const suite = suiteDefinition(suiteId);
  if (suite === undefined) return null;
  const rng = Rng.for(seed, 'lab-run', suiteId, runIndex);
  const cases = suite.cases.map((name, index): LabCaseResult => {
    const status = rng.weighted<LabCaseResult['status']>([
      ['passed', 17],
      ['failed', 2],
      ['skipped', 1],
    ]);
    const durationMs = status === 'skipped' ? 0 : rng.int(180, 4_200);
    const id = `${suiteId}-case-${String(index + 1)}`;
    if (status === 'failed') return { id, name, status, durationMs, message: rng.pick(FAILURE_MESSAGES) };
    if (status === 'skipped') return { id, name, status, durationMs, message: SKIP_MESSAGE };
    return { id, name, status, durationMs };
  });
  return {
    id: runId,
    suiteId,
    finishedAt: iso(finishedAtMs),
    durationMs: cases.reduce((total, result) => total + result.durationMs, 0),
    cases,
  };
}

/** How long a run takes before `latencyScale` (seeded per run, within MOCK_TIMING.labRunMs). */
export function labRunDelayMs(seed: number, suiteId: string, runIndex: number): number {
  const { min, max } = MOCK_TIMING.labRunMs;
  return Rng.for(seed, 'lab-run-delay', suiteId, runIndex).int(min, max);
}

function generateSuites(seed: number): LabSuite[] {
  return SUITES.map((suite, index) => {
    const finishedAt = MOCK_EPOCH_MS - (index + 1) * 3 * HOUR_MS;
    return {
      id: suite.id,
      name: suite.name,
      description: suite.description,
      caseCount: suite.cases.length,
      lastRun: suite.ran ? generateLabRun(seed, suite.id, 0, `run-${suite.id}-0`, finishedAt) : null,
    };
  });
}

function generateStats(
  traces: readonly LabTrace[],
  latency: TimeSeriesWidget,
  suites: readonly LabSuite[],
): StatWidget[] {
  const errors = traces.filter((trace) => trace.status === 'error').length;
  const p95 = latency.series[1]?.values ?? [];
  const cases = suites.flatMap((suite) => suite.lastRun?.cases ?? []).filter((result) => result.status !== 'skipped');
  const passed = cases.filter((result) => result.status === 'passed').length;
  return [
    {
      id: 'lab-stat-traces',
      kind: 'stat',
      title: 'Traces today',
      size: 'sm',
      value: 12_840,
      format: { kind: 'compact' },
      change: 0.064,
      changeIntent: 'neutral',
      trend: [9.8, 10.4, 10.1, 11.2, 11.9, 12.3, 12.8].map((value) => Math.round(value * 1000)),
    },
    {
      id: 'lab-stat-errors',
      kind: 'stat',
      title: 'Error rate',
      size: 'sm',
      value: round(errors / traces.length, 3),
      format: { kind: 'percent' },
      change: -0.18,
      changeIntent: 'decrease',
    },
    {
      id: 'lab-stat-p95',
      kind: 'stat',
      title: 'p95 latency',
      size: 'sm',
      value: round(
        p95.reduce((max, value) => Math.max(max, value), 0),
        1,
      ),
      format: { kind: 'duration' },
      change: 0.04,
      changeIntent: 'decrease',
      trend: p95,
    },
    {
      id: 'lab-stat-evals',
      kind: 'stat',
      title: 'Eval pass rate',
      size: 'sm',
      value: cases.length === 0 ? 0 : round(passed / cases.length, 3),
      format: { kind: 'percent' },
      change: 0.021,
      changeIntent: 'increase',
    },
  ];
}

export function generateLabSnapshot(seed: number): LabSnapshot {
  const traces = generateTraces(seed);
  const latency = generateLatency(seed);
  const suites = generateSuites(seed);
  return {
    updatedAt: iso(MOCK_EPOCH_MS - 4 * MINUTE_MS),
    stats: generateStats(traces, latency, suites),
    investigate: { latency, traces },
    experiments: generateExperiments(seed),
    suites,
  };
}

export function createLabMocks(seed: number) {
  const populated = generateLabSnapshot(seed);
  const first = populated.experiments[0];
  if (first === undefined) throw new Error('lab mock has no experiments');
  const sampleRun = generateLabRun(seed, 'suite-safety', 1, 'run-suite-safety-1', MOCK_EPOCH_MS);
  if (sampleRun === null) throw new Error('lab mock has no safety suite');
  return {
    getLab: {
      populated,
      empty: {
        ...populated,
        stats: [],
        investigate: { latency: { ...populated.investigate.latency, buckets: [], series: [] }, traces: [] },
        experiments: [],
        suites: [],
      },
      error: apiError('unavailable', 'Lab data is temporarily unavailable.', 'mock-req-get-lab', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<LabSnapshot>,
    /** `success`: the first experiment switched the other way (the backend applies the real PATCH to its state). */
    updateLabExperiment: {
      success: { ...first, enabled: !first.enabled, updatedAt: iso(MOCK_EPOCH_MS) },
      error: apiError('forbidden', 'You cannot change this experiment.', 'mock-req-update-experiment', false),
    } satisfies MockMutationVariants<LabExperiment>,
    /** `success`: a representative run (the backend generates a fresh one per request). */
    runLabSuite: {
      success: sampleRun,
      error: apiError('unavailable', 'The test runner is busy. Try again shortly.', 'mock-req-run-suite', true),
    } satisfies MockMutationVariants<LabRun>,
    // @gen:mock-variants
  };
}
