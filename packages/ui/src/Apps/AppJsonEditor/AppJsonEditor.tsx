/**
 * AppJsonEditor — the whole document as JSON (the props' JSDoc in ../../types.ts says when to use it): a monospace
 * text area holding the document, Apply, and the reason Apply refused (not JSON; or not a valid app, its issues
 * listed). Until the text is edited it follows the document (an undo, an edit elsewhere); once edited it keeps the
 * person's text until Apply or Revert.
 */
import { useState } from 'react';
import { validateAppDocument, type AppDocument, type AppIssue } from '../../contract/index.ts';
import { t } from '../../adapters/strings.ts';
import type { AppJsonEditorProps } from '../../types.ts';
import { useAnnounce } from '../../Announcer/useAnnounce.ts';
import { Button } from '../../Button/Button.tsx';
import { Callout } from '../../Callout/Callout.tsx';
import { Inline } from '../../Inline/Inline.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { TextArea } from '../../TextArea/TextArea.tsx';
import { AppIssueList } from '../AppIssueList/AppIssueList.tsx';
import styles from './AppJsonEditor.module.css';

const toJson = (document: AppDocument): string => JSON.stringify(document, null, 2);

type Problem = { readonly kind: 'json' } | { readonly kind: 'invalid'; readonly issues: readonly AppIssue[] } | null;

interface Draft {
  /** The document the text was made from. */
  readonly base: AppDocument;
  readonly text: string;
  readonly edited: boolean;
}

export function AppJsonEditor({ document, onApply }: AppJsonEditorProps) {
  const announce = useAnnounce();
  const [draft, setDraft] = useState<Draft>(() => ({ base: document, text: toJson(document), edited: false }));
  const [problem, setProblem] = useState<Problem>(null);
  // Not edited: follow the document (adjusting state during render, not in an effect).
  if (draft.base !== document && !draft.edited) setDraft({ base: document, text: toJson(document), edited: false });

  const apply = (): void => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(draft.text);
    } catch {
      setProblem({ kind: 'json' });
      announce(t('ui.apps.json.notJson'), 'assertive');
      return;
    }
    const result = validateAppDocument(parsed);
    if (!result.ok) {
      setProblem({ kind: 'invalid', issues: result.issues });
      announce(t('ui.apps.json.invalid'), 'assertive');
      return;
    }
    setProblem(null);
    setDraft({ base: result.document, text: toJson(result.document), edited: false });
    onApply(result.document);
    announce(t('ui.apps.json.applied'));
  };

  return (
    <Stack gap="3">
      {problem?.kind === 'json' ? <Callout tone="danger">{t('ui.apps.json.notJson')}</Callout> : null}
      {problem?.kind === 'invalid' ? <AppIssueList issues={problem.issues} /> : null}
      <div className={styles['app-json-editor']} data-ui="app-json-editor">
        <TextArea
          label={t('ui.apps.json.label')}
          description={t('ui.apps.json.description')}
          mono
          rows={16}
          value={draft.text}
          onChange={(text) => {
            setDraft({ base: draft.base, text, edited: true });
          }}
        />
      </div>
      <Inline gap="2">
        <Button variant="secondary" onClick={apply} disabled={!draft.edited}>
          {t('ui.apps.json.apply')}
        </Button>
        <Button
          variant="ghost"
          disabled={!draft.edited}
          onClick={() => {
            setProblem(null);
            setDraft({ base: document, text: toJson(document), edited: false });
          }}
        >
          {t('ui.apps.json.revert')}
        </Button>
      </Inline>
    </Stack>
  );
}
