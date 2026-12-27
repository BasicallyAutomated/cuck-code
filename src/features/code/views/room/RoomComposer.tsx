/**
 * Posting to the room as a person: a message, a need, a block or a hand-off, or a claim of a machine, a path or a
 * resource for some minutes (an allocation to an agent for someone who works on the project). A claim someone else
 * holds answers who holds it and until when, under the form.
 */
import { Button, Form, Heading, Inline, NumberField, Select, Stack, Text, TextArea, TextField } from '@cuckcode/ui';
import { useState } from 'react';
import type {
  RoomPost,
  RoomPostRequest,
  RoomResourceKind,
  RoomScope,
  RoomView,
} from '../../../../api/contract/index.ts';
import { formatDate } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useRoomControls } from './use-room.ts';
import { resourceText } from './words.ts';

type ComposerKind = 'text' | 'need' | 'block' | 'handoff' | 'claim' | 'allocation';
const RESOURCE_KINDS = ['machine', 'path', 'resource'] as const satisfies readonly RoomResourceKind[];

export function RoomComposer(props: {
  readonly projectId: string;
  readonly scope: RoomScope;
  readonly view: RoomView;
}) {
  const t = useCopy();
  const controls = useRoomControls(props.projectId, props.scope);
  const [kind, setKind] = useState<ComposerKind>('text');
  const [text, setText] = useState('');
  const [resourceKind, setResourceKind] = useState<RoomResourceKind>('machine');
  const [resource, setResource] = useState('');
  const [minutes, setMinutes] = useState<number | null>(30);
  const agents = props.view.agents;
  const [forSession, setForSession] = useState(agents[0]?.sessionId ?? '');
  const [heldBy, setHeldBy] = useState<RoomPost | null>(null);
  const holds = kind === 'claim' || kind === 'allocation';
  const kinds: readonly ComposerKind[] = [
    'text',
    'need',
    'block',
    'handoff',
    'claim',
    ...(props.view.canLead && agents.length > 0 ? (['allocation'] as const) : []),
  ];
  const ready = holds
    ? resource.trim() !== '' && minutes !== null && (kind === 'claim' || forSession !== '')
    : text.trim() !== '';

  function request(): RoomPostRequest {
    const name = { kind: resourceKind, name: resource.trim() };
    const note = text.trim() === '' ? {} : { text: text.trim() };
    if (kind === 'claim') return { scope: props.scope, kind, resource: name, minutes: minutes ?? 30, ...note };
    if (kind === 'allocation') {
      return { scope: props.scope, kind, resource: name, minutes: minutes ?? 30, forSessionId: forSession, ...note };
    }
    if (kind === 'text') return { scope: props.scope, kind, text: text.trim() };
    return {
      scope: props.scope,
      kind,
      text: text.trim(),
      ...(resource.trim() === '' ? {} : { resource: name }),
    };
  }

  return (
    <Form
      label={t('room.composer.title')}
      onSubmit={() => {
        if (!ready) return;
        controls.post.mutate(request(), {
          onSuccess: (result) => {
            setHeldBy(result.heldBy);
            if (result.post !== null) {
              setText('');
              setResource('');
            }
          },
        });
      }}
    >
      <Stack gap="3">
        <Heading level={3} size="sm">
          {t('room.composer.title')}
        </Heading>
        <Select<ComposerKind>
          id="room-kind"
          label={t('room.composer.kind')}
          value={kind}
          onChange={(value) => {
            setKind(value);
            setHeldBy(null);
          }}
          options={kinds.map((value) => ({ value, label: t(`room.kind.${value}`) }))}
        />
        <TextArea
          id="room-text"
          label={holds ? t('room.composer.note') : t('room.composer.text')}
          value={text}
          onChange={setText}
          rows={2}
          required={!holds}
        />
        {kind === 'text' ? null : (
          <Inline gap="3" wrap>
            <Select<RoomResourceKind>
              id="room-resource-kind"
              label={t('room.composer.resourceKind')}
              value={resourceKind}
              onChange={setResourceKind}
              options={RESOURCE_KINDS.map((value) => ({ value, label: t(`room.resourceKind.${value}`) }))}
            />
            <TextField
              id="room-resource"
              label={t('room.composer.resource')}
              description={t('room.composer.resourceHelp')}
              value={resource}
              onChange={setResource}
              autoComplete="off"
              required={holds}
            />
            {holds ? (
              <NumberField
                id="room-minutes"
                label={t('room.composer.minutes')}
                value={minutes}
                onChange={setMinutes}
                min={1}
                max={480}
              />
            ) : null}
          </Inline>
        )}
        {kind === 'allocation' ? (
          <Select<string>
            id="room-for-agent"
            label={t('room.composer.forAgent')}
            value={forSession}
            onChange={setForSession}
            options={agents.map((agent) => ({
              value: agent.sessionId,
              label: t('room.agentOption', { name: agent.name }),
            }))}
          />
        ) : null}
        {heldBy?.resource == null ? null : (
          <Text size="sm" tone="warning">
            {t('room.composer.heldBy', {
              name: heldBy.forAgent ?? heldBy.author.name,
              resource: resourceText(heldBy.resource),
              time: heldBy.expiresAt === null ? '' : formatDate(heldBy.expiresAt),
            })}
          </Text>
        )}
        <Inline gap="2" align="center">
          <Button type="submit" icon="send" disabled={!ready} loading={controls.post.isPending}>
            {t('room.composer.send')}
          </Button>
        </Inline>
        <Text size="sm" tone="subtle">
          {t('room.informs')}
        </Text>
      </Stack>
    </Form>
  );
}
