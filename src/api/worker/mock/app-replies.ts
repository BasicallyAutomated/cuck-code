/**
 * The chat's app replies in the mock (src/mocks/app-replies.mock.ts › APP_REPLIES): which sends get one, and the
 * app each creates. The reply plays the `create_app` repair loop: every call's tool result is what
 * `checkAppToolInput` says (a refusal lists the issues, and the next call repairs them); the accepted call creates
 * the app in the store when its result plays (so a reply that fails before it creates nothing), and the result and
 * the reply's `app` part are bound to the real app then and in the terminal message.
 */
import {
  APP_TOOL_NAMES,
  checkAppToolInput,
  type CreateAppToolInput,
  type MessagePart,
  type SendMessageRequest,
} from '../../contract/index.ts';
import {
  APP_REPLIES,
  APP_REPLY_TEMPLATE_ID,
  appPart,
  appReplyStream,
  appToolResultOutput,
  type AppReplyScenario,
} from '../../../mocks/app-replies.mock.ts';
import type { MockStreamVariants } from '../../../mocks/types.ts';
import type { MockContext } from './context.ts';
import type { StoredApp } from './app-store.ts';

export interface AppReply {
  readonly script: MockStreamVariants;
  /** A script part bound to the real app (created the first time); other parts pass through. */
  bind(part: MessagePart): MessagePart;
}

/** The app reply a send gets, or null for an ordinary one. */
export function planAppReply(mock: MockContext, request: SendMessageRequest): AppReply | null {
  const scenario: AppReplyScenario | undefined = Object.values(APP_REPLIES).find((candidate) =>
    candidate.ask.test(request.content),
  );
  if (scenario === undefined) return null;

  let created: StoredApp | null = null;
  const create = (): StoredApp => {
    if (created !== null) return created;
    let input: CreateAppToolInput | null = null;
    for (const call of scenario.calls) {
      const check = checkAppToolInput(APP_TOOL_NAMES.create, call);
      if (check.ok && check.tool === 'create_app') input = check.input;
    }
    if (input === null) throw new Error('app reply scenario has no accepted call');
    created = mock.apps.create(
      { id: mock.newId(), title: input.title, description: input.description ?? '', document: input.document },
      mock.iso(),
      { author: 'assistant', summary: scenario.summary },
    );
    return created;
  };

  return {
    script: appReplyStream(scenario),
    bind(part) {
      if (part.type === 'tool_result' && !part.isError && part.output.includes(APP_REPLY_TEMPLATE_ID)) {
        const app = create();
        return { ...part, output: appToolResultOutput(app.id, app.version) };
      }
      if (part.type === 'app' && part.appId === APP_REPLY_TEMPLATE_ID) {
        const app = create();
        return { ...part, appId: app.id, title: app.title, version: app.version };
      }
      return part;
    },
  };
}

/**
 * The `app` part a projectless chat's reply writes for these words (the Chat tab's apps on sessions: "make me a habit
 * tracker"): the app is created in the store as the part plays. Null: no app was asked for.
 */
export function planAppPart(mock: MockContext, content: string): MessagePart | null {
  const scenario = Object.values(APP_REPLIES).find((candidate) => candidate.ask.test(content));
  const reply = planAppReply(mock, { content } as SendMessageRequest);
  return scenario === undefined || reply === null ? null : reply.bind(appPart(scenario));
}
