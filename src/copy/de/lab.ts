/** German: src/copy/en/lab.ts translated (same keys). */
import type { lab as source } from '../en/lab.ts';
import type { Translation } from '../types.ts';

export const lab = {
  errorTitle: 'Das Labor konnte nicht geladen werden',
  empty: {
    title: 'Noch nichts im Labor',
    description: 'Traces, Experimente und Testsuiten erscheinen hier, sobald es etwas zu untersuchen gibt.',
  },
  summary: 'Aktualisiert {time}',
  investigate: {
    tracesTitle: 'Neueste Traces',
    tracesDescription: 'Jede Anfrage, die der Assistent bearbeitet hat, die neueste zuerst.',
    tracesTable: 'Trace-Liste',
    search: {
      label: 'Traces durchsuchen',
      placeholder: 'Anfragen oder Modelle suchen',
    },
    statusFilter: 'Status',
    filter: {
      all: 'Alle',
      ok: 'OK',
      slow: 'Langsam',
      error: 'Fehler',
    },
    shown: {
      one: '{count} Trace',
      other: '{count} Traces',
    },
    columns: {
      request: 'Anfrage',
      model: 'Modell',
      status: 'Status',
      latency: 'Latenz',
      tokens: 'Tokens',
      started: 'Gestartet',
    },
    status: {
      ok: 'OK',
      slow: 'Langsam',
      error: 'Fehler',
    },
    noMatch: {
      title: 'Keine passenden Traces',
      description: 'Versuchen Sie eine andere Suche oder einen anderen Status.',
    },
  },
  manage: {
    status: {
      draft: 'Entwurf',
      running: 'Läuft',
      paused: 'Pausiert',
      complete: 'Abgeschlossen',
    },
    serving: 'Bedient Traffic',
    rollout: 'Rollout',
    owner: 'Verantwortlich',
    updated: 'Aktualisiert',
    saveFailed: 'Das Experiment wurde nicht aktualisiert',
    empty: {
      title: 'Noch keine Experimente',
      description: 'Von Ihnen eingerichtete Experimente werden hier aufgeführt.',
    },
  },
  test: {
    cases: {
      one: '{count} Testfall',
      other: '{count} Testfälle',
    },
    run: 'Suite ausführen',
    neverRun: 'Noch nicht ausgeführt',
    lastRun: 'Zuletzt ausgeführt {time} · Dauer {duration}',
    passing: 'Bestanden',
    results: {
      passed: '{count} bestanden',
      failed: '{count} fehlgeschlagen',
      skipped: '{count} übersprungen',
    },
    showResults: 'Ergebnisse anzeigen',
    hideResults: 'Ergebnisse ausblenden',
    caseStatus: {
      passed: 'Bestanden',
      failed: 'Fehlgeschlagen',
      skipped: 'Übersprungen',
    },
    finished: '{suite} abgeschlossen: {passed} bestanden, {failed} fehlgeschlagen',
    runFailed: 'Die Suite konnte nicht ausgeführt werden',
    empty: {
      title: 'Noch keine Testsuiten',
      description: 'Von Ihnen hinzugefügte Testsuiten werden hier aufgeführt.',
    },
  },
} as const satisfies Translation<typeof source>;
