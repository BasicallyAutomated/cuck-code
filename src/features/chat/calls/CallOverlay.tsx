/**
 * Calls over the whole app (capability `media.calls`; the chat manifest's overlay, so a call survives navigation):
 * composition of library parts over the CallController (./call-controller.ts):
 *  - a call ringing: IncomingCall (Accept, Accept without video, Decline);
 *  - a call in progress: CallStage with a CallGrid of CallTiles (the user's own first, mirrored; a shared screen
 *    takes the stage) and CallControls (mute, camera on video calls, share screen with `media.screenShare` where the
 *    platform can, leave); Minimise (Close, Escape) folds it into a CallDock that floats over every tab;
 *  - what went wrong (the camera refused, the call failed) and a call ending, as toasts.
 * The people come from the call's conversation (names and pictures), loaded like the chat loads it.
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { Call, Conversation, Id, Participant } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { initialsOf, useLocalPerson } from '../../../app/shell/account/local-person.ts';
import { t } from '../../../copy/index.ts';
import {
  CallDock,
  CallGrid,
  CallStage,
  CallTile,
  ElapsedTime,
  IncomingCall,
  useToast,
  type CallControlSpec,
  type CallPerson,
} from '@cuckcode/ui';
import { conversationQueryOptions } from '../state/queries.ts';
import { getCallController, type CallController, type CallSnapshot } from './call-controller.ts';

export function Overlay() {
  const services = useServices();
  const controller = getCallController(services);
  return controller === null ? null : <Calls controller={controller} />;
}

function Calls({ controller }: { readonly controller: CallController }) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const toast = useToast();
  const { api } = useServices();
  const person = useLocalPerson();
  const { call } = snapshot;
  const conversation = useQuery({
    ...conversationQueryOptions(api, call?.conversationId ?? ''),
    enabled: call !== null,
  });

  // Incoming calls ring from anywhere in the app.
  useEffect(() => controller.listen(), [controller]);

  useEffect(() => {
    if (snapshot.notice === null) return;
    const reason = t(`errors.code.${snapshot.failure ?? 'unknown'}`);
    const title =
      snapshot.notice === 'refused'
        ? t('chat.calls.refused')
        : snapshot.notice === 'screenRefused'
          ? t('chat.calls.screenRefused')
          : snapshot.notice === 'busy'
            ? t('chat.calls.busy')
            : t('chat.calls.failed', { reason });
    toast.show({ title, tone: snapshot.notice === 'failed' ? 'danger' : 'warning' });
    controller.dismissNotice();
  }, [controller, snapshot.notice, snapshot.failure, toast]);

  useEffect(() => {
    if (snapshot.ended !== null) toast.show({ title: t('chat.calls.ended') });
  }, [snapshot.ended, toast]);

  if (call === null) return null;
  const people = peopleOf(call, conversation.data, snapshot.self);
  const title = conversation.data?.title ?? t('chat.calls.connecting');

  if (snapshot.phase === 'incoming') {
    return (
      <IncomingCall
        open
        title={title}
        people={people}
        media={call.media}
        onAccept={() => {
          void controller.accept(true);
        }}
        {...(call.media === 'video'
          ? {
              onAcceptAudio: () => {
                void controller.accept(false);
              },
            }
          : {})}
        onDecline={() => {
          void controller.decline();
        }}
      />
    );
  }

  const controls = controlsOf(controller, snapshot);
  const detail =
    call.answeredAt === null ? (
      t('chat.calls.ringing')
    ) : (
      <ElapsedTime since={Date.parse(call.answeredAt)} label={t('chat.calls.length')} />
    );
  const tiles = tilesOf(call, snapshot, people, person.data?.displayName);

  if (snapshot.minimized) {
    const [first] = tiles.others;
    return (
      <CallDock
        label={t('chat.calls.minimized', { name: title })}
        title={title}
        detail={detail}
        {...(first === undefined ? {} : { preview: <CallTile {...withoutKey(first)} size="mini" /> })}
        // The dock keeps the two a call cannot do without; the rest is one Expand away.
        controls={controls.filter((control) => control.id === 'mute' || control.id === 'leave')}
        onExpand={() => {
          controller.expand();
        }}
      />
    );
  }

  return (
    <CallStage
      open
      onMinimize={() => {
        controller.minimize();
      }}
      title={t('chat.calls.titleWith', { name: title })}
      detail={detail}
      controls={controls}
      controlsLabel={t('chat.calls.controls')}
    >
      <CallGrid
        label={t('chat.calls.participants')}
        count={tiles.others.length + 1}
        {...(tiles.featured === null ? {} : { featured: <CallTile {...withoutKey(tiles.featured)} size="featured" /> })}
      >
        <CallTile {...withoutKey(tiles.self)} />
        {tiles.others.map(({ key, ...tile }) => (
          <CallTile key={key} {...tile} />
        ))}
      </CallGrid>
    </CallStage>
  );
}

/** The call's people other than the user, named and pictured from the conversation. */
function peopleOf(call: Call, conversation: Conversation | undefined, self: Id | null): CallPerson[] {
  const byId = new Map<Id, Participant>((conversation?.participants ?? []).map((person) => [person.id, person]));
  return call.participants
    .filter((person) => person.personId !== self)
    .map((person) => {
      const known = byId.get(person.personId);
      const name = known?.displayName ?? person.personId;
      return { id: person.personId, name, avatar: { initials: initialsOf(name) } };
    });
}

type TileProps = Parameters<typeof CallTile>[0] & { readonly key: string };

/** A tile's props without its list key. */
function withoutKey({ key: _key, ...tile }: TileProps): Parameters<typeof CallTile>[0] {
  return tile;
}

function tilesOf(call: Call, snapshot: CallSnapshot, people: readonly CallPerson[], selfName: string | undefined) {
  const names = new Map(people.map((person) => [person.id, person]));
  const self: TileProps = {
    key: 'self',
    name: selfName ?? t('chat.message.you'),
    stream: snapshot.local,
    video: snapshot.camera,
    self: true,
    muted: snapshot.muted,
    speaking: snapshot.selfSpeaking,
  };
  const others: TileProps[] = call.participants
    .filter((person) => person.personId !== snapshot.self && (person.state === 'joined' || person.state === 'ringing'))
    .map((person) => {
      const remote = snapshot.remote.get(person.personId);
      const known = names.get(person.personId);
      return {
        key: person.personId,
        name: known?.name ?? person.personId,
        ...(known?.avatar === undefined ? {} : { avatar: known.avatar }),
        stream: remote?.camera ?? null,
        video: person.camera,
        muted: person.muted,
        speaking: snapshot.speaking.has(person.personId),
        audible: true,
        ...(person.state === 'ringing' ? { status: t('chat.calls.ringing') } : {}),
      };
    });
  const sharer = call.participants.find((person) => person.screen && person.personId !== snapshot.self);
  const featured: TileProps | null =
    snapshot.screen !== null
      ? { key: 'screen-self', name: selfName ?? t('chat.message.you'), stream: snapshot.screen, kind: 'screen' }
      : sharer !== undefined && snapshot.remote.get(sharer.personId)?.screen
        ? {
            key: `screen-${sharer.personId}`,
            name: names.get(sharer.personId)?.name ?? sharer.personId,
            stream: snapshot.remote.get(sharer.personId)?.screen ?? null,
            kind: 'screen',
          }
        : null;
  return { self, others, featured };
}

function controlsOf(controller: CallController, snapshot: CallSnapshot): CallControlSpec[] {
  const video = snapshot.call?.media === 'video';
  return [
    {
      id: 'mute',
      icon: snapshot.muted ? 'micOff' : 'mic',
      label: snapshot.muted ? t('chat.calls.unmute') : t('chat.calls.mute'),
      pressed: snapshot.muted,
      onPress: () => {
        controller.toggleMute();
      },
    },
    ...(video
      ? [
          {
            id: 'camera',
            icon: snapshot.camera ? 'video' : 'videoOff',
            label: snapshot.camera ? t('chat.calls.cameraOff') : t('chat.calls.cameraOn'),
            pressed: !snapshot.camera,
            onPress: () => {
              controller.toggleCamera();
            },
          } satisfies CallControlSpec,
        ]
      : []),
    ...(CAPABILITIES.media.screenShare && controller.canShareScreen
      ? [
          {
            id: 'screen',
            icon: snapshot.screen === null ? 'screenShare' : 'screenShareOff',
            label: snapshot.screen === null ? t('chat.calls.shareScreen') : t('chat.calls.stopSharing'),
            pressed: snapshot.screen !== null,
            onPress: () => {
              void controller.toggleScreen();
            },
          } satisfies CallControlSpec,
        ]
      : []),
    {
      id: 'leave',
      icon: 'callEnd',
      label: t('chat.calls.leave'),
      tone: 'danger',
      onPress: () => {
        void controller.leave();
      },
    },
  ];
}
