/** German: src/copy/en/shell.ts translated (same keys). */
import type { shell as source } from '../en/shell.ts';
import type { Translation } from '../types.ts';

export const shell = {
  skipToContent: 'Zum Hauptinhalt springen',
  primaryNav: 'Hauptnavigation',
  routes: {
    chat: 'Chat',
    lab: 'Labor',
    agents: 'Agenten',
    // @gen:route-titles
    settings: 'Einstellungen',
    gallery: 'Komponentengalerie',
  },
  pageTitle: '{page} – {appName}',
  navMore: {
    label: 'Mehr',
    title: 'Weitere Bereiche',
  },
  commands: {
    goTo: 'Zu {page}',
  },
  sidebar: {
    toggle: 'Seitenleiste ein-/ausblenden',
    open: 'Seitenleiste öffnen',
  },
  account: {
    navLabel: 'Profil',
    open: 'Profil und Einstellungen',
    openNamed: '{name}: Profil und Einstellungen',
  },
  back: 'Zurück',
  loadingPage: 'Seite wird geladen',
  notFound: {
    title: 'Seite nicht gefunden',
    heading: 'Diese Seite gibt es nicht',
    description: 'Die Adresse ist möglicherweise falsch geschrieben, oder die Seite wurde verschoben.',
    action: 'Zu {page}',
  },
  pageError: {
    title: 'Diese Seite konnte nicht angezeigt werden',
  },
  appError: {
    title: 'In {appName} ist ein Problem aufgetreten',
    description: 'Neu laden behebt das meistens.',
    reload: 'Neu laden',
  },
  collection: {
    loadMore: 'Mehr laden',
    end: 'Sie haben das Ende der Liste erreicht.',
    loadMoreFailed: 'Weitere Elemente konnten nicht geladen werden',
  },
  boot: {
    noscript: '{appName} benötigt JavaScript.',
    failed: '{appName} konnte nicht starten. Laden Sie die Seite neu, um es erneut zu versuchen.',
  },
  palette: {
    label: 'Befehlspalette',
    placeholder: 'Suchen oder springen zu …',
    navLabel: 'Suche',
    open: 'Suche und Befehle',
    groups: {
      goTo: 'Gehe zu',
      actions: 'Aktionen',
    },
    actions: {
      newChat: 'Neuer Chat',
      themeDark: 'Zum dunklen Design wechseln',
      themeLight: 'Zum hellen Design wechseln',
      settings: 'Einstellungen öffnen',
      shortcuts: 'Tastenkürzel anzeigen',
    },
    keywords: {
      newChat: 'unterhaltung gespräch starten verfassen nachricht',
      theme: 'darstellung design dunkel hell modus farbe',
      settings: 'einstellungen optionen konto profil',
      shortcuts: 'tasten tastatur tastenkürzel hilfe',
    },
    sources: {
      conversations: 'Unterhaltungen',
      projects: 'Projekte',
      memories: 'Erinnerungen',
      knowledgeBases: 'Wissensbasen',
    },
  },
  shortcuts: {
    title: 'Tastenkürzel',
    description: 'Tastenkürzel funktionieren überall in {appName}, außer während Sie in einem Feld tippen.',
    listLabel: 'Tastenkürzel',
    or: 'oder',
    names: {
      palette: 'Befehlspalette öffnen',
      help: 'Tastenkürzel anzeigen',
      zoomIn: 'Vergrößern',
      zoomOut: 'Verkleinern',
      zoomReset: 'Zoom zurücksetzen',
    },
  },
  notifications: {
    title: 'Benachrichtigungen',
    navLabel: 'Aktivität',
    open: 'Benachrichtigungen',
    openRail: 'Aktivität und Benachrichtigungen',
    listLabel: 'Benachrichtigungen',
    regionLabel: 'Benachrichtigungen',
    errorTitle: 'Benachrichtigungen konnten nicht geladen werden',
    empty: {
      title: 'Sie sind auf dem neuesten Stand',
      description: 'Neue Erwähnungen, Antworten und Nachrichten erscheinen hier.',
    },
    markAllRead: 'Alle als gelesen markieren',
    markFailed: 'Benachrichtigungen konnten nicht als gelesen markiert werden',
    arrived: 'Neue Benachrichtigung: {title}',
    unreadCount: {
      one: '{count} ungelesene Benachrichtigung',
      other: '{count} ungelesene Benachrichtigungen',
    },
    settings: {
      title: 'Systembenachrichtigungen',
      label: 'Systembenachrichtigungen anzeigen',
      description:
        'Auf diesem Gerät neue Benachrichtigungen außerhalb von {appName} anzeigen, während es im Hintergrund läuft.',
      denied:
        'Benachrichtigungen für {appName} sind blockiert. Erlauben Sie sie in den Browser- oder Systemeinstellungen und versuchen Sie es erneut.',
      unsupported: 'Systembenachrichtigungen sind hier nicht verfügbar.',
      requestFailed: 'Benachrichtigungen wurden nicht erlaubt',
    },
  },
  update: {
    ready: 'Eine neue Version ist bereit',
    reload: 'Neu laden',
  },
} as const satisfies Translation<typeof source>;
