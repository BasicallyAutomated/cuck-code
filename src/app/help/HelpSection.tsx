/**
 * Settings › Help and feedback (capability group `help`; a shell settings section, src/app/shell/settings-sections.ts):
 * the help center, What's new with its unread dot, Send feedback and Contact support, as far as this build has them.
 * Each opens INSTEAD of the settings dialog (one modal at a time; Back returns to the page). The same entries as the
 * help center's "More help", so a phone, which has no rail, always reaches them from the profile picture.
 */
import { useInRouterContext } from 'react-router';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { useCopy } from '../../copy/index.ts';
import { HelpArticleList, SettingRow, type HelpArticleSummary } from '@cuckcode/ui';
import { SETTINGS_PARAM } from '../routes.ts';
import { FEEDBACK_PARAM, HELP_PARAM, useOpenInstead, WHATS_NEW_PARAM } from './overlays.ts';
import { useSupportAction } from './support.ts';
import { useWhatsNew } from './use-whats-new.ts';

const LEAVE = [SETTINGS_PARAM] as const;

export function Component() {
  // Opening help changes the URL: nothing to offer where settings render outside a router (a test, a preview).
  const routed = useInRouterContext();
  if (!routed) return null;
  return CAPABILITIES.help.whatsNew ? <WithNews /> : <HelpEntries unread={false} />;
}

function WithNews() {
  const { unread } = useWhatsNew();
  return <HelpEntries unread={unread.length > 0} />;
}

function HelpEntries({ unread }: { readonly unread: boolean }) {
  const t = useCopy();
  const openInstead = useOpenInstead();
  const support = useSupportAction((preset) => {
    openInstead(FEEDBACK_PARAM, preset, LEAVE);
  });
  const entries: (HelpArticleSummary & { readonly run: () => void })[] = [];
  if (CAPABILITIES.help.center) {
    entries.push({
      id: 'help-center',
      icon: 'help',
      title: t('help.actions.helpCenter'),
      summary: t('help.settings.helpCenter'),
      run: () => {
        openInstead(HELP_PARAM, '', LEAVE);
      },
    });
  }
  if (CAPABILITIES.help.whatsNew) {
    entries.push({
      id: 'whats-new',
      icon: 'whatsNew',
      title: t('help.actions.whatsNew'),
      summary: unread ? t('help.settings.whatsNewUnread') : t('help.settings.whatsNew'),
      unread,
      run: () => {
        openInstead(WHATS_NEW_PARAM, '', LEAVE);
      },
    });
  }
  if (CAPABILITIES.help.feedback) {
    entries.push({
      id: 'feedback',
      icon: 'feedback',
      title: t('help.actions.feedback'),
      summary: t('help.settings.feedback'),
      run: () => {
        openInstead(FEEDBACK_PARAM, '', LEAVE);
      },
    });
  }
  if (support !== null) {
    entries.push({
      id: 'support',
      icon: 'support',
      title: t('help.actions.support'),
      summary: t('help.settings.support'),
      run: support,
    });
  }
  return (
    <SettingRow>
      <HelpArticleList
        label={t('help.settings.title')}
        articles={entries}
        onOpen={(id) => entries.find((entry) => entry.id === id)?.run()}
      />
    </SettingRow>
  );
}
