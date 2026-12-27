/**
 * Hub API 2.12 (accounts phase 5c): the hub's directory (`directory` down, ./hub-directory.ts › checkHubDirectoryFrame).
 * What must hold: a well-formed frame is taken, normalized (known fields only, names trimmed); anything malformed is
 * refused WHOLE (one bad person refuses the frame), so the app changes nothing on it; a 2.11 peer agrees no
 * `hubDirectory` and still links.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  APP_LINK_API_VERSION,
  APP_LINK_CAPABILITIES,
  APP_LINK_DIRECTORY_EMAIL_MAX,
  APP_LINK_DIRECTORY_MAX_BUSINESSES,
  APP_LINK_DIRECTORY_MAX_PEOPLE,
  APP_LINK_DIRECTORY_NAME_MAX,
  agreedCapabilities,
  appLinkCompatibility,
  appLinkSpeaks,
  checkHubDirectoryFrame,
  type AppLinkHubDirectoryFrame,
} from './index.ts';

// eslint-disable-next-line no-control-regex -- the invariant is about control characters
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const ID = /^[\w.:-]{1,200}$/;

const ids = fc.stringMatching(/^[\w.:-]{1,200}$/);
const names = fc
  .string({ maxLength: APP_LINK_DIRECTORY_NAME_MAX, unit: 'binary' })
  .filter((name) => !CONTROL.test(name));
const emails = fc.oneof(
  fc.constant(null),
  fc
    .tuple(fc.stringMatching(/^[A-Za-z0-9._%+-]{1,64}$/), fc.stringMatching(/^[a-z0-9-]{1,63}(\.[a-z]{2,6}){1,3}$/))
    .map(([local, domain]) => `${local}@${domain}`),
);
const people = fc.uniqueArray(fc.record({ personId: ids, name: names, email: emails, manage: fc.boolean() }), {
  maxLength: 6,
  selector: (person) => person.personId,
});
const businesses = fc.uniqueArray(fc.record({ id: ids, name: names, people }), {
  maxLength: 5,
  selector: (business) => business.id,
});
const frames = businesses.map((list) => ({ type: 'directory', businesses: list }));

/** What every frame the checker takes satisfies, whatever it was given. */
function wellFormed(frame: AppLinkHubDirectoryFrame): boolean {
  const businessIds = new Set(frame.businesses.map((business) => business.id));
  return (
    businessIds.size === frame.businesses.length &&
    frame.businesses.length <= APP_LINK_DIRECTORY_MAX_BUSINESSES &&
    frame.businesses.every(
      (business) =>
        ID.test(business.id) &&
        business.name === business.name.trim() &&
        business.name.length <= APP_LINK_DIRECTORY_NAME_MAX &&
        !CONTROL.test(business.name) &&
        business.people.length <= APP_LINK_DIRECTORY_MAX_PEOPLE &&
        new Set(business.people.map((person) => person.personId)).size === business.people.length &&
        business.people.every(
          (person) =>
            ID.test(person.personId) &&
            person.name === person.name.trim() &&
            !CONTROL.test(person.name) &&
            typeof person.manage === 'boolean' &&
            (person.email === null ||
              (person.email.length <= APP_LINK_DIRECTORY_EMAIL_MAX &&
                !CONTROL.test(person.email) &&
                /^[^\s@]+@[^\s@]+$/.test(person.email))),
        ),
    )
  );
}

/** One change that makes a well-formed frame malformed. */
const breakers: readonly ((frame: { businesses: Record<string, unknown>[] }) => unknown)[] = [
  () => null,
  () => ({ type: 'directory' }),
  (frame) => ({ ...frame, type: 'hubMachines' }),
  (frame) => ({ type: 'directory', businesses: 'none', extra: frame }),
];
const businessBreakers: readonly ((business: Record<string, unknown>) => unknown)[] = [
  (business) => ({ ...business, id: '' }),
  (business) => ({ ...business, id: 'has space' }),
  (business) => ({ ...business, id: 'x'.repeat(201) }),
  (business) => ({ ...business, id: 7 }),
  (business) => ({ ...business, name: 'a\u0007b' }),
  (business) => ({ ...business, name: 'n'.repeat(APP_LINK_DIRECTORY_NAME_MAX + 1) }),
  (business) => ({ ...business, people: null }),
  () => 'business',
];
const personBreakers: readonly ((person: Record<string, unknown>) => unknown)[] = [
  (person) => ({ ...person, personId: 'a/b' }),
  (person) => ({ ...person, email: '' }),
  (person) => ({ ...person, email: 'no-at-sign' }),
  (person) => ({ ...person, email: 'two words@example.com' }),
  (person) => ({ ...person, email: `${'a'.repeat(250)}@b.cd` }),
  (person) => ({ ...person, manage: 'yes' }),
  (person) => ({ ...person, name: '\u0085' }),
  (person) => ({ personId: person['personId'], name: person['name'], email: person['email'] }),
  () => [],
];

describe('hub API 2.12: the hub’s directory (the contract)', () => {
  it('is 2.12 with `hubDirectory` last; a 2.11 peer agrees none of it and still links', () => {
    expect(APP_LINK_API_VERSION).toBe('2.12');
    expect(APP_LINK_CAPABILITIES.at(-1)).toBe('hubDirectory');
    const twoEleven = APP_LINK_CAPABILITIES.filter((cap) => cap !== 'hubDirectory');
    expect(agreedCapabilities(APP_LINK_CAPABILITIES, twoEleven)).not.toContain('hubDirectory');
    expect(agreedCapabilities(APP_LINK_CAPABILITIES, APP_LINK_CAPABILITIES)).toContain('hubDirectory');
    expect(appLinkCompatibility('2.11')).toEqual({ ok: true });
    expect(appLinkSpeaks('2.11', '2.12')).toBe(false);
    expect(appLinkSpeaks(APP_LINK_API_VERSION, '2.12')).toBe(true);
  });

  it('takes a well-formed frame, normalized: known fields only, names trimmed, order kept', () => {
    const answer = checkHubDirectoryFrame({
      type: 'directory',
      extra: 1,
      businesses: [
        {
          id: 'biz-1',
          name: '  Acme  ',
          slug: 'acme',
          people: [
            { personId: 'p-1', name: ' Ada ', email: 'ada@example.com', manage: true, role: 'owner' },
            { personId: 'p-2', name: '', email: null, manage: false },
          ],
        },
        { id: 'biz-2', name: '', people: [] },
      ],
    });
    expect(answer).toEqual({
      ok: true,
      frame: {
        type: 'directory',
        businesses: [
          {
            id: 'biz-1',
            name: 'Acme',
            people: [
              { personId: 'p-1', name: 'Ada', email: 'ada@example.com', manage: true },
              { personId: 'p-2', name: '', email: null, manage: false },
            ],
          },
          { id: 'biz-2', name: '', people: [] },
        ],
      },
    });
    // The same person in two businesses is one person in each (ids are unique per business only).
    const twice = checkHubDirectoryFrame({
      type: 'directory',
      businesses: [
        { id: 'a', name: 'A', people: [{ personId: 'p', name: 'P', email: null, manage: false }] },
        { id: 'b', name: 'B', people: [{ personId: 'p', name: 'P', email: null, manage: true }] },
      ],
    });
    expect(twice.ok).toBe(true);
  });

  it('refuses the bounds: too many businesses, too many people, a business or a person twice', () => {
    const person = (index: number) => ({ personId: `p-${String(index)}`, name: '', email: null, manage: false });
    const many = Array.from({ length: APP_LINK_DIRECTORY_MAX_BUSINESSES + 1 }, (_, index) => ({
      id: `b-${String(index)}`,
      name: '',
      people: [],
    }));
    expect(checkHubDirectoryFrame({ type: 'directory', businesses: many }).ok).toBe(false);
    expect(checkHubDirectoryFrame({ type: 'directory', businesses: many.slice(1) }).ok).toBe(true);
    const crowd = Array.from({ length: APP_LINK_DIRECTORY_MAX_PEOPLE + 1 }, (_, index) => person(index));
    const one = (list: unknown[]) => ({ type: 'directory', businesses: [{ id: 'b', name: 'B', people: list }] });
    expect(checkHubDirectoryFrame(one(crowd)).ok).toBe(false);
    expect(checkHubDirectoryFrame(one(crowd.slice(1))).ok).toBe(true);
    expect(checkHubDirectoryFrame(one([person(1), person(1)])).ok).toBe(false);
    const dup = { type: 'directory', businesses: [many[0], many[0]] };
    expect(checkHubDirectoryFrame(dup).ok).toBe(false);
  });

  it('property: every well-formed frame is taken, normalized, and taken again unchanged', () => {
    fc.assert(
      fc.property(frames, (frame) => {
        const answer = checkHubDirectoryFrame(frame);
        if (!answer.ok) return false;
        const again = checkHubDirectoryFrame(answer.frame);
        return wellFormed(answer.frame) && again.ok && JSON.stringify(again.frame) === JSON.stringify(answer.frame);
      }),
      { numRuns: 300 },
    );
  });

  it('property: one malformed business or person anywhere refuses the whole frame', () => {
    const withBusiness = frames.filter((frame) => frame.businesses.length > 0);
    fc.assert(
      fc.property(withBusiness, fc.nat(), fc.nat(businessBreakers.length - 1), (frame, at, breaker) => {
        const list = frame.businesses as unknown as Record<string, unknown>[];
        const index = at % list.length;
        const broken = list.map((business, i) => (i === index ? businessBreakers[breaker]?.(business) : business));
        return !checkHubDirectoryFrame({ type: 'directory', businesses: broken }).ok;
      }),
      { numRuns: 300 },
    );
    const withPerson = frames.filter((frame) => frame.businesses.some((business) => business.people.length > 0));
    fc.assert(
      fc.property(withPerson, fc.nat(personBreakers.length - 1), (frame, breaker) => {
        const index = frame.businesses.findIndex((business) => business.people.length > 0);
        const broken = frame.businesses.map((business, i) =>
          i === index
            ? {
                ...business,
                people: business.people.map((person, j) =>
                  j === business.people.length - 1 ? personBreakers[breaker]?.(person) : person,
                ),
              }
            : business,
        );
        return !checkHubDirectoryFrame({ type: 'directory', businesses: broken }).ok;
      }),
      { numRuns: 300 },
    );
    fc.assert(
      fc.property(frames, fc.nat(breakers.length - 1), (frame, breaker) => {
        const value = breakers[breaker]?.(frame);
        return !checkHubDirectoryFrame(value).ok;
      }),
      { numRuns: 100 },
    );
  });

  it('property: whatever it is given, what it takes is well formed (anything at all)', () => {
    const anything = fc.oneof(
      fc.anything(),
      fc.record({ type: fc.constant('directory'), businesses: fc.array(fc.anything(), { maxLength: 4 }) }),
      fc.record({
        type: fc.constant('directory'),
        businesses: fc.array(
          fc.record({
            id: fc.oneof(ids, fc.string()),
            name: fc.oneof(names, fc.string()),
            people: fc.array(
              fc.record({
                personId: fc.oneof(ids, fc.string()),
                name: fc.string(),
                email: fc.oneof(emails, fc.string()),
                manage: fc.oneof(fc.boolean(), fc.anything()),
              }),
              { maxLength: 3 },
            ),
          }),
          { maxLength: 3 },
        ),
      }),
    );
    fc.assert(
      fc.property(anything, (value) => {
        const answer = checkHubDirectoryFrame(value);
        return !answer.ok || wellFormed(answer.frame);
      }),
      { numRuns: 500 },
    );
  });
});
