/**
 * The "Calls" gallery section, made by pnpm new:component --section calls: a call's parts (CallTile, CallGrid,
 * CallControls, CallerIdentity, CallLogEntry, ElapsedTime, MediaStreamView) and its surfaces (IncomingCall, CallDock,
 * CallStage), which open on a button so the section's screenshot stays the page. No camera here: tiles show avatars (a
 * live stream is the app's).
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  Box,
  Grid,
  Button,
  CallControls,
  CallDock,
  CallerIdentity,
  CallGrid,
  CallLogEntry,
  CallStage,
  CallTile,
  ElapsedTime,
  IncomingCall,
  MediaStreamView,
  Stack,
  type CallControlSpec,
  type CallPerson,
} from '@cuckcode/ui';

const noop = (): void => undefined;

/** A fixed clock and start: the timers read 4:12 in every screenshot. */
const STARTED = 0;
const FIXED_NOW = (): number => 252_000;

const SAM: CallPerson = {
  id: 'sam',
  name: t('gallery.calls.callTile.sam'),
  avatar: { initials: 'SR', tone: 'accent' },
};
const ADA: CallPerson = {
  id: 'ada',
  name: t('gallery.calls.callTile.ada'),
  avatar: { initials: 'AL', tone: 'success' },
};
const GRACE: CallPerson = {
  id: 'grace',
  name: t('gallery.calls.callTile.grace'),
  avatar: { initials: 'GH', tone: 'warning' },
};

function controls(onLeave: () => void): readonly CallControlSpec[] {
  return [
    { id: 'mute', icon: 'micOff', label: t('gallery.calls.callControls.mute'), pressed: true, onPress: noop },
    { id: 'camera', icon: 'video', label: t('gallery.calls.callControls.camera'), pressed: false, onPress: noop },
    { id: 'share', icon: 'screenShare', label: t('gallery.calls.callControls.share'), pressed: false, onPress: noop },
    { id: 'leave', icon: 'callEnd', label: t('gallery.calls.callControls.leave'), tone: 'danger', onPress: onLeave },
  ];
}

function Tiles() {
  return (
    <>
      <CallTile name={SAM.name} avatar={SAM.avatar ?? {}} speaking />
      <CallTile name={ADA.name} avatar={ADA.avatar ?? {}} muted />
      <CallTile name={GRACE.name} avatar={GRACE.avatar ?? {}} self muted />
    </>
  );
}

function IncomingDemo() {
  const [open, setOpen] = useState(false);
  const close = (): void => {
    setOpen(false);
  };
  return (
    <>
      <Button
        variant="secondary"
        icon="callIncoming"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('gallery.calls.incomingCall.open')}
      </Button>
      <IncomingCall
        open={open}
        title={SAM.name}
        people={[SAM]}
        media="video"
        onAccept={close}
        onAcceptAudio={close}
        onDecline={close}
      />
    </>
  );
}

function DockDemo() {
  const [shown, setShown] = useState(false);
  return (
    <>
      <Button
        variant="secondary"
        icon="minimize"
        onClick={() => {
          setShown(!shown);
        }}
      >
        {shown ? t('gallery.calls.callDock.hide') : t('gallery.calls.callDock.show')}
      </Button>
      {shown ? (
        <CallDock
          label={t('gallery.calls.callDock.label')}
          title={SAM.name}
          detail={<ElapsedTime since={STARTED} now={FIXED_NOW} label={t('gallery.calls.elapsedTime.label')} />}
          preview={<CallTile name={SAM.name} avatar={SAM.avatar ?? {}} size="mini" speaking />}
          controls={controls(() => {
            setShown(false);
          })}
          onExpand={() => {
            setShown(false);
          }}
        />
      ) : null}
    </>
  );
}

function StageDemo() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="secondary"
        icon="video"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('gallery.calls.callStage.open')}
      </Button>
      <CallStage
        open={open}
        onMinimize={() => {
          setOpen(false);
        }}
        title={t('gallery.calls.callStage.title')}
        detail={<ElapsedTime since={STARTED} now={FIXED_NOW} label={t('gallery.calls.elapsedTime.label')} />}
        controls={controls(() => {
          setOpen(false);
        })}
        controlsLabel={t('gallery.calls.callControls.label')}
      >
        <CallGrid label={t('gallery.calls.callGrid.label')} count={3}>
          <Tiles />
        </CallGrid>
      </CallStage>
    </>
  );
}

export function CallsSection() {
  return (
    <GallerySection name="calls" title={t('gallery.calls.title')}>
      <Specimen caption={t('gallery.calls.callTile.caption')}>
        <Stack gap="3">
          <Grid minColumn="md" gap="3">
            <CallTile name={SAM.name} avatar={SAM.avatar ?? {}} speaking />
            <CallTile name={ADA.name} avatar={ADA.avatar ?? {}} muted status={t('gallery.calls.callTile.ringing')} />
          </Grid>
          <CallTile name={GRACE.name} avatar={GRACE.avatar ?? {}} size="mini" self />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.calls.callGrid.caption')}>
        <CallGrid label={t('gallery.calls.callGrid.label')} count={3}>
          <Tiles />
        </CallGrid>
      </Specimen>
      <Specimen caption={t('gallery.calls.callControls.caption')}>
        <CallControls label={t('gallery.calls.callControls.label')} controls={controls(noop)} />
      </Specimen>
      <Specimen caption={t('gallery.calls.callerIdentity.caption')}>
        <Stack gap="4">
          <CallerIdentity
            title={SAM.name}
            people={[SAM]}
            detail={<ElapsedTime since={STARTED} now={FIXED_NOW} label={t('gallery.calls.callerIdentity.timer')} />}
          />
          <CallerIdentity
            title={t('gallery.calls.callerIdentity.group')}
            people={[SAM, ADA, GRACE]}
            detail={t('gallery.calls.callerIdentity.detail')}
            size="lg"
          />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.calls.callLogEntry.caption')}>
        <Stack gap="2" align="start">
          <CallLogEntry media="video" outcome="completed" direction="outgoing" durationMs={252_000} />
          <CallLogEntry
            media="audio"
            outcome="missed"
            direction="incoming"
            action={{ label: t('gallery.calls.callLogEntry.callBack'), icon: 'phone', onPress: noop }}
          />
          <CallLogEntry media="video" outcome="declined" direction="outgoing" />
          <CallLogEntry
            media="video"
            outcome="ongoing"
            direction="incoming"
            action={{ label: t('gallery.calls.callLogEntry.join'), icon: 'video', onPress: noop }}
          />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.calls.elapsedTime.caption')}>
        <ElapsedTime since={STARTED} now={FIXED_NOW} label={t('gallery.calls.elapsedTime.label')} />
      </Specimen>
      <Specimen caption={t('gallery.calls.mediaStreamView.caption')}>
        <Box radius="container">
          <MediaStreamView stream={null} />
        </Box>
      </Specimen>
      <Specimen caption={t('gallery.calls.incomingCall.caption')}>
        <IncomingDemo />
      </Specimen>
      <Specimen caption={t('gallery.calls.callDock.caption')}>
        <DockDemo />
      </Specimen>
      <Specimen caption={t('gallery.calls.callStage.caption')}>
        <StageDemo />
      </Specimen>
      {/* @gen:specimens:calls */}
    </GallerySection>
  );
}
