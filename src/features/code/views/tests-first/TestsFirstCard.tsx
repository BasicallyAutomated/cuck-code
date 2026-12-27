/**
 * The approval card of tests-first mode (A5.10): the tests the agent wrote, shown FAILING on the current code, to
 * approve as the specification, change with a note, or reject. Served from the api in the Code tab's side bar
 * (./panel.ts, ./ServedTestsFirst.tsx).
 */
import { useState } from 'react';
import {
  Badge,
  Button,
  Callout,
  Inline,
  ListRow,
  RowList,
  Stack,
  StateView,
  Text,
  TextArea,
  useToast,
} from '@cuckcode/ui';
import { useCopy } from '../../../../copy/index.ts';
import { useLoaded } from '../forks/useLoaded.ts';
import { useTestsFirst, type TestsFirstView } from './source.ts';

export function TestsFirstCard({ sessionId }: { readonly sessionId: string }) {
  const t = useCopy();
  const source = useTestsFirst();
  const [state, reload] = useLoaded(['tests-first', sessionId], () => source.get(sessionId));
  return (
    <StateView
      state={state}
      label={t('code.testsFirst.label')}
      errorTitle={t('code.testsFirst.errorTitle')}
      loading={<Text tone="muted">{t('code.testsFirst.loading')}</Text>}
      isEmpty={(data) => data === null}
      empty={{
        icon: 'archive',
        title: t('code.testsFirst.emptyTitle'),
        description: t('code.testsFirst.emptyDescription'),
      }}
    >
      {(data) => (data === null ? null : <Body sessionId={sessionId} view={data} onAnswered={reload} />)}
    </StateView>
  );
}

function Body(props: { readonly sessionId: string; readonly view: TestsFirstView; readonly onAnswered: () => void }) {
  const t = useCopy();
  const toast = useToast();
  const source = useTestsFirst();
  const { view } = props;
  const [note, setNote] = useState('');
  const asking = view.phase === 'awaiting_approval' || view.phase === 'reapproval';
  const send = (answer: Parameters<typeof source.answer>[1]): void => {
    void source.answer(props.sessionId, answer).then((result) => {
      if (result.ok) {
        setNote('');
        props.onAnswered();
      } else toast.show({ title: t('code.testsFirst.answerFailed', { reason: result.reason }), tone: 'danger' });
    });
  };
  return (
    <Stack gap="3">
      <Badge tone={asking ? 'warning' : 'neutral'}>{t(`code.testsFirst.phase.${view.phase}`)}</Badge>
      {view.phase === 'reapproval' ? (
        <Callout tone="warning" title={t('code.testsFirst.changedTitle')}>
          {t('code.testsFirst.changedBody', { files: view.changed.join(', ') })}
        </Callout>
      ) : null}
      {view.refusal === undefined || view.refusal === null ? null : (
        <Callout tone="warning">{t('code.testsFirst.refusal', { reason: view.refusal })}</Callout>
      )}
      {view.feedback === null ? null : (
        <Text tone="muted">{t('code.testsFirst.feedback', { note: view.feedback })}</Text>
      )}
      {view.tests.length === 0 ? null : (
        <RowList label={t('code.testsFirst.tests')}>
          {view.tests.map((test) => (
            <ListRow
              key={test.path}
              title={test.path}
              description={t('code.testsFirst.failing', { failed: test.failed, total: test.total })}
            />
          ))}
        </RowList>
      )}
      {asking ? (
        <Stack gap="2">
          <TextArea label={t('code.testsFirst.note')} value={note} onChange={setNote} rows={2} />
          <Inline gap="2">
            <Button
              onClick={() => {
                send({ kind: 'approve' });
              }}
            >
              {t('code.testsFirst.approve')}
            </Button>
            <Button
              disabled={note.trim() === ''}
              onClick={() => {
                send({ kind: 'edit', note: note.trim() });
              }}
            >
              {t('code.testsFirst.edit')}
            </Button>
            <Button
              disabled={note.trim() === ''}
              onClick={() => {
                send({ kind: 'reject', reason: note.trim() });
              }}
            >
              {t('code.testsFirst.reject')}
            </Button>
          </Inline>
        </Stack>
      ) : null}
    </Stack>
  );
}
