/**
 * A machine's notes (ledger A3.25): quirks, rules, what it can and cannot run, how to reach it — each with who wrote
 * it and when, an AI-written mark for an agent's, and a history that keeps every earlier text. Also what the machine
 * declares it has (A3.26) and the slots it holds back (A3.28).
 */
import { Badge, Button, Dialog, FormDialog, Heading, Inline, Stack, Text, TextArea } from '@cuckcode/ui';
import { useState } from 'react';
import type { FleetMachine, FleetMachineNote } from '../../../api/contract/index.ts';
import { formatCount } from '../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import { useNoteControls, useNoteHistory } from './use-notes.ts';
import { dateOf } from './words.ts';

type Editing = { readonly kind: 'add' } | { readonly kind: 'edit'; readonly note: FleetMachineNote } | null;

function NoteDialog(props: {
  readonly machine: FleetMachine;
  readonly editing: Editing;
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const controls = useNoteControls(props.machine.id);
  const note = props.editing?.kind === 'edit' ? props.editing.note : null;
  const [body, setBody] = useState(note?.body ?? '');
  const pending = controls.add.isPending || controls.edit.isPending;
  return (
    <FormDialog
      open={props.editing !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
      title={
        note === null
          ? t('fleet.ops.notes.dialogAdd', { machine: props.machine.label })
          : t('fleet.ops.notes.dialogEdit', { machine: props.machine.label })
      }
      submitLabel={t('fleet.ops.notes.save')}
      pending={pending}
      onSubmit={() => {
        const text = body.trim();
        if (text === '') return;
        if (note === null) controls.add.mutate(text, { onSuccess: props.onClose });
        else
          controls.edit.mutate({ noteId: note.id, body: text, revision: note.revision }, { onSuccess: props.onClose });
      }}
    >
      <TextArea label={t('fleet.ops.notes.field')} value={body} onChange={setBody} rows={4} required />
    </FormDialog>
  );
}

function HistoryDialog(props: {
  readonly machineId: string;
  readonly noteId: string | null;
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const history = useNoteHistory(props.machineId, props.noteId);
  return (
    <Dialog
      open={props.noteId !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
      title={t('fleet.ops.notes.dialogHistory')}
    >
      {history.status === 'error' ? (
        <Text size="sm" tone="danger">
          {t('fleet.ops.notes.historyFailed')}
        </Text>
      ) : (
        <Stack as="ol" gap="3">
          {(history.data?.revisions ?? []).map((revision) => (
            <li key={revision.revision}>
              <Stack gap="1">
                <Inline gap="2" wrap>
                  <Text size="sm" tone="subtle">
                    {t('fleet.ops.notes.revision', {
                      revision: formatCount(revision.revision),
                      author: revision.editedBy.name,
                      date: dateOf(revision.editedAt),
                    })}
                  </Text>
                  {revision.editedBy.ai ? <Badge tone="accent">{t('fleet.ops.notes.ai')}</Badge> : null}
                </Inline>
                <Text size="sm">{revision.body}</Text>
              </Stack>
            </li>
          ))}
        </Stack>
      )}
    </Dialog>
  );
}

export function MachineNotes({ machine }: { readonly machine: FleetMachine }) {
  const t = useCopy();
  const controls = useNoteControls(machine.id);
  const [editing, setEditing] = useState<Editing>(null);
  const [historyOf, setHistoryOf] = useState<string | null>(null);
  const notes = machine.notes ?? [];
  const slots = machine.slots;
  const features = machine.features ?? [];
  return (
    <Stack gap="2">
      <Heading level={3} size="sm">
        {t('fleet.ops.notes.title')}
      </Heading>
      {notes.length === 0 ? (
        <Text size="sm" tone="subtle">
          {t('fleet.ops.notes.none')}
        </Text>
      ) : (
        <Stack as="ul" gap="2">
          {notes.map((note) => (
            <li key={note.id}>
              <Stack gap="1">
                <Text size="sm">{note.body}</Text>
                <Inline gap="2" wrap>
                  {note.updatedBy.ai ? <Badge tone="accent">{t('fleet.ops.notes.ai')}</Badge> : null}
                  <Text size="sm" tone="subtle">
                    {t('fleet.ops.notes.byline', { author: note.updatedBy.name, date: dateOf(note.updatedAt) })}
                  </Text>
                  {note.revision > 1 ? (
                    <Text size="sm" tone="subtle">
                      {t('fleet.ops.notes.edited', { revision: formatCount(note.revision) })}
                    </Text>
                  ) : null}
                </Inline>
                <Inline gap="1" wrap>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setEditing({ kind: 'edit', note });
                    }}
                  >
                    {t('fleet.ops.notes.edit')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setHistoryOf(note.id);
                    }}
                  >
                    {t('fleet.ops.notes.history')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={controls.remove.isPending && controls.remove.variables === note.id}
                    onClick={() => {
                      controls.remove.mutate(note.id);
                    }}
                  >
                    {t('fleet.ops.notes.remove')}
                  </Button>
                </Inline>
              </Stack>
            </li>
          ))}
        </Stack>
      )}
      <Inline gap="2" wrap>
        <Button
          size="sm"
          variant="secondary"
          icon="plus"
          onClick={() => {
            setEditing({ kind: 'add' });
          }}
        >
          {t('fleet.ops.notes.add')}
        </Button>
      </Inline>
      <Inline gap="2" wrap>
        <Text size="sm" tone="subtle">
          {t('fleet.ops.features.label')}
        </Text>
        {features.length === 0 ? (
          <Text size="sm" tone="subtle">
            {t('fleet.ops.features.none')}
          </Text>
        ) : (
          features.map((feature) => (
            <Badge key={feature} tone="neutral">
              {feature as CopyText}
            </Badge>
          ))
        )}
      </Inline>
      {slots === undefined ? null : (
        <Inline gap="2" wrap>
          <Text size="sm" tone="subtle">
            {t('fleet.ops.slots.label')}
          </Text>
          {slots.kept === 0 && slots.interactive === 0 ? (
            <Text size="sm" tone="subtle">
              {t('fleet.ops.slots.none')}
            </Text>
          ) : null}
          {slots.kept > 0 ? (
            <Badge tone="neutral">{t('fleet.ops.slots.kept', { count: formatCount(slots.kept) })}</Badge>
          ) : null}
          {slots.interactive > 0 ? (
            <Badge tone="neutral">{t('fleet.ops.slots.interactive', { count: formatCount(slots.interactive) })}</Badge>
          ) : null}
        </Inline>
      )}
      {editing === null ? null : (
        <NoteDialog
          key={editing.kind === 'edit' ? editing.note.id : 'add'}
          machine={machine}
          editing={editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      <HistoryDialog
        machineId={machine.id}
        noteId={historyOf}
        onClose={() => {
          setHistoryOf(null);
        }}
      />
    </Stack>
  );
}
