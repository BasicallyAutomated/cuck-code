/** German: src/copy/en/billing.ts translated (same keys). */
import type { billing as source } from '../en/billing.ts';
import type { Translation } from '../types.ts';

export const billing = {
  meters: {
    messages: 'Nachrichten',
    tokens: 'Tokens',
    storage: 'Speicher',
    seats: 'Plätze',
  },
  entitlements: {
    attachments: 'Dateien im Chat',
    advancedModels: 'Erweiterte Modelle',
    sharedWorkspaces: 'Gemeinsame Arbeitsbereiche',
    prioritySupport: 'Bevorzugter Support',
  },
  plans: {
    title: 'Tarife',
    description: 'Wählen Sie den passenden Tarif. Sie können ihn jederzeit ändern.',
    label: 'Tarife',
    loading: 'Tarife',
    errorTitle: 'Die Tarife konnten nicht geladen werden',
    empty: {
      title: 'Keine Tarife zur Auswahl',
      description: 'Tarife sind gerade nicht verfügbar. Versuchen Sie es später noch einmal.',
    },
    reason: {
      meter: 'Sie haben ein Limit Ihres Tarifs erreicht: {meter}. Ein größerer Tarif hebt es an.',
      entitlement: '{feature} gibt es mit einem größeren Tarif.',
    },
    action: {
      current: 'Aktueller Tarif',
      upgrade: 'Auf {plan} upgraden',
      downgrade: 'Zu {plan} wechseln',
    },
    confirmDowngrade: {
      title: 'Zu {plan} wechseln?',
      description:
        'Ihre Limits ändern sich auf die von {plan}. Was darüber liegt, bleibt erhalten, aber Sie können nichts hinzufügen.',
      confirm: 'Tarif wechseln',
    },
    done: {
      changed: 'Sie nutzen jetzt {plan}',
      scheduled: 'Ihr Tarif wechselt am {date} zu {plan}',
      checkout: 'Schließen Sie die Zahlung in Ihrem Browser ab',
      checkoutDescription: 'Ihr Tarif ändert sich, sobald die Zahlung eingegangen ist.',
      returned: 'Zahlung erhalten. Ihr Tarif ist aktualisiert.',
      cancelled: 'Bezahlvorgang abgebrochen. Ihr Tarif ist unverändert.',
    },
    failed: 'Der Tarif konnte nicht geändert werden',
  },
  settings: {
    plan: {
      title: 'Tarif und Nutzung',
      description: 'Ihr Tarif und wie viel davon Sie in diesem Zeitraum genutzt haben.',
      loading: 'Ihr Tarif',
      errorTitle: 'Ihr Tarif konnte nicht geladen werden',
      change: 'Tarif ändern',
      renews: 'Verlängert sich am {date}',
      changes: 'Wechselt am {date} zu {plan}',
      usage: 'Nutzung',
      resets: 'Wird am {date} zurückgesetzt',
    },
    billing: {
      title: 'Abrechnung',
      description: 'Zahlungsmethode und Rechnungen. Zahlungen wickelt unser Zahlungsanbieter ab.',
      manage: 'Ändern',
      add: 'Zahlungsmethode hinzufügen',
      invoices: 'Rechnungen',
      invoicesLoading: 'Rechnungen',
      invoicesError: 'Die Rechnungen konnten nicht geladen werden',
      more: 'Ältere Rechnungen anzeigen',
      portalFailed: 'Das Abrechnungsportal konnte nicht geöffnet werden',
    },
  },
  limit: {
    warning: {
      title: '{meter}: fast am Limit Ihres Tarifs',
      description:
        '{usage} in diesem Zeitraum genutzt. Ist es aufgebraucht, können Sie bis zum Zurücksetzen oder einem größeren Tarif nichts hinzufügen.',
    },
    reached: {
      title: '{meter}: Limit Ihres Tarifs erreicht',
      description: '{usage} genutzt. Wechseln Sie zu einem größeren Tarif, um sofort weiterzumachen.',
      resets:
        '{usage} genutzt. Wechseln Sie zu einem größeren Tarif, um sofort weiterzumachen, oder warten Sie bis {date}.',
    },
    upgrade: 'Tarif upgraden',
    usage: '{meter} genutzt',
  },
  gate: {
    locked: '{feature} · Tarif upgraden',
  },
  // @gen:billing-copy (new keys go above this line)
} as const satisfies Translation<typeof source>;
