/** Working together (A5.7): who is here now, and handing the session to a colleague who accepts first. */
import { useState } from 'react';
import {
  Avatar,
  Badge,
  Button,
  Inline,
  ListRow,
  RowList,
  Select,
  SettingsSection,
  Stack,
  StateView,
  Text,
  TextField,
  useToast,
} from '@cuckcode/ui';
import { useCopy } from '../../../../copy/index.ts';
import { useLoaded } from './useLoaded.ts';
import { useWorkTogether, type SourceMode, type TogetherView } from './source.ts';

export function TogetherSection({ sessionId }: { readonly sessionId: string }) {
  const t = useCopy();
  const source = useWorkTogether();
  const [state, reload] = useLoaded(['together', sessionId], () => source.together(sessionId));
  return (
    <SettingsSection id="code-together" title={t('code.together.label')} description={t('code.together.intro')}>
      <StateView
        state={state}
        label={t('code.together.label')}
        errorTitle={t('code.together.errorTitle')}
        loading={<Text tone="muted">{t('code.together.loading')}</Text>}
      >
        {(data) => <Together data={data} sessionId={sessionId} onChanged={reload} />}
      </StateView>
    </SettingsSection>
  );
}

function Together({
  data,
  sessionId,
  onChanged,
}: {
  readonly data: TogetherView;
  readonly sessionId: string;
  readonly onChanged: () => void;
}) {
  const t = useCopy();
  const toast = useToast();
  const source = useWorkTogether();
  const [to, setTo] = useState(data.colleagues[0]?.userId ?? '');
  const [note, setNote] = useState('');
  const modeName = (mode: SourceMode) => t(`code.together.mode.${mode}`);
  const others = data.people.length <= 1;
  const refusal = (reason: string) => {
    const key = `code.together.refusal.${reason}` as const;
    return t(key as 'code.together.refusal.self');
  };
  return (
    <Stack gap="3">
      {data.incoming === null ? null : (
        <div role="group" aria-label={t('code.together.incoming', { name: data.incoming.fromName })}>
          <Stack gap="2">
            <Text>{t('code.together.incoming', { name: data.incoming.fromName })}</Text>
            {data.incoming.note === '' ? null : <Text tone="muted">{data.incoming.note}</Text>}
            <Text tone="muted">
              {data.incoming.sessionMode === data.incoming.receiverMode
                ? t('code.together.willRunIn', { mode: modeName(data.incoming.receiverMode) })
                : t('code.together.lowered', {
                    from: modeName(data.incoming.sessionMode),
                    mode: modeName(data.incoming.receiverMode),
                  })}
            </Text>
            <Inline gap="2" wrap>
              <Button
                onClick={() => {
                  const offerId = data.incoming?.id ?? '';
                  void source.accept(offerId).then((result) => {
                    if (result.ok)
                      toast.show({
                        title: t('code.together.accepted', { mode: modeName(result.mode) }),
                        tone: 'success',
                      });
                    else toast.show({ title: refusal(result.reason), tone: 'danger' });
                    onChanged();
                  });
                }}
              >
                {t('code.together.accept')}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  void source.decline(data.incoming?.id ?? '').then(onChanged);
                }}
              >
                {t('code.together.decline')}
              </Button>
            </Inline>
          </Stack>
        </div>
      )}
      <RowList
        label={t('code.together.here')}
        isEmpty={others && data.people.length === 0}
        empty={t('code.together.onlyYou')}
      >
        {data.people.map((person) => (
          <ListRow
            key={person.userId}
            title={person.name}
            leading={
              <Avatar label={t('code.together.person', { name: person.name })} initials={person.name.slice(0, 1)} />
            }
            badges={
              person.file === null ? undefined : (
                <Badge tone="neutral">{t('code.together.onFile', { file: person.file })}</Badge>
              )
            }
          />
        ))}
      </RowList>
      {/* Nobody listed: the list's empty line already says so. */}
      {others && data.people.length > 0 ? <Text tone="muted">{t('code.together.onlyYou')}</Text> : null}
      {data.colleagues.length === 0 ? null : (
        <Stack gap="2">
          <Text weight="semibold">{t('code.together.handoffTitle')}</Text>
          <Text tone="muted">{t('code.together.handoffDescription')}</Text>
          <Select
            label={t('code.together.colleague')}
            value={to}
            options={data.colleagues.map((person) => ({
              value: person.userId,
              label: t('code.together.person', { name: person.name }),
            }))}
            onChange={setTo}
          />
          <TextField label={t('code.together.note')} value={note} onChange={setNote} />
          <div>
            <Button
              variant="secondary"
              disabled={to === ''}
              onClick={() => {
                const name = data.colleagues.find((person) => person.userId === to)?.name ?? '';
                void source.offer(sessionId, to, note).then((result) => {
                  if (result.ok) toast.show({ title: t('code.together.offered', { name }), tone: 'success' });
                  else
                    toast.show({
                      title: t('code.together.offerFailed', { reason: refusal(result.reason) }),
                      tone: 'danger',
                    });
                  onChanged();
                });
              }}
            >
              {t('code.together.offer')}
            </Button>
          </div>
        </Stack>
      )}
    </Stack>
  );
}
