/**
 * The agent composer's one options menu (A2.40, UI-SPEC § 6.2 and § 9.1): the chat kit's ComposerMenu with what
 * answers the next message — the model (or the router's choice), the effort and the session's permission mode.
 * They are the same choices `/model`, `/effort` and `/mode` make (./useComposerTools.ts, AgentPanel's commands):
 * a change applies from the next message. The mode is shown once here (the status bar keeps a read-only pill); the
 * header chip and the select under the composer are gone. The trigger's dot shows while any of the three is off
 * its default (the router's model and effort, "Ask before changes").
 *
 * Main-turn Auto (A2.39): the Model row's first option is Auto, the routing ladder's pick for each message. While the
 * session's routing is on it is the default (no model named); with routing off, Auto names `auto` for the session and
 * "Default model" is the app's default. The routing rows (the session's switch, the ladder link) follow the model.
 *
 * A session that runs on Claude Code (`CodeSession.engine`, the project's Claude account) offers Claude Code's own
 * models instead (what its `--model` takes) and "Claude Code's default", with no Auto and no routing rows (main-turn
 * routing never applies to a turn on Claude Code), and its first option says which account it runs as.
 *
 * Shared by every chat (2026-12-11: one chat): the Code tab's project and projectless chats and the Chat tab's
 * New chat (src/features/chat/composer/NewChatOptions.tsx), so it lives in the app layer.
 */
import { useQuery } from '@tanstack/react-query';
import type { CodeEffort, CodeSessionEngine, PermissionMode } from '../../../api/contract/index.ts';
import { AUTO_MODEL_ID, CLAUDE_CODE_MODELS, CODE_EFFORTS } from '../../../api/contract/index.ts';
import type { ApiClient } from '../../../api/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { ComposerMenu, type ComposerMenuItem } from '@cuckcode/chat-ui';

/** The Model row's value for Auto, and the Effort row's for "the router's choice". */
const AUTOMATIC = 'auto';
/** The Model row's value for the app's default model (routing off, no model named). */
const DEFAULT_MODEL = 'default';
/**
 * The Effort row's segments: the router's choice, then each effort. None (no thinking at all, 2026-12-11) only
 * where the model can stop thinking: this app's own agent; an outside engine (Claude Code, Codex, OpenCode) has no such
 * level, so its chats do not offer it.
 */
const EFFORTS = [AUTOMATIC, ...CODE_EFFORTS] as const;
const ENGINE_EFFORTS = EFFORTS.filter((effort) => effort !== 'none');

/**
 * What answers the next message (the Code tab's agent controller's `ModelChoice`; New chat's held pick): a model id,
 * `AUTO_MODEL_ID`, or null for no pick; an effort, or null for the router's.
 */
export interface ModelChoice {
  readonly modelId: string | null;
  readonly effort: CodeEffort | null;
}

export interface AgentOptionsProps {
  readonly api: Pick<ApiClient, 'listModels'>;
  readonly choice: ModelChoice;
  readonly onChoice: (patch: Partial<ModelChoice>) => void;
  readonly mode: PermissionMode;
  readonly modes: readonly PermissionMode[];
  readonly onModeChange: (mode: PermissionMode) => void;
  /**
   * The agent is working: every row still changes (2026-11-29). The mode applies from its next action; the model
   * and the effort from the next reply (the panel's notice says so).
   */
  readonly running: boolean;
  readonly disabled?: boolean;
  /** Rows of other modes after the mode (the Tests first switch, A5.10: ../tests-first/use-tests-first-switch.ts). */
  readonly extra?: readonly ComposerMenuItem[];
  /** Whether the session's routing is on (./use-session-routing.ts); default on, the shipped default. */
  readonly routingOn?: boolean;
  /** The routing rows after the model: the session's switch and the ladder link (./use-session-routing.ts). */
  readonly routing?: readonly ComposerMenuItem[];
  /** Who answers the session's turns (`CodeSession.engine`); Claude Code offers its own models. Absent: this app's. */
  readonly engine?: CodeSessionEngine;
  /** The context window's use, for the menu's header (a chat's meter, `chat.usage`); absent or null: no header. */
  readonly context?: { readonly usedTokens: number; readonly contextWindow: number } | null;
  /**
   * No Model row (nor routing): another harness answers and runs its own model, not yet known (New chat with a harness
   * held: src/features/chat/agent/use-chat-harness.tsx).
   */
  readonly noModel?: boolean;
}

export function AgentOptions({
  api,
  choice,
  onChoice,
  mode,
  modes,
  onModeChange,
  disabled,
  extra = [],
  routingOn = true,
  routing = [],
  engine,
  context,
  noModel = false,
}: AgentOptionsProps) {
  const t = useCopy();
  const models = useQuery({
    queryKey: ['code', 'models'],
    queryFn: ({ signal }) => api.listModels({ signal }),
    staleTime: 5 * 60_000,
    retry: false,
    // No Model row: nothing to list (the Chat tab's model picker off asks for no models).
    enabled: !noModel,
  });
  const listed = models.data?.models ?? [];
  const claude = engine?.kind === 'claude-code' ? engine : null;
  const current = choice.modelId === null ? undefined : listed.find((model) => model.id === choice.modelId);
  const offered = modes.includes(mode) ? modes : [...modes, mode];
  const auto = choice.modelId === AUTO_MODEL_ID || (choice.modelId === null && routingOn);
  const modelValue = auto ? AUTOMATIC : (choice.modelId ?? DEFAULT_MODEL);
  // A server older than the field sends no list: Claude Code's own aliases are what it takes either way.
  const claudeModels = claude?.models ?? CLAUDE_CODE_MODELS;
  const claudeModel = claudeModels.find((model) => model.id === choice.modelId);
  // The model Claude Code said it ran on last (an alias's newest today), by its version's name when listed.
  const reportedName =
    claude?.reportedModel === undefined
      ? undefined
      : (claudeModels.find((model) => model.id === claude.reportedModel)?.name ?? claude.reportedModel);

  function appModelRow(): ComposerMenuItem {
    return {
      kind: 'choice',
      id: 'model',
      label: t('code.agent.options.model'),
      value: modelValue,
      options: [
        {
          value: AUTOMATIC,
          label: t('code.agent.options.automatic'),
          description: t(routingOn ? 'code.agent.options.automaticDescription' : 'code.agent.options.automaticOff'),
        },
        ...(routingOn
          ? []
          : [
              {
                value: DEFAULT_MODEL,
                label: t('code.agent.options.defaultModel'),
                description: t('code.agent.options.defaultModelDescription'),
              },
            ]),
        ...listed.map((model) => ({
          value: model.id,
          label: model.name,
          ...(model.description === '' ? {} : { description: model.description }),
        })),
      ],
      onChange: (value) => {
        // Auto is the default while routing is on (no model named); with it off, Auto names `auto` for the session.
        if (value === AUTOMATIC) onChoice({ modelId: routingOn ? null : AUTO_MODEL_ID });
        else onChoice({ modelId: value === DEFAULT_MODEL ? null : value });
      },
    };
  }

  // Another registered harness (OpenCode, Codex): the models it offers, by the server's list, and its own default.
  const harness = engine?.kind === 'harness' ? engine : null;
  const harnessName = harness === null ? '' : t(`code.agent.harness.names.${harness.harness}`);
  const harnessModel = harness?.models.find((model) => model.id === choice.modelId);
  const harnessRow = (on: NonNullable<typeof harness>): ComposerMenuItem => ({
    kind: 'choice',
    id: 'model',
    label: t('code.agent.options.model'),
    value: harnessModel?.id ?? DEFAULT_MODEL,
    options: [
      {
        value: DEFAULT_MODEL,
        label: t('code.agent.options.harnessDefault', { name: harnessName }),
        description: t('code.agent.options.runsOnHarness', { name: harnessName, account: on.account.label }),
      },
      ...on.models.map((model) => ({
        value: model.id,
        label: model.name,
        ...(model.note === undefined ? {} : { description: model.note }),
      })),
    ],
    onChange: (value) => {
      onChoice({ modelId: value === DEFAULT_MODEL ? null : value });
    },
  });

  const modelRow: ComposerMenuItem =
    harness !== null
      ? harnessRow(harness)
      : claude === null
        ? appModelRow()
        : {
            kind: 'choice',
            id: 'model',
            label: t('code.agent.options.model'),
            value: claudeModel?.id ?? DEFAULT_MODEL,
            options: [
              {
                value: DEFAULT_MODEL,
                label: t('code.agent.options.claudeCodeDefault'),
                description:
                  reportedName === undefined
                    ? t('code.agent.options.runsOnClaudeCode', { account: claude.account.label })
                    : t('code.agent.options.claudeLastRan', { account: claude.account.label, model: reportedName }),
              },
              // The aliases first (each always runs the newest of its family), then every version by its full name.
              ...claudeModels.map((model) => ({
                value: model.id,
                label:
                  model.kind === 'version' ? model.name : t('code.agent.options.claudeLatest', { name: model.name }),
                ...(model.note === undefined ? {} : { description: model.note }),
              })),
            ],
            onChange: (value) => {
              onChoice({ modelId: value === DEFAULT_MODEL ? null : value });
            },
          };

  const answers: ComposerMenuItem[] = [
    ...(noModel ? [] : [modelRow]),
    // Routing never applies to a turn on another harness: its rows go with Auto.
    ...(claude === null && harness === null && !noModel ? routing : []),
    {
      kind: 'segmented',
      id: 'effort',
      label: t('code.agent.options.effort'),
      value: choice.effort ?? AUTOMATIC,
      options: (claude === null && harness === null && !noModel ? EFFORTS : ENGINE_EFFORTS).map((effort) => ({
        value: effort,
        label: t(`code.agent.options.efforts.${effort}`),
      })),
      onChange: (value) => {
        onChoice({ effort: CODE_EFFORTS.find((effort): effort is CodeEffort => effort === value) ?? null });
      },
    },
    {
      kind: 'choice',
      id: 'mode',
      label: t('code.agent.options.mode'),
      value: mode,
      // On Claude Code, its own names for its own modes (Manual, Accept edits, Plan mode, Auto mode, Bypass permissions).
      options: offered.map((candidate) => ({
        value: candidate,
        label:
          claude === null ? t(`ui.code.chrome.mode.${candidate}`) : t(`code.agent.options.claudeModes.${candidate}`),
      })),
      onChange: (value) => {
        const next = offered.find((candidate) => candidate === value);
        if (next !== undefined) onModeChange(next);
      },
      // The mode applies live, from the agent's next action, even mid-reply (the server's `updateCodeSession`).
    },
    ...extra,
  ];

  return (
    <ComposerMenu
      sections={[answers]}
      // With no Model row, the trigger says Options (the kit's own words).
      {...(noModel
        ? {}
        : {
            modelName:
              harness !== null
                ? t('code.agent.options.harnessPill', {
                    name: harnessName,
                    model: harnessModel?.name ?? t('code.agent.options.harnessDefaultShort'),
                  })
                : claude === null
                  ? (current?.name ?? t(auto ? 'code.agent.options.automatic' : 'code.agent.options.defaultModel'))
                  : claudeModel?.kind === 'version'
                    ? t('code.agent.options.claudeCodePill', { model: claudeModel.name })
                    : // An alias or Claude Code's default: what it ran on last time, when that is the same family.
                      reportedName !== undefined &&
                        (claudeModel === undefined || claude.reportedModel?.includes(claudeModel.id))
                      ? t('code.agent.options.claudeCodePill', { model: reportedName })
                      : claudeModel === undefined
                        ? t('code.agent.harness.claudeCode')
                        : t('code.agent.options.claudeCodePill', { model: claudeModel.name }),
          })}
      changed={choice.modelId !== null || choice.effort !== null || mode !== 'ask'}
      {...(context === undefined ? {} : { context })}
      {...(disabled === undefined ? {} : { disabled })}
    />
  );
}
