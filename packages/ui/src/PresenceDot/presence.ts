/** Presence words from the catalog: alone ("Away", a PresenceDot) and with a person ("Ada Lovelace, away", an Avatar). */
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import type { Presence } from '../types.ts';

export function presenceLabel(presence: Presence): CopyText {
  switch (presence) {
    case 'online':
      return t('ui.presence.label.online');
    case 'away':
      return t('ui.presence.label.away');
    case 'busy':
      return t('ui.presence.label.busy');
    case 'offline':
      return t('ui.presence.label.offline');
  }
}

export function namedPresence(name: CopyText, presence: Presence): CopyText {
  switch (presence) {
    case 'online':
      return t('ui.presence.named.online', { name });
    case 'away':
      return t('ui.presence.named.away', { name });
    case 'busy':
      return t('ui.presence.named.busy', { name });
    case 'offline':
      return t('ui.presence.named.offline', { name });
  }
}
