/** The pieces of the slash commands that touch the runtime (the logic itself is in this folder's other files). */
import os from 'node:os';
import { say } from '../copy.ts';
import { openSession } from '../connect.ts';
import type { Runtime } from '../runtime.ts';
import { driveTurn, TurnRecorder } from '../turn.ts';
import type { FeedbackFacts } from './feedback.ts';
import { sideQuestion, type SideOutcome } from './side.ts';

export function feedbackFacts(runtime: Runtime, version: string): FeedbackFacts {
  return {
    version,
    platform: `${os.platform()} ${os.arch()}`,
    node: process.versions.node,
    mode: runtime.local.mode,
    model: runtime.model,
    server: runtime.connection.mock ? 'mock' : runtime.connection.server,
  };
}

/** `/btw`: its own session with no tools, closed afterwards; the main session and its record stay as they were. */
export async function runSideQuestion(runtime: Runtime, question: string): Promise<SideOutcome> {
  if (question.trim() === '') return { kind: 'failed', reason: say('slash.sideEmpty', { name: '/btw' }) };
  const { connection } = runtime;
  return sideQuestion(
    {
      ask: async (prompt) => {
        const opened = await openSession({
          connection,
          store: runtime.store,
          root: runtime.projectRoot,
          mode: 'plan',
          toolsets: [],
          choice: { continue: false, resume: null },
          prompt: null,
        });
        try {
          const recorder = new TurnRecorder(question);
          const snapshot = await driveTurn({
            client: connection.client,
            sessionId: opened.session.id,
            prompt: question,
            content: prompt,
            local: runtime.local,
            recorder,
            modelId: runtime.model,
            effort: runtime.effort,
          });
          return {
            text: snapshot.message?.content ?? snapshot.text,
            error:
              snapshot.error === null
                ? snapshot.status === 'completed'
                  ? null
                  : snapshot.status
                : snapshot.error.message,
          };
        } finally {
          await connection.client.api.updateCodeSession(opened.session.id, { status: 'closed' }).catch(() => undefined);
        }
      },
    },
    runtime.session.record.transcript,
    question,
  );
}
