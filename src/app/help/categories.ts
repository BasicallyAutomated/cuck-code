/**
 * The help center's topics, in the order its home lists them. An article names one by id in its front matter
 * (`category: basics`); one naming an id that is not here is listed under "More". Add a topic: an entry here and its
 * copy (`help.categories.<id>`); docs/recipes/write-help-articles-and-changelog.md.
 */
import type { CopyText } from '../../copy/index.ts';
import { t } from '../../copy/index.ts';
import type { IconName } from '@cuckcode/ui';

export interface HelpCategoryDef {
  readonly id: string;
  readonly icon: IconName;
  readonly title: () => CopyText;
  readonly description: () => CopyText;
}

export const HELP_CATEGORIES: readonly HelpCategoryDef[] = [
  {
    id: 'basics',
    icon: 'info',
    title: () => t('help.categories.basics.title'),
    description: () => t('help.categories.basics.description'),
  },
  {
    id: 'chat',
    icon: 'routeChat',
    title: () => t('help.categories.chat.title'),
    description: () => t('help.categories.chat.description'),
  },
  {
    id: 'work',
    icon: 'folder',
    title: () => t('help.categories.work.title'),
    description: () => t('help.categories.work.description'),
  },
  {
    id: 'personalize',
    icon: 'accessibility',
    title: () => t('help.categories.personalize.title'),
    description: () => t('help.categories.personalize.description'),
  },
  {
    id: 'account',
    icon: 'profile',
    title: () => t('help.categories.account.title'),
    description: () => t('help.categories.account.description'),
  },
];

/** The topic an unknown category id falls under. */
export const OTHER_CATEGORY: HelpCategoryDef = {
  id: 'other',
  icon: 'more',
  title: () => t('help.categories.other.title'),
  description: () => t('help.categories.other.description'),
};

/** The definition for a category id (unknown ids: OTHER_CATEGORY). */
export function categoryOf(id: string): HelpCategoryDef {
  return HELP_CATEGORIES.find((category) => category.id === id) ?? OTHER_CATEGORY;
}
