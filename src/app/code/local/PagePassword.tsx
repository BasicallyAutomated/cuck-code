/**
 * Settings › Open on my network, on the page itself (2026-11-19): a browser on the page the desktop app serves on
 * the person's network can change that page's password, and nothing else of its door. It takes the place of the
 * notice (./NetworkSection.tsx). The current password is asked again; the new one
 * follows the same rules as the desktop's dialog (8 characters at least, typed twice), checked here before anything
 * is sent and again by the gateway (server/core/lan/page-password.ts). After a change, every other signed-in browser
 * is signed out, and this one stays in.
 */
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useCopy } from '../../../copy/index.ts';
import type { LanPagePasswordRefusal, PlatformLanPage } from '../../../platform/index.ts';
import {
  Button,
  Callout,
  Card,
  Form,
  Heading,
  PasswordField,
  SettingRow,
  Stack,
  Text,
  type FormFieldError,
} from '@cuckcode/ui';

const MIN_LENGTH = 8;
const MAX_LENGTH = 200;
const FIELDS = { current: 'lan-page-current', password: 'lan-page-password', confirm: 'lan-page-confirm' } as const;
const HEADING = 'lan-page-password-heading';

/** Which field a refusal belongs to, if any (the rest are said above the form). */
const FIELD_OF: Partial<Record<LanPagePasswordRefusal, string>> = {
  'wrong-password': FIELDS.current,
  'password-length': FIELDS.password,
  mismatch: FIELDS.confirm,
};

const refusalOf = (reason: unknown): LanPagePasswordRefusal => {
  const message = reason instanceof Error ? reason.message : '';
  const known: readonly LanPagePasswordRefusal[] = [
    'wrong-origin',
    'json-required',
    'no-password',
    'signed-out',
    'locked',
    'too-large',
    'invalid',
    'wrong-password',
    'password-length',
    'mismatch',
  ];
  return known.find((code) => code === message) ?? 'failed';
};

export function PagePassword({ lanPage }: { readonly lanPage: PlatformLanPage }) {
  const t = useCopy();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const [problem, setProblem] = useState<LanPagePasswordRefusal | null>(null);
  const [changed, setChanged] = useState(false);
  const change = useMutation({
    mutationFn: () => lanPage.changePassword({ current, password, confirm }),
    onSuccess: () => {
      setCurrent('');
      setPassword('');
      setConfirm('');
      setChanged(true);
    },
    onError: (reason) => {
      const code = refusalOf(reason);
      const field = FIELD_OF[code];
      if (field === undefined) setProblem(code);
      else setErrors([{ fieldId: field, message: t(`localMode.network.page.refused.${code}`) }]);
    },
  });

  const submit = () => {
    setChanged(false);
    setProblem(null);
    const found: FormFieldError[] = [];
    if (current.length === 0) {
      found.push({ fieldId: FIELDS.current, message: t('localMode.network.page.currentMissing') });
    }
    if (password.length < MIN_LENGTH || password.length > MAX_LENGTH) {
      found.push({ fieldId: FIELDS.password, message: t('localMode.network.page.refused.password-length') });
    } else if (password !== confirm) {
      found.push({ fieldId: FIELDS.confirm, message: t('localMode.network.page.refused.mismatch') });
    }
    setErrors(found);
    if (found.length === 0) change.mutate();
  };
  const errorOf = (id: string) => errors.find((error) => error.fieldId === id)?.message;
  const field = (id: string) => {
    const error = errorOf(id);
    return error === undefined ? {} : { error };
  };

  return (
    <SettingRow>
      <Card variant="outline" aria-labelledby={HEADING}>
        <Stack gap="3">
          <Heading level={3} size="sm" id={HEADING}>
            {t('localMode.network.page.title')}
          </Heading>
          <Text tone="muted">{t('localMode.network.page.intro')}</Text>
          {changed ? <Callout tone="success">{t('localMode.network.page.changed')}</Callout> : null}
          {problem === null ? null : <Callout tone="danger">{t(`localMode.network.page.refused.${problem}`)}</Callout>}
          <Form label={t('localMode.network.page.title')} onSubmit={submit} errors={errors} summaryHeadingLevel={3}>
            <Stack gap="3">
              <PasswordField
                id={FIELDS.current}
                autoComplete="current-password"
                label={t('localMode.network.page.current')}
                value={current}
                onChange={setCurrent}
                required
                {...field(FIELDS.current)}
              />
              <PasswordField
                id={FIELDS.password}
                autoComplete="new-password"
                label={t('localMode.network.page.password')}
                description={t('localMode.network.page.passwordDescription')}
                value={password}
                onChange={setPassword}
                required
                {...field(FIELDS.password)}
              />
              <PasswordField
                id={FIELDS.confirm}
                autoComplete="new-password"
                label={t('localMode.network.dialog.confirm')}
                value={confirm}
                onChange={setConfirm}
                required
                {...field(FIELDS.confirm)}
              />
              <Button type="submit" loading={change.isPending}>
                {t('localMode.network.page.submit')}
              </Button>
            </Stack>
          </Form>
        </Stack>
      </Card>
    </SettingRow>
  );
}
