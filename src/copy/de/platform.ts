/** German: src/copy/en/platform.ts translated (same keys). */
import type { platform as source } from '../en/platform.ts';
import type { Translation } from '../types.ts';

export const platform = {
  language: {
    title: 'Sprache',
    description: 'Die Sprache der App und wie Datumsangaben und Zahlen geschrieben werden.',
    label: 'Sprache',
    note: 'Die App lädt in der gewählten Sprache neu.',
    system: 'Systemstandard',
    names: {
      en: 'English',
      de: 'Deutsch',
      ar: 'العربية',
    },
  },
  tours: {
    label: 'Willkommenstour',
    shell: {
      nav: {
        title: 'Ihre Tabs',
        body: 'Alles in {appName} ist einen Tab entfernt. Wählen Sie einen Tab, um dorthin zu gelangen.',
      },
      search: {
        title: 'Alles finden',
        body: 'Durchsuchen Sie Unterhaltungen und springen Sie von hier zu jeder Seite und jedem Befehl.',
      },
      notifications: {
        title: 'Auf dem Laufenden bleiben',
        body: 'Erwähnungen, Antworten und Neuigkeiten sammeln sich hier.',
      },
      account: {
        title: 'Ihr Konto',
        body: 'Ihr Profil, Ihre Einstellungen und Ihr Tarif liegen hinter Ihrem Bild.',
      },
    },
  },
  dev: {
    flags: {
      title: 'Feature-Flags',
      description: 'Remote-Flags, wie der Server sie beantwortet hat. Überschreibungen gelten nur auf diesem Gerät.',
      label: 'Feature-Flags',
    },
    analytics: {
      title: 'Analyse',
      description: 'Ereignisse werden erst nach Einwilligung erfasst. Letzte Ereignisse auf diesem Gerät:',
      consent: 'Einwilligung zur Analyse',
      consentDescription: 'Was ein Einwilligungsbanner setzt. Aus erfasst nichts.',
      empty: 'Noch keine Ereignisse',
      emptyDescription: 'Willigen Sie ein und nutzen Sie die App: Ereignisse erscheinen hier.',
      label: 'Letzte Ereignisse',
      event: 'Ereignis',
      props: 'Eigenschaften',
    },
    tours: {
      title: 'Touren',
      description:
        'Touren erscheinen einmal pro Person. Setzen Sie sie zurück, um sie auf der nächsten Seite erneut zu sehen.',
      reset: 'Touren zurücksetzen',
      done: 'Touren zurückgesetzt',
    },
  },
  // @gen:platform-copy (new keys go above this line)
} as const satisfies Translation<typeof source>;
