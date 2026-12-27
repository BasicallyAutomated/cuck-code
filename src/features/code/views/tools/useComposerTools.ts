/**
 * The Code tab composer's A2.17 entry points as a hook: `/model`, `/effort` and the `#` quick note (./composer.ts),
 * with the one-line notice each leaves under the transcript. The agent panel calls `command` for the registry's
 * `model.select` and `model.effort` and `note` before it sends a message (true: it was a note, nothing is sent).
 */
import { useState } from 'react';
import { AUTO_MODEL_ID } from '../../../../api/contract/index.ts';
import type { ApiClient } from '../../../../api/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import type { AgentController, AgentState } from '../../state/agent.ts';
import { addQuickNote, parseEffort, parseModel, parseQuickNote, type NoteBackend } from './composer.ts';

export interface ComposerNotice {
  readonly tone: 'info' | 'warning';
  readonly text: string;
}

export function useComposerTools(options: {
  readonly api: Pick<ApiClient, 'listModels'>;
  readonly backend: NoteBackend;
  readonly agent: Pick<AgentController, 'setChoice'>;
  readonly state: Pick<AgentState, 'choice'>;
}): {
  readonly notice: ComposerNotice | null;
  command(id: string, text: string): boolean;
  note(draft: string): boolean;
} {
  const t = useCopy();
  const [notice, setNotice] = useState<ComposerNotice | null>(null);
  const { api, backend, agent, state } = options;
  const router = t('code.agent.tools.routerChoice');
  const auto = t('code.agent.options.automatic');
  const showChoice = (modelId: string | null, effort: string | null): void => {
    const model = modelId === AUTO_MODEL_ID ? auto : (modelId ?? router);
    setNotice({ tone: 'info', text: t('code.agent.tools.choice', { model, effort: effort ?? router }) });
  };

  const pickModel = async (wanted: string): Promise<void> => {
    try {
      const listed = await api.listModels();
      const found = listed.models.find((model) => model.id === wanted || model.name === wanted);
      if (found === undefined) {
        setNotice({
          tone: 'warning',
          text: t('code.agent.tools.modelUnknown', {
            model: wanted,
            list: listed.models.map((model) => model.id).join(', '),
          }),
        });
        return;
      }
      agent.setChoice({ modelId: found.id });
      setNotice({ tone: 'info', text: t('code.agent.tools.modelSet', { model: found.name }) });
    } catch (error) {
      setNotice({ tone: 'warning', text: error instanceof Error ? error.message : String(error) });
    }
  };

  return {
    notice,
    command(id, text) {
      if (id === 'model.select') {
        const picked = parseModel(text);
        if (picked.kind === 'show') showChoice(state.choice.modelId, state.choice.effort);
        else if (picked.modelId === null) {
          agent.setChoice({ modelId: null });
          setNotice({ tone: 'info', text: t('code.agent.tools.modelSet', { model: router }) });
        } else if (picked.modelId === AUTO_MODEL_ID) {
          agent.setChoice({ modelId: AUTO_MODEL_ID });
          setNotice({ tone: 'info', text: t('code.agent.tools.autoSet') });
        } else void pickModel(picked.modelId);
        return true;
      }
      if (id === 'model.effort') {
        const effort = parseEffort(text);
        if (effort === 'show') showChoice(state.choice.modelId, state.choice.effort);
        else if (effort === 'invalid') setNotice({ tone: 'warning', text: t('code.agent.tools.effortInvalid') });
        else {
          agent.setChoice({ effort });
          setNotice({ tone: 'info', text: t('code.agent.tools.effortSet', { effort: effort ?? router }) });
        }
        return true;
      }
      return false;
    },
    note(draft) {
      const quick = parseQuickNote(draft);
      if (quick === null) return false;
      void addQuickNote(backend, quick).then(
        (added) => {
          setNotice({
            tone: 'info',
            text: t(added.created ? 'code.agent.tools.notedNew' : 'code.agent.tools.noted', { path: added.path }),
          });
        },
        (error: unknown) => {
          setNotice({
            tone: 'warning',
            text: t('code.agent.tools.noteFailed', { reason: error instanceof Error ? error.message : String(error) }),
          });
        },
      );
      return true;
    },
  };
}
