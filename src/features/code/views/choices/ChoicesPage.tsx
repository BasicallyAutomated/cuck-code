/**
 * /code?choices=<id> (A2c.6): one choice a session put to its person. Lazy: it is a chunk of its own, opened only
 * from a session's link.
 */
import { useNavigate } from 'react-router';
import { Button } from '@cuckcode/ui';
import { paths } from '../../../../app/route-paths.ts';
import { ShellPage } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import styles from '../../code.module.css';
import { ChoicesView } from './ChoicesView.tsx';

export function ChoicesPage({ choiceId }: { readonly choiceId: string }) {
  const t = useCopy();
  const navigate = useNavigate();
  const back = (
    <Button
      variant="ghost"
      icon="arrowLeft"
      onClick={() => {
        void navigate(paths.route('code'));
      }}
    >
      {t('code.choices.back')}
    </Button>
  );
  return (
    <ShellPage title={t('code.choices.title')} actions={back}>
      <div className={styles['content']}>
        <ChoicesView choiceId={choiceId} />
      </div>
    </ShellPage>
  );
}

export default ChoicesPage;
