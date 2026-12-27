/** Saves a finished turn into the session's record (./sessions.ts): the prompt and the reply's text. */
import { title } from './connect.ts';
import type { Runtime } from './runtime.ts';
import type { TurnSnapshot } from './turn.ts';

export async function recordTurn(runtime: Runtime, snapshot: TurnSnapshot): Promise<void> {
  const { record } = runtime.session;
  const reply = snapshot.message?.content ?? snapshot.text;
  // An interactive session starts with no prompt, so no title: its first turn names it (the list and /resume
  // showed "" before), here and on the engine.
  const named = record.title === '' ? title(snapshot.prompt) : record.title;
  if (named !== record.title && !runtime.connection.mock)
    await runtime.connection.client.api
      .updateCodeSession(runtime.session.session.id, { title: named })
      .catch(() => undefined);
  const next = {
    ...record,
    title: named,
    updatedAt: new Date().toISOString(),
    transcript: [
      ...record.transcript,
      { role: 'user' as const, text: snapshot.prompt },
      ...(reply === '' ? [] : [{ role: 'assistant' as const, text: reply }]),
    ],
  };
  runtime.session = { ...runtime.session, record: next };
  await runtime.store.save(next).catch(() => undefined);
}
