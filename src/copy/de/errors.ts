/** German: src/copy/en/errors.ts translated (same keys). */
import type { errors as source } from '../en/errors.ts';
import type { Translation } from '../types.ts';

export const errors = {
  title: 'Etwas ist schiefgelaufen',
  retry: 'Erneut versuchen',
  details: 'Details',
  requestId: 'Anfrage-ID: {requestId}',
  code: {
    network: 'Sie scheinen offline zu sein. Prüfen Sie Ihre Verbindung und versuchen Sie es erneut.',
    timeout: 'Die Anfrage hat zu lange gedauert. Versuchen Sie es erneut.',
    unauthorized: 'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an.',
    forbidden: 'Sie haben darauf keinen Zugriff.',
    not_found: 'Dieses Element wurde nicht gefunden.',
    conflict: 'Dies wurde an anderer Stelle geändert. Laden Sie neu und versuchen Sie es erneut.',
    rate_limited: 'Zu viele Anfragen. Warten Sie einen Moment und versuchen Sie es erneut.',
    validation: 'Einige Angaben sind ungültig.',
    server: 'Auf dem Server ist ein Problem aufgetreten. Versuchen Sie es erneut.',
    unavailable: 'Der Dienst ist vorübergehend nicht verfügbar.',
    stream_interrupted: 'Die Antwort wurde unterbrochen.',
    cancelled: 'Die Anfrage wurde abgebrochen.',
    unknown: 'Ein unerwarteter Fehler ist aufgetreten.',
    limit_reached: 'Sie haben das Limit Ihres Tarifs erreicht. Wechseln Sie zu einem größeren Tarif, um fortzufahren.',
  },
} as const satisfies Translation<typeof source>;
