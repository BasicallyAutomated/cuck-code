/**
 * The interactive session (Ink), as the design draws it: a header (`<●> CUCK CODE 0.1 · project … · server … · model`)
 * and a hint, then the transcript — each turn's items go to the terminal's scrollback through <Static> AS THEY
 * FINISH (./../terminal/turn-view.ts `itemDone`), so only the unfinished tail of a turn redraws (a whole turn
 * redrawn, once taller than the screen, left a stale copy in the scrollback at every frame) — the permission
 * question when the local host asks (a filled panel; the prompt stays below it), the prompt as a filled bar, and a
 * status bar (model · mode · project · tokens · cost on the left, the keys on the right). The terminal's window
 * title names the command, the folder and the SSH host (./title.ts).
 *
 * Keys: Enter sends; Shift/Alt+Enter or `\` adds a line; ↑↓ history; Tab completes a slash command; Ctrl+C stops
 * the turn — at an empty prompt, twice exits; Ctrl+D at an empty prompt exits; Ctrl+Y copies the last handed-back
 * command (else the last reply) through the terminal's clipboard escape (./clipboard.ts: works over SSH and tmux).
 */
import path from 'node:path';
import { Box, Static, Text, useApp, useInput, usePaste, useStdout } from 'ink';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ListModelsResult, MessageUsage } from '../../../sdk/src/index.ts';
import type { PermissionDecision, PermissionRequest } from '../../../tool-host/src/protocol/permissions.ts';
import { say } from '../copy.ts';
import { EXIT, type ExitCode } from '../exit.ts';
import { standingPrompt } from '../features/session.ts';
import { afterTurn } from '../features/queue.ts';
import { shellExec, StatusLineRunner, type StatusLineData } from '../features/statusline.ts';
import { VERSION_LABEL } from '../features/version.ts';
import { MAX_QUEUED } from '../features/queue.ts';
import { addNote, parseQuickNote } from '../instructions.ts';
import type { Runtime } from '../runtime.ts';
import type { TranscriptEntry } from '../sessions.ts';
import type { Painter } from '../terminal/colors.ts';
import { renderMarkdown } from '../terminal/markdown.ts';
import { turnUsage } from '../usage.ts';
import {
  gapBetween,
  itemDone,
  renderEnd,
  renderItem,
  renderLivePlan,
  renderTurn,
  type BlockKind,
} from '../terminal/turn-view.ts';
import { recordTurn } from '../transcript.ts';
import { driveTurn, TurnRecorder, type TurnSnapshot } from '../turn.ts';
import { commands } from '@cuckcode/ui/commands';
import { parseSlash, resumedLine, runSlash, slashNames, styleOf } from './commands.ts';
import { slashName } from './registry.ts';
import { failedForNoKey } from '../engine/vendor-keys.ts';
import { completeSlash, editorKey, EMPTY_EDITOR, insert, type EditorState } from './editor.ts';
import type { PromptHistory } from './history.ts';
import { PermissionPrompt, ruleLabel } from './PermissionPrompt.tsx';
import { requestOfCard, stillWaiting, waitingCard } from './server-cards.ts';
import { copyTarget, copyToClipboard, type ClipboardEnv } from './clipboard.ts';
import { headerLine, inputBar, modelName, statusBar, statusFacts } from './chrome.ts';
import { projectLabel, serverLabel, shortVersion, windowTitle } from './title.ts';

type EntryBody =
  | { readonly kind: 'line'; readonly text: string }
  | { readonly kind: 'user'; readonly text: string }
  /** A finished block of a turn (a step, prose, a panel); `gap`: a blank row before it. */
  | { readonly kind: 'block'; readonly text: string; readonly gap: boolean };
type Entry = EntryBody & { readonly id: number };

/** The turn in progress: its snapshot, and how much of it is already in the scrollback. */
interface Live {
  readonly snapshot: TurnSnapshot;
  /** Items before this one are printed. */
  readonly from: number;
  /** The kind of the last printed block (spacing). */
  readonly last: BlockKind | null;
}

interface Pending {
  readonly request: PermissionRequest;
  readonly answer: (decision: PermissionDecision) => void;
  /** The tool request it holds up (an edit's change is shown from it). */
  readonly call: { readonly tool: string; readonly input: unknown } | null;
}

export interface AppProps {
  readonly runtime: Runtime;
  readonly painter: Painter;
  readonly history: PromptHistory;
  /** Sent first (`<command> "fix the failing test"`). */
  readonly initialPrompt: string | null;
  readonly onExit: (code: ExitCode) => void;
  /** Clears the real terminal (`/clear`, `/resume`). */
  readonly clearScreen?: () => void;
  /** How long a first Ctrl+C at an empty prompt waits for the second (ms). */
  readonly exitWindowMs?: number;
  /** Where Ctrl+Y's clipboard escape is written (default: the real terminal) and the environment it reads. */
  readonly clipboard?: { readonly write: (bytes: string) => void; readonly env: ClipboardEnv };
  /** Sets the terminal's window title (the real terminal only; tests leave it out). */
  readonly setTitle?: (title: string) => void;
}

const realClipboard = {
  write: (bytes: string) => {
    process.stdout.write(bytes);
  },
  env: process.env,
};

/** A failure's words, for a line the person reads. */
const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Transcript entry ids (unique across sessions in this process). */
let entryIds = 0;

/** How long the header waits for the model list and the project's name before it prints without them. */
const FACTS_TIMEOUT_MS = 2_000;

function within<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve(fallback);
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

/** `/btw …` (in either naming style) is the one command that may run while a turn does. */
function isSideQuestion(line: string): boolean {
  const parsed = parseSlash(line);
  return parsed !== null && commands.resolve(parsed.name)?.id === 'side.ask';
}

function statusData(runtime: Runtime, usage: MessageUsage | null): StatusLineData {
  return {
    version: VERSION_LABEL,
    sessionId: runtime.session.session.id,
    model: runtime.model,
    mode: runtime.local.mode,
    projectDir: runtime.projectRoot,
    currentDir: runtime.local.cwd,
    inputTokens: usage?.inputTokens ?? 0,
    outputTokens: usage?.outputTokens ?? 0,
    costUsd: usage?.costMicros == null ? null : usage.costMicros / 1_000_000,
  };
}

export function App({
  runtime,
  painter,
  history,
  initialPrompt,
  onExit,
  clearScreen,
  exitWindowMs = 2_000,
  clipboard = realClipboard,
  setTitle,
}: AppProps) {
  const { exit } = useApp();
  const { stdout } = useStdout();
  // Panels and bars span the terminal less its last column (a full-width row would wrap on some terminals).
  const columns = 'columns' in stdout && typeof stdout.columns === 'number' ? stdout.columns : 0;
  const width = Math.max(20, (columns || 80) - 1);
  const widthRef = useRef(width);
  useEffect(() => {
    widthRef.current = width;
  }, [width]);
  const [entries, setEntries] = useState<readonly Entry[]>([]);
  // The header waits for the model's name and the project's (FACTS_TIMEOUT_MS at most): it prints once.
  const [models, setModels] = useState<ListModelsResult | null>(null);
  const [project, setProject] = useState(path.basename(runtime.projectRoot));
  const [ready, setReady] = useState(false);
  const [staticKey, setStaticKey] = useState(0);
  const [editor, setEditor] = useState<EditorState>(EMPTY_EDITOR);
  const [live, setLive] = useState<Live | null>(null);
  /** Finished turns (what Ctrl+Y copies from). */
  const [turns, setTurns] = useState<readonly TurnSnapshot[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [exitArmed, setExitArmed] = useState(false);
  const [usage, setUsage] = useState<MessageUsage | null>(null);
  const [answered, setAnswered] = useState<string | null>(null);
  const [, setVersion] = useState(0);
  const abort = useRef<AbortController | null>(null);
  const recorder = useRef<TurnRecorder | null>(null);
  const session = useRef(new AbortController());
  const sendRef = useRef<(prompt: string) => Promise<void>>(() => Promise.resolve());
  // A custom status line (the `statusLine` setting): its command runs when the facts it shows change.
  // The runner lives in a ref (effects drive it); the line it last printed is state, so render never reads the ref.
  const customLine = useRef<StatusLineRunner | null>(null);
  const [customText, setCustomText] = useState<string | null>(null);
  useEffect(() => {
    const command = runtime.config.settings.statusLine;
    if (command === null) return;
    const runner = new StatusLineRunner(command, shellExec, () => {
      setCustomText(runner.line);
    });
    customLine.current = runner;
    return () => {
      customLine.current = null;
      setCustomText(null);
    };
  }, [runtime]);
  useEffect(() => {
    customLine.current?.update(statusData(runtime, usage));
  });

  const pushAll = useCallback((added: readonly EntryBody[]) => {
    if (added.length === 0) return;
    setEntries((current) => [...current, ...added.map((entry) => ({ ...entry, id: entryIds++ }))]);
  }, []);
  const push = useCallback(
    (entry: EntryBody) => {
      pushAll([entry]);
    },
    [pushAll],
  );
  const print = useCallback(
    (text: string) => {
      push({ kind: 'line', text });
    },
    [push],
  );

  // The header: brand, version, project, server and model, then the hint and the notices.
  useEffect(() => {
    let active = true;
    void Promise.all([
      within(runtime.connection.client.api.listModels(), FACTS_TIMEOUT_MS, null),
      within(projectLabel(runtime.projectRoot), FACTS_TIMEOUT_MS, path.basename(runtime.projectRoot)),
    ]).then(([listed, label]) => {
      if (!active) return;
      setModels(listed);
      setProject(label);
      const facts = {
        version: shortVersion(VERSION_LABEL),
        project: label,
        server: serverLabel(runtime.connection.server),
        model: modelName(listed, runtime.model, runtime.connection.mock ? undefined : { answered: null }),
      };
      const lines = [headerLine(facts, painter), painter.muted(say('tui.hint'))];
      pushAll(
        [...lines, ...runtime.notices.map((notice) => painter.muted(notice))].map((text) => ({ kind: 'line', text })),
      );
      // --continue / --resume: the earlier session's transcript first, as /resume shows it.
      const opened = runtime.session;
      if (opened.resumed && opened.record.transcript.length > 0) {
        pushAll(
          opened.record.transcript.map((entry) =>
            entry.role === 'user'
              ? { kind: 'user' as const, text: entry.text }
              : { kind: 'line' as const, text: renderMarkdown(entry.text, painter) },
          ),
        );
        pushAll([
          {
            kind: 'line',
            text: painter.muted(resumedLine(opened.record.title, opened.record.transcript.length)),
          },
        ]);
      }
      setReady(true);
    });
    return () => {
      active = false;
    };
  }, [painter, pushAll, runtime]);

  // The window title: the command, the folder (it follows /cd), the SSH host.
  const title = windowTitle(runtime.local.cwd);
  useEffect(() => {
    setTitle?.(title);
  }, [setTitle, title]);

  const finish = useCallback(
    (code: ExitCode) => {
      session.current.abort();
      abort.current?.abort();
      onExit(code);
      exit();
    },
    [exit, onExit],
  );

  // The local host asks the user through the prompt below (and gives up when the turn stops).
  useEffect(() => {
    runtime.local.setController(
      (request, signal) =>
        new Promise<PermissionDecision>((resolve) => {
          recorder.current?.ask(request);
          const answer = (decision: PermissionDecision) => {
            setPending(null);
            // Once and no show in the step itself; a session-wide allowance changes later steps, so it is noted.
            recorder.current?.answer(
              decision === 'allow_session'
                ? say('permission.answered.allow_session', { rule: ruleLabel(request) })
                : null,
            );
            resolve(decision);
          };
          signal.addEventListener(
            'abort',
            () => {
              answer('deny');
            },
            { once: true },
          );
          // The change is shown in the question unless an edit panel just above already shows it (the mock's).
          const shown = (recorder.current?.snapshot.parts ?? []).some(
            (part) => part?.type === 'file_edit' && part.status === 'pending' && part.path === request.target,
          );
          setPending({ request, answer, call: shown ? null : (recorder.current?.call(request.callId) ?? null) });
        }),
    );
    return () => {
      runtime.local.setController(undefined);
    };
  }, [runtime]);

  const send = useCallback(
    async (prompt: string) => {
      const controller = new AbortController();
      abort.current = controller;
      const turnRecorder = new TurnRecorder(prompt);
      recorder.current = turnRecorder;
      // Finished items go to the scrollback as they finish; the rest is the live view.
      const view: { from: number; last: BlockKind | null } = { from: 0, last: null };
      const finished = (snapshot: TurnSnapshot): EntryBody[] => {
        const added: EntryBody[] = [];
        while (view.from < snapshot.items.length && itemDone(snapshot, view.from)) {
          const block = renderItem(snapshot, view.from, painter, {
            width: widthRef.current,
            checkpointCommand: slashName('checkpoint.manage', styleOf(runtime)),
          });
          view.from += 1;
          if (block === null) continue;
          added.push({ kind: 'block', text: block.text, gap: gapBetween(view.last, block.kind, painter) });
          view.last = block.kind;
        }
        return added;
      };
      // A server-hosted session (the app's own, opened here in terminal mode): its tools run on the server, which asks
      // with a card in the reply; the terminal asks it as its own question and answers it there (./server-cards.ts).
      const serverHosted = runtime.session.session.toolHost === 'server';
      const asked = new Set<string>();
      /** The card the prompt asks now (set and cleared from the recorder's callback and the answer). */
      const cards: { asking: string | null } = { asking: null };
      const askCard = (snapshot: TurnSnapshot): void => {
        if (cards.asking !== null && !stillWaiting(snapshot.parts, cards.asking)) {
          cards.asking = null;
          setPending(null);
        }
        const card = cards.asking === null ? waitingCard(snapshot.parts, asked) : null;
        if (card === null) return;
        asked.add(card.id);
        cards.asking = card.id;
        setPending({
          request: requestOfCard(card),
          call: null,
          answer: (decision) => {
            cards.asking = null;
            setPending(null);
            void runtime.connection.client.api
              .respondCodePermission(runtime.session.session.id, card.id, { decision })
              .catch((error: unknown) => {
                print(painter.paint('warning', say('tui.cardFailed', { reason: errorText(error) })));
              });
          },
        });
      };
      const unsubscribe = turnRecorder.subscribe((snapshot) => {
        pushAll(finished(snapshot));
        setLive({ snapshot, from: view.from, last: view.last });
        if (serverHosted) askCard(snapshot);
      });
      push({ kind: 'user', text: prompt });
      setLive({ snapshot: turnRecorder.snapshot, from: 0, last: null });
      setBusy(true);
      const snapshot = await driveTurn({
        client: runtime.connection.client,
        sessionId: runtime.session.session.id,
        prompt,
        content: standingPrompt(runtime.extras, runtime.local, prompt),
        local: runtime.local,
        recorder: turnRecorder,
        modelId: runtime.model,
        effort: runtime.effort,
        maxTurns: runtime.options.maxTurns,
        signal: controller.signal,
      });
      unsubscribe();
      // A card the turn left waiting is nothing to answer now (the server expired it with the turn).
      if (cards.asking !== null) setPending(null);
      recorder.current = null;
      abort.current = null;
      // Which model answered (a real engine): the status line shows it, and a picked model that could not answer is
      // said, never left for the person to find in the ledger.
      const used = runtime.connection.mock ? null : (snapshot.message?.model ?? null);
      if (used !== null) {
        if (runtime.model !== null && used !== runtime.model)
          print(painter.paint('warning', say('slash.modelFellBack', { wanted: runtime.model, used })));
        setAnswered(used);
      }
      const rest = finished(snapshot);
      const end = renderEnd(snapshot, painter);
      if (end !== null) rest.push({ kind: 'block', text: end.text, gap: gapBetween(view.last, end.kind, painter) });
      // No key at all reads as "No account can pay for this work." from the router: say what to set as well (the
      // headless run already did; the screen did not, overnight 2026-11-19).
      if (failedForNoKey(snapshot.status, runtime.connection.mock, process.env))
        rest.push({ kind: 'line', text: painter.paint('warning', say('errors.noModelKey')) });
      pushAll(rest);
      setLive(null);
      setTurns((done) => [...done, snapshot]);
      // The engine's code replies carry no usage: the ledger's rows for the turn instead (../usage.ts).
      const add =
        snapshot.usage ??
        (runtime.connection.mock
          ? null
          : await turnUsage(runtime.connection.client, {
              projectId: runtime.session.session.projectId,
              sessionId: runtime.session.session.id,
              startedAt: snapshot.startedAt,
              endedAt: snapshot.endedAt ?? Date.now(),
            }));
      if (add !== null) {
        setUsage((total) => ({
          inputTokens: (total?.inputTokens ?? 0) + add.inputTokens,
          outputTokens: (total?.outputTokens ?? 0) + add.outputTokens,
          costMicros: add.costMicros === null ? (total?.costMicros ?? null) : (total?.costMicros ?? 0) + add.costMicros,
        }));
      }
      setBusy(false);
      await recordTurn(runtime, snapshot);
      // Messages typed while it ran: the next goes now; a turn the person stopped drops them.
      const waiting = afterTurn(runtime.extras.queue, snapshot.status);
      if (waiting.dropped > 0) print(say('slash.queueDropped', { count: waiting.dropped }));
      if (waiting.next !== null) void sendRef.current(waiting.next);
    },
    [painter, print, push, pushAll, runtime],
  );
  useEffect(() => {
    sendRef.current = send;
  }, [send]);

  const command = useCallback(
    async (line: string) => {
      setBusy(true);
      await runSlash(line, {
        runtime,
        print,
        clear: () => {
          clearScreen?.();
          setEntries([]);
          setTurns([]);
          setStaticKey((key) => key + 1);
          setUsage(null);
        },
        showTranscript: (transcript: readonly TranscriptEntry[]) => {
          for (const entry of transcript)
            push(
              entry.role === 'user'
                ? { kind: 'user', text: entry.text }
                : { kind: 'line', text: renderMarkdown(entry.text, painter) },
            );
        },
        refresh: () => {
          setVersion((version) => version + 1);
        },
        exit: () => {
          finish(EXIT.ok);
        },
        signal: session.current.signal,
      });
      setBusy(false);
    },
    [clearScreen, finish, painter, print, push, runtime],
  );

  /** `/btw` while a turn runs: its own answer, no change to the busy state. */
  const side = useCallback(
    async (line: string) => {
      await runSlash(line, {
        runtime,
        print,
        clear: () => undefined,
        showTranscript: () => undefined,
        refresh: () => undefined,
        exit: () => undefined,
        signal: session.current.signal,
      });
    },
    [print, runtime],
  );

  /** A `#` line (A2.17): one line into the right instruction file, never sent to the agent. */
  const note = useCallback(
    async (line: string) => {
      const parsed = parseQuickNote(line);
      if (parsed === null) return;
      try {
        const added = await addNote(runtime.instructions, parsed);
        print(say(added.created ? 'slash.notedNew' : 'slash.noted', { path: added.path }));
      } catch (error) {
        print(say('slash.noteFailed', { reason: error instanceof Error ? error.message : String(error) }));
      }
    },
    [print, runtime],
  );

  const submit = useCallback(
    (value: string) => {
      const line = value.trim();
      if (line === '') return;
      void history.add(value);
      if (line.startsWith('/')) void command(line);
      else if (parseQuickNote(line) !== null) void note(line);
      else void send(value);
    },
    [command, history, note, send],
  );

  // A line sent before the header printed goes once it has.
  const early = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || early.current === null) return;
    const line = early.current;
    early.current = null;
    submit(line);
  }, [ready, submit]);

  // The first prompt, if the command line had one.
  const started = useRef(false);
  useEffect(() => {
    if (!ready || started.current || initialPrompt === null || initialPrompt.trim() === '') return;
    const timer = setTimeout(() => {
      started.current = true;
      submit(initialPrompt);
    }, 0);
    return () => {
      clearTimeout(timer);
    };
  }, [initialPrompt, ready, submit]);

  useEffect(() => {
    if (!exitArmed) return;
    const timer = setTimeout(() => {
      setExitArmed(false);
    }, exitWindowMs);
    return () => {
      clearTimeout(timer);
    };
  }, [exitArmed, exitWindowMs]);

  const editorActive = pending === null;
  useInput((input, key) => {
    if (key.ctrl && input === 'c') {
      if (abort.current !== null) {
        abort.current.abort();
        return;
      }
      if (editor.value !== '') {
        setEditor(EMPTY_EDITOR);
        return;
      }
      if (exitArmed) finish(EXIT.ok);
      else setExitArmed(true);
      return;
    }
    if (key.ctrl && input === 'y') {
      const snapshots = [...turns, ...(live === null ? [] : [live.snapshot])];
      const target = copyTarget(snapshots);
      if (target === null) print(say('tui.nothingToCopy'));
      else if (!copyToClipboard(target.text, clipboard.write, clipboard.env)) print(say('tui.copyTooLong'));
      else print(target.kind === 'command' ? say('tui.copiedCommand', { line: target.text }) : say('tui.copiedReply'));
      return;
    }
    if (!editorActive) return;
    if (key.ctrl && input === 'd') {
      if (editor.value === '') finish(EXIT.ok);
      return;
    }
    if (key.tab) {
      setEditor(completeSlash(editor, slashNames(styleOf(runtime))));
      return;
    }
    const result = editorKey(editor, input, key, history.entries);
    if (result.kind === 'edit') {
      setEditor(result.state);
      setExitArmed(false);
      return;
    }
    if (busy) {
      const line = result.value.trim();
      if (isSideQuestion(line)) {
        setEditor(EMPTY_EDITOR);
        void history.add(result.value);
        void side(line);
      } else if (line === '' || line.startsWith('/') || parseQuickNote(line) !== null) print(say('slash.busy'));
      else {
        const place = runtime.extras.queue.push(result.value);
        setEditor(EMPTY_EDITOR);
        void history.add(result.value);
        print(place === null ? say('slash.queueFull', { max: MAX_QUEUED }) : say('slash.queued', { place }));
      }
      return;
    }
    setEditor(EMPTY_EDITOR);
    // Before the header has printed, the line waits for it (the first lines of the scrollback are the header's).
    if (ready) submit(result.value);
    else early.current = result.value;
  });
  usePaste(
    (text) => {
      setEditor((state) => insert(state, text));
    },
    { isActive: editorActive },
  );

  const liveBlocks = useMemo(
    () =>
      live === null
        ? []
        : renderTurn(
            live.snapshot,
            painter,
            { width, checkpointCommand: slashName('checkpoint.manage', styleOf(runtime)) },
            live.from,
          ),
    [live, painter, width, runtime],
  );
  const livePlan = live === null ? null : renderLivePlan(live.snapshot, painter);
  const left = exitArmed
    ? painter.paint('warning', say('tui.exitHint'))
    : (customText ??
      statusFacts(
        {
          model: modelName(models, runtime.model, runtime.connection.mock ? undefined : { answered }),
          mode: runtime.local.mode,
          project,
          usage,
        },
        painter,
      ));
  const liveGaps: boolean[] = [];
  liveBlocks.reduce<BlockKind | null>((before, block) => {
    liveGaps.push(gapBetween(before, block.kind, painter));
    return block.kind;
  }, live?.last ?? null);
  return (
    <Box flexDirection="column">
      <Static key={staticKey} items={[...entries]}>
        {(entry) => (
          <Box
            key={entry.id}
            flexDirection="column"
            marginTop={entry.kind === 'user' || (entry.kind === 'block' && entry.gap) ? 1 : 0}
            marginBottom={entry.kind === 'user' ? 1 : 0}
          >
            {entry.kind === 'user' ? (
              // What you asked, behind a muted thread down every line of it.
              <Text>
                {entry.text
                  .split('\n')
                  .map((line) => `${painter.muted(painter.glyphs.thread)} ${line}`)
                  .join('\n')}
              </Text>
            ) : (
              <Text>{entry.text}</Text>
            )}
          </Box>
        )}
      </Static>
      {live === null ? null : (
        <Box flexDirection="column">
          {liveBlocks.map((block, index) => (
            <Box key={index} marginTop={liveGaps[index] === true ? 1 : 0}>
              <Text>{block.text}</Text>
            </Box>
          ))}
          {livePlan === null ? null : <Text>{livePlan}</Text>}
          {pending === null && livePlan === null && liveBlocks.at(-1)?.kind !== 'prose' ? (
            <Text>{painter.muted(`${painter.glyphs.thinking} ${say('tui.working')}`)}</Text>
          ) : null}
        </Box>
      )}
      {pending === null ? null : (
        <Box marginTop={1}>
          <PermissionPrompt
            request={pending.request}
            mode={runtime.local.mode}
            painter={painter}
            width={width}
            onAnswer={pending.answer}
            call={pending.call}
          />
        </Box>
      )}
      <Box marginTop={painter.tinted ? 0 : 1}>
        <Text>{inputBar(editorActive ? editor : null, painter, width)}</Text>
      </Box>
      <Text>{statusBar(left, painter.muted(say('tui.keys')), painter, width)}</Text>
    </Box>
  );
}
