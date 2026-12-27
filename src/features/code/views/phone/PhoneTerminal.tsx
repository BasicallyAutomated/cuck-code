/**
 * The phone's Terminal view (A2.38): the session's terminal, read only, with the phone key bar. It shows the active
 * terminal's scrollback (what the realtime channel replayed from its offset, A1.12) and then its live output; it
 * never types into it and never opens one.
 */
import { formatCount } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { EmptyState } from '@cuckcode/ui';
import { ReadOnlyTerminal } from '@cuckcode/chat-ui';
import { useWorkspace } from '../../state/workspace.ts';
import styles from './phone.module.css';

export function PhoneTerminal() {
  const t = useCopy();
  const { terminals } = useWorkspace();
  const index = terminals.terminals.findIndex((terminal) => terminal.id === terminals.activeId);
  const active = terminals.terminals[index] ?? terminals.terminals[0];
  if (active === undefined) {
    return (
      <div className={styles['center']}>
        <EmptyState icon="terminal" title={t('code.panel.noTerminal.title')} />
      </div>
    );
  }
  const name = t('code.panel.terminalName', { number: formatCount(Math.max(index, 0) + 1), shell: active.shell });
  return (
    <div className={styles['fill']}>
      <ReadOnlyTerminal key={active.id} label={name} initialOutput={active.scrollback()} source={active.output} />
    </div>
  );
}
