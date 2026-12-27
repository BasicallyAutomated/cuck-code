/**
 * Hub API 2.11 (2026-12-04): a page tunnel's `open` carries the hub's word for who the page is for
 * (`viewer { subject, name, email }`, ./worker-tunnel.ts › checkPageViewer). What must hold: a well-formed viewer is
 * taken (normalized), anything else makes the whole `open` malformed, a viewer on a worker's tunnel is refused, and a
 * 2.10 hub's open (no viewer) is taken exactly as before, with the version rule unchanged for it.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  APP_LINK_API_VERSION,
  APP_LINK_CAPABILITIES,
  APP_LINK_PAGE_VIEWER_EMAIL_MAX,
  APP_LINK_PAGE_VIEWER_NAME_MAX,
  APP_LINK_PAGE_VIEWER_SUBJECT_MAX,
  APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW,
  agreedCapabilities,
  appLinkCompatibility,
  appLinkSpeaks,
  checkPageViewer,
  checkWorkerTunnelDownFrame,
  HOSTED_VIEWER_LINK_VERSION,
  type AppLinkPageViewer,
} from './index.ts';

const ID = 'wt_AAAAAAAAAAAAAAAAAAAAAA';
const OPEN = {
  type: 'workerTunnel.open',
  tunnelId: ID,
  agentId: 'person-1',
  kind: 'page',
  window: APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW,
} as const;
const VIEWER = { subject: 'cm4f2k9x0000abcd', name: 'Ada Lovelace', email: 'ada@example.com' } as const;

// eslint-disable-next-line no-control-regex -- the invariant is about control characters
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const SUBJECT = /^[\w.:-]{1,200}$/;

/** What every viewer the checker answers satisfies, whatever it was given. */
function wellFormed(viewer: AppLinkPageViewer): boolean {
  return (
    SUBJECT.test(viewer.subject) &&
    viewer.name.length <= APP_LINK_PAGE_VIEWER_NAME_MAX &&
    viewer.name === viewer.name.trim() &&
    !CONTROL.test(viewer.name) &&
    (viewer.email === null ||
      (viewer.email.length <= APP_LINK_PAGE_VIEWER_EMAIL_MAX &&
        !CONTROL.test(viewer.email) &&
        /^[^\s@]+@[^\s@]+$/.test(viewer.email)))
  );
}

const subjects = fc.stringMatching(/^[\w.:-]{1,200}$/);
const names = fc
  .string({ maxLength: APP_LINK_PAGE_VIEWER_NAME_MAX, unit: 'binary' })
  .filter((name) => !CONTROL.test(name));
const emails = fc.oneof(
  fc.constant(null),
  fc
    .tuple(fc.stringMatching(/^[A-Za-z0-9._%+-]{1,64}$/), fc.stringMatching(/^[a-z0-9-]{1,63}(\.[a-z]{2,6}){1,3}$/))
    .map(([local, domain]) => `${local}@${domain}`)
    .filter((email) => email.length <= APP_LINK_PAGE_VIEWER_EMAIL_MAX),
);
const viewers = fc.record({ subject: subjects, name: names, email: emails });

describe('hub API 2.11: the page viewer (the contract)', () => {
  it('is 2.11, rides hostedUi (no new capability), and a 2.10 peer still links both ways', () => {
    expect(HOSTED_VIEWER_LINK_VERSION).toBe('2.11');
    expect(APP_LINK_CAPABILITIES).not.toContain('hostedViewer');
    expect(agreedCapabilities(APP_LINK_CAPABILITIES, APP_LINK_CAPABILITIES)).toEqual(APP_LINK_CAPABILITIES);
    expect(appLinkCompatibility('2.10', HOSTED_VIEWER_LINK_VERSION)).toEqual({ ok: true });
    expect(appLinkCompatibility(HOSTED_VIEWER_LINK_VERSION, '2.10')).toEqual({ ok: true });
    expect(appLinkCompatibility(HOSTED_VIEWER_LINK_VERSION)).toEqual({ ok: true });
    expect(appLinkCompatibility('2.10')).toEqual({ ok: true });
    expect(appLinkCompatibility('1.11')).toMatchObject({ ok: false, reason: 'major' });
    expect(appLinkSpeaks(APP_LINK_API_VERSION, '2.10')).toBe(true);
  });

  it('a peer speaks the viewer from 2.11 on, in the same major only', () => {
    expect(appLinkSpeaks('2.11', HOSTED_VIEWER_LINK_VERSION)).toBe(true);
    expect(appLinkSpeaks('2.12', HOSTED_VIEWER_LINK_VERSION)).toBe(true);
    expect(appLinkSpeaks('2.10', HOSTED_VIEWER_LINK_VERSION)).toBe(false);
    expect(appLinkSpeaks('2.9', HOSTED_VIEWER_LINK_VERSION)).toBe(false);
    for (const version of ['3.11', '1.99', '', '2', '2.x', '02.11', ' 2.11', null, 2.11, undefined]) {
      expect(appLinkSpeaks(version, HOSTED_VIEWER_LINK_VERSION), String(version)).toBe(false);
    }
    fc.assert(
      fc.property(fc.nat({ max: 9999 }), fc.nat({ max: 9999 }), (major, minor) => {
        expect(appLinkSpeaks(`${String(major)}.${String(minor)}`, HOSTED_VIEWER_LINK_VERSION)).toBe(
          major === 2 && minor >= 11,
        );
      }),
    );
  });

  it('a 2.10 page open (no viewer) is taken exactly as before', () => {
    expect(checkWorkerTunnelDownFrame(OPEN)).toStrictEqual(OPEN);
    expect(checkWorkerTunnelDownFrame({ ...OPEN, kind: 'socket' })).toStrictEqual({ ...OPEN, kind: 'socket' });
  });

  it('a page open carries its viewer: its known fields only, the name trimmed, no email as null', () => {
    expect(checkWorkerTunnelDownFrame({ ...OPEN, viewer: { ...VIEWER, extra: 'a newer minor' } })).toStrictEqual({
      ...OPEN,
      viewer: VIEWER,
    });
    expect(checkPageViewer({ subject: 'u:1', name: '  Grace  ', email: null })).toStrictEqual({
      subject: 'u:1',
      name: 'Grace',
      email: null,
    });
    expect(checkPageViewer({ subject: 'u', name: '', email: null })).toStrictEqual({
      subject: 'u',
      name: '',
      email: null,
    });
    expect(checkPageViewer({ ...VIEWER, subject: 's'.repeat(APP_LINK_PAGE_VIEWER_SUBJECT_MAX) })).not.toBeNull();
    expect(checkPageViewer({ ...VIEWER, name: 'n'.repeat(APP_LINK_PAGE_VIEWER_NAME_MAX) })).not.toBeNull();
    expect(checkPageViewer({ ...VIEWER, name: 'Zoë Ŧ 名前 🙂' })).toMatchObject({ name: 'Zoë Ŧ 名前 🙂' });
  });

  it.each([
    ['null', null],
    ['a string', 'ada'],
    ['an array', [VIEWER]],
    ['no subject', { name: VIEWER.name, email: VIEWER.email }],
    ['an empty subject', { ...VIEWER, subject: '' }],
    ['a subject too long', { ...VIEWER, subject: 's'.repeat(APP_LINK_PAGE_VIEWER_SUBJECT_MAX + 1) }],
    ['a subject with a slash', { ...VIEWER, subject: 'a/b' }],
    ['a subject with a space', { ...VIEWER, subject: 'a b' }],
    ['a subject not ASCII', { ...VIEWER, subject: 'ädä' }],
    ['a numeric subject', { ...VIEWER, subject: 7 }],
    ['no name', { subject: VIEWER.subject, email: VIEWER.email }],
    ['a name too long', { ...VIEWER, name: 'n'.repeat(APP_LINK_PAGE_VIEWER_NAME_MAX + 1) }],
    ['a name with a newline', { ...VIEWER, name: 'Ada\nAdmin' }],
    ['a name with a C1 control', { ...VIEWER, name: 'Ada\u0085' }],
    ['a numeric name', { ...VIEWER, name: 7 }],
    ['no email key', { subject: VIEWER.subject, name: VIEWER.name }],
    ['an empty email', { ...VIEWER, email: '' }],
    ['an email without @', { ...VIEWER, email: 'ada.example.com' }],
    ['an email with two @', { ...VIEWER, email: 'ada@x@example.com' }],
    ['an email with a space', { ...VIEWER, email: 'ada @example.com' }],
    ['an email with a control', { ...VIEWER, email: 'ada@exa\u0000mple.com' }],
    ['an email too long', { ...VIEWER, email: `${'a'.repeat(APP_LINK_PAGE_VIEWER_EMAIL_MAX)}@x.org` }],
    ['an email as an object', { ...VIEWER, email: { address: 'ada@example.com' } }],
  ])('refuses %s: the viewer and the whole open', (_label, viewer) => {
    expect(checkPageViewer(viewer)).toBeNull();
    expect(checkWorkerTunnelDownFrame({ ...OPEN, viewer })).toBeNull();
  });

  it('refuses a viewer on a worker’s tunnel, however well formed', () => {
    for (const kind of ['socket', 'transfer'] as const) {
      expect(checkWorkerTunnelDownFrame({ ...OPEN, kind, viewer: VIEWER })).toBeNull();
    }
  });

  it('property: every well-formed viewer is taken as sent (the name trimmed)', () => {
    fc.assert(
      fc.property(viewers, (viewer) => {
        const checked = checkPageViewer(viewer);
        expect(checked).toStrictEqual({ ...viewer, name: viewer.name.trim() });
        expect(checkWorkerTunnelDownFrame({ ...OPEN, viewer })).toStrictEqual({ ...OPEN, viewer: checked });
      }),
      { numRuns: 500 },
    );
  });

  it('property: whatever it is given, the checker never throws and answers only well-formed viewers', () => {
    const anything = fc.oneof(
      fc.anything(),
      fc.record({
        subject: fc.oneof(subjects, fc.string({ maxLength: 260, unit: 'binary' }), fc.anything()),
        name: fc.oneof(names, fc.string({ maxLength: 260, unit: 'binary' }), fc.anything()),
        email: fc.oneof(emails, fc.string({ maxLength: 300, unit: 'binary' }), fc.anything()),
      }),
    );
    fc.assert(
      fc.property(anything, (viewer) => {
        const checked = checkPageViewer(viewer);
        if (checked !== null) expect(wellFormed(checked)).toBe(true);
        // The open stands or falls with its viewer.
        const open = checkWorkerTunnelDownFrame({ ...OPEN, viewer });
        expect(open).toStrictEqual(checked === null ? null : { ...OPEN, viewer: checked });
      }),
      { numRuns: 2000 },
    );
  });

  it('property: no viewer ever rides a worker’s tunnel', () => {
    fc.assert(
      fc.property(viewers, fc.constantFrom('socket', 'transfer'), (viewer, kind) => {
        expect(checkWorkerTunnelDownFrame({ ...OPEN, kind, viewer })).toBeNull();
      }),
    );
  });
});
