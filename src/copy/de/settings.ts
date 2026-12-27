/** German: src/copy/en/settings.ts translated (same keys). */
import type { settings as source } from '../en/settings.ts';
import type { Translation } from '../types.ts';

export const settings = {
  profile: {
    picture: 'Bild von {name}',
  },
  appearance: {
    title: 'Darstellung',
    description: 'Nur auf diesem Gerät gespeichert.',
    theme: {
      label: 'Design',
      description: 'Wie im System, oder immer hell bzw. dunkel.',
      system: 'System',
      light: 'Hell',
      dark: 'Dunkel',
    },
    zoom: {
      label: 'Zoom',
      description: 'Alles in der App größer oder kleiner darstellen.',
      level: '{percent} %',
      browser: 'Verwenden Sie den Zoom Ihres Browsers, um alles größer oder kleiner darzustellen.',
      browserTouch: 'Zoomen Sie mit zwei Fingern oder ändern Sie die Textgröße in den Browsereinstellungen.',
      shortcuts: 'Tastenkürzel',
      separator: '·',
    },
  },
  account: {
    label: 'Kontoeinstellungen',
    errorTitle: 'Einstellungen konnten nicht geladen werden',
    saveFailed: 'Ihre Änderung wurde nicht gespeichert',
  },
  general: {
    title: 'Allgemein',
    sendOnEnter: {
      label: 'Mit Eingabetaste senden',
      description: 'Wenn aus, fügt die Eingabetaste eine neue Zeile ein und die Senden-Schaltfläche sendet.',
    },
    showTimestamps: {
      label: 'Zeitstempel anzeigen',
      description: 'Uhrzeit neben jeder Nachricht anzeigen.',
    },
    compactMessages: {
      label: 'Kompakte Nachrichten',
      description: 'Weniger Abstand zwischen Nachrichten.',
    },
  },
  notifications: {
    title: 'Benachrichtigungen',
    desktop: {
      label: 'Desktop-Benachrichtigungen',
      description: 'Benachrichtigung erhalten, wenn eine Antwort fertig ist, während die App im Hintergrund läuft.',
    },
    sound: {
      label: 'Benachrichtigungston',
      description: 'Bei jeder Benachrichtigung einen Ton abspielen.',
    },
  },
  dataPrivacy: {
    title: 'Daten & Datenschutz',
    saveHistory: {
      label: 'Chatverlauf speichern',
      description: 'Ihre Unterhaltungen behalten, damit Sie später darauf zurückkommen können.',
    },
    shareUsageData: {
      label: 'Nutzungsdaten teilen',
      description: 'Anonyme Nutzungsstatistiken senden, um {appName} zu verbessern.',
    },
  },
  about: {
    title: 'Info',
    name: '{appName}',
    version: 'Version {version}',
    build: 'Build {build}',
  },
} as const satisfies Translation<typeof source>;
