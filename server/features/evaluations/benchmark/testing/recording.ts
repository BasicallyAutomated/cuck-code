/**
 * A RECORDED benchmark provider for the proof (no vendor, no billed call): for each harness, model and task, the files
 * a model's answer writes, whether it first asks a person (a command), and the tokens it used. The the app side
 * answers through a model port that calls the real `write_file` tool (./recorded-model.ts); the OpenCode side through
 * the scripted `opencode serve` stand-in (../../../engines/testing/stand-in-opencode.ts), which reads the recording
 * from `STAND_IN_OPENCODE_RECORDING` and writes the files itself, as OpenCode's own edit tool would.
 *
 * Plain data and one lookup: the stand-in imports this file as a script, so it imports nothing of the server.
 */
export interface RecordedAnswer {
  /** A piece of the task's request: the answer is for the prompt that contains it. */
  readonly match: string;
  readonly files: Readonly<Record<string, string>>;
  /** Asks a person once (a command) before writing. */
  readonly ask?: boolean;
  readonly usage: { readonly input: number; readonly output: number };
  /** What the engine reports as its own cost (OpenCode's `cost`); absent: 0, as OpenCode reports an unknown price. */
  readonly reportedUsd?: number;
}

export interface RecordedModel {
  /** The catalogue id (`fireworks/glm-5p3`). */
  readonly id: string;
  /** The `provider/model` OpenCode is asked for. */
  readonly openCode: string;
  readonly answers: Readonly<Record<'app' | 'opencode', readonly RecordedAnswer[]>>;
}

export interface BenchRecording {
  readonly models: readonly RecordedModel[];
}

/** The answer for a harness, a model (its catalogue id or its OpenCode name) and a prompt, or null. */
export function recordedAnswer(
  recording: BenchRecording,
  harness: 'app' | 'opencode',
  model: string,
  prompt: string,
): RecordedAnswer | null {
  const entry = recording.models.find((row) => row.id === model || row.openCode === model);
  return entry?.answers[harness].find((answer) => prompt.includes(answer.match)) ?? null;
}
