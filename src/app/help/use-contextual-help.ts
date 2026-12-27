import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { useCopy, type CopyText } from '../../copy/index.ts';
import { useServices } from '../services.ts';
import { articlesForFeature, featureOfPath, featureTitleKey } from './contextual.ts';
import { useHelpPanel } from './overlays.ts';
import { helpIndexQuery } from './queries.ts';

/**
 * Opens help on the page on screen (with `help.contextual`, its first article, else the home): the header's "?" and,
 * on compact, the account menu's Help item (A2.40) do the same thing.
 */
export function useContextualHelp(): { readonly label: CopyText; readonly open: () => void } {
  const t = useCopy();
  const { api } = useServices();
  const queryClient = useQueryClient();
  const panel = useHelpPanel();
  const { pathname } = useLocation();
  const featureId = CAPABILITIES.help.contextual ? featureOfPath(pathname) : null;
  const titleKey = featureId === null ? null : featureTitleKey(featureId);
  // Read from the cache only: opening help loads the index; until then the button opens the home or loads it.
  const options = helpIndexQuery(api);
  const index = useQuery({ ...options, enabled: false });
  const about = featureId === null ? [] : articlesForFeature(featureId, index.data ?? []);
  const first = about[0];

  const label =
    titleKey === null ? t('help.headerButton.label') : t('help.headerButton.labelFor', { page: t(titleKey) });
  const open = (): void => {
    if (featureId === null) {
      panel.show();
      return;
    }
    if (first !== undefined) {
      panel.show({ kind: 'article', id: first.id });
      return;
    }
    // Not loaded yet: load the index, then open the page's first article (or the home when it has none).
    void queryClient.query(options).then(
      (entries) => {
        const article = articlesForFeature(featureId, entries)[0];
        panel.show(article === undefined ? { kind: 'home' } : { kind: 'article', id: article.id });
      },
      () => {
        panel.show();
      },
    );
  };
  return { label, open };
}
