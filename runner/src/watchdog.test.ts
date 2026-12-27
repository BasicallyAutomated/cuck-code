import { describe, expect, it } from 'vitest';
import { DEFAULT_WATCHDOG } from './config.ts';
import { parseFlatKeyed, parsePressure, ThrashDetector, type PressureSample } from './watchdog.ts';

const CAP = 128 * 1024 * 1024;

/** Samples every 2 s for `seconds`, stalled `percent` of the time, the cap hit `maxPerSample` times between samples. */
function feed(detector: ThrashDetector, seconds: number, percent: number, maxPerSample: number, start = 0) {
  const verdicts = [];
  for (let t = 0; t <= seconds; t += 2) {
    const sample: PressureSample = {
      at: (start + t) * 1000,
      fullTotalUs: (start + t) * 1e6 * (percent / 100),
      fullAvg10: percent,
      maxEvents: ((start + t) / 2) * maxPerSample,
      oomKills: 0,
      memoryCurrent: CAP - 4096,
      memoryMax: CAP,
    };
    verdicts.push({ t, verdict: detector.observe(sample) });
  }
  return verdicts;
}

describe('the thrash watchdog', () => {
  it('kills the measured livelock (16% full, cap hit, sustained) once the window is full', () => {
    const verdicts = feed(new ThrashDetector(DEFAULT_WATCHDOG), 30, 16, 5000);
    const first = verdicts.find((entry) => entry.verdict !== null);
    expect(first?.t).toBe(20);
    expect(first?.verdict?.reason).toBe(
      'Killed: thrashing at its 128 MiB cap (stalled on memory 16% of the last 20 s).',
    );
  });

  it('leaves a sandbox under its threshold alone (5% full: a busy but healthy build)', () => {
    expect(feed(new ThrashDetector(DEFAULT_WATCHDOG), 60, 5, 5000).every((entry) => entry.verdict === null)).toBe(true);
  });

  it('leaves pressure alone when the cap is not being hit (stalls from something else)', () => {
    expect(feed(new ThrashDetector(DEFAULT_WATCHDOG), 60, 50, 0).every((entry) => entry.verdict === null)).toBe(true);
  });

  it('does not fire on a short spike', () => {
    const detector = new ThrashDetector(DEFAULT_WATCHDOG);
    feed(detector, 10, 80, 5000);
    // Then quiet: the trailing 20 s average falls below 10% before the window fills with stalls.
    const later = [];
    for (let t = 12; t <= 60; t += 2) {
      later.push(
        detector.observe({
          at: t * 1000,
          fullTotalUs: 10 * 1e6 * 0.8 + (t - 10) * 1e6 * 0.01,
          fullAvg10: 1,
          maxEvents: 25_000 + t,
          oomKills: 0,
          memoryCurrent: 1,
          memoryMax: CAP,
        }),
      );
    }
    expect(later.filter((verdict) => verdict !== null)).toHaveLength(0);
  });

  it('starts over when the counters go back (the container restarted)', () => {
    const detector = new ThrashDetector(DEFAULT_WATCHDOG);
    feed(detector, 18, 16, 5000, 1000);
    expect(feed(detector, 18, 16, 5000, 0).every((entry) => entry.verdict === null)).toBe(true);
  });

  it('reads the kernel formats', () => {
    expect(
      parsePressure(
        'some avg10=16.15 avg60=13.55 avg300=4.00 total=1\nfull avg10=16.15 avg60=13.55 avg300=4.00 total=123456\n',
      ),
    ).toEqual({
      fullAvg10: 16.15,
      fullTotalUs: 123456,
    });
    const events = parseFlatKeyed('low 0\nhigh 0\nmax 451941\noom 0\noom_kill 0\n');
    expect(events.get('max')).toBe(451941);
    expect(events.get('oom_kill')).toBe(0);
  });
});
