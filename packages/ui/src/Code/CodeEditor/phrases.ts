/**
 * CodeMirror's own words (its "phrases": the search panel, the problems panel, folds, the merge view) from the copy
 * catalog, so the editor speaks the app's language and voice. Keys are CodeMirror's English source strings.
 */
import { EditorState, type Extension } from '@codemirror/state';
import { t } from '../../adapters/strings.ts';

export function codePhrases(): Extension {
  return EditorState.phrases.of({
    Find: t('ui.code.editor.phrases.find'),
    Replace: t('ui.code.editor.phrases.replace'),
    next: t('ui.code.editor.phrases.next'),
    previous: t('ui.code.editor.phrases.previous'),
    all: t('ui.code.editor.phrases.all'),
    'match case': t('ui.code.editor.phrases.matchCase'),
    regexp: t('ui.code.editor.phrases.regexp'),
    'by word': t('ui.code.editor.phrases.byWord'),
    replace: t('ui.code.editor.phrases.replaceOne'),
    'replace all': t('ui.code.editor.phrases.replaceAll'),
    close: t('ui.code.editor.phrases.close'),
    'current match': t('ui.code.editor.phrases.currentMatch'),
    'on line': t('ui.code.editor.phrases.onLine'),
    'replaced match on line $': t('ui.code.editor.phrases.replacedOne'),
    'replaced $ matches': t('ui.code.editor.phrases.replacedMany'),
    'Go to line': t('ui.code.editor.phrases.goToLine'),
    go: t('ui.code.editor.phrases.go'),
    Completions: t('ui.code.editor.phrases.completions'),
    Diagnostics: t('ui.code.editor.phrases.diagnostics'),
    'No diagnostics': t('ui.code.editor.phrases.noDiagnostics'),
    'folded code': t('ui.code.editor.phrases.foldedCode'),
    unfold: t('ui.code.editor.phrases.unfold'),
    'Fold line': t('ui.code.editor.phrases.foldLine'),
    'Unfold line': t('ui.code.editor.phrases.unfoldLine'),
    'Folded lines': t('ui.code.editor.phrases.foldedLines'),
    'Unfolded lines': t('ui.code.editor.phrases.unfoldedLines'),
    to: t('ui.code.editor.phrases.to'),
    'Control character': t('ui.code.editor.phrases.controlCharacter'),
    'Selection deleted': t('ui.code.editor.phrases.selectionDeleted'),
    Accept: t('ui.code.diff.accept'),
    Reject: t('ui.code.diff.reject'),
    'Revert this chunk': t('ui.code.diff.revertChunk'),
    '$ unchanged lines': t('ui.code.diff.unchangedLines'),
  });
}
