/**
 * The "Help" gallery section, made by pnpm new:component --section help: the help center's parts (search, topics,
 * article lists, an article), the feedback form with its diagnostics preview, and the release notes, with sample data
 * (gallery copy, so the pseudo-locale marks it). Specimens go above the anchor; pnpm component:remove deletes the
 * section again with its last specimen.
 */
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  ChangelogEntry,
  ChangelogList,
  DiagnosticsPreview,
  FeedbackForm,
  HelpArticle,
  HelpArticleHeader,
  HelpArticleList,
  HelpButton,
  HelpCategoryList,
  HelpSearch,
  Inline,
  Text,
  UnreadDot,
  type ChangelogRelease,
  type FeedbackCategoryOption,
  type FeedbackFormValue,
  type HelpArticleSummary,
  type HelpCategory,
} from '@cuckcode/ui';

const noop = (): void => undefined;

const articles = (): readonly HelpArticleSummary[] =>
  (['start', 'shortcuts', 'themes'] as const).map((id) => ({
    id,
    title: t(`gallery.help.samples.articles.${id}.title`),
    summary: t(`gallery.help.samples.articles.${id}.summary`),
    category: t(`gallery.help.samples.articles.${id}.category`),
  }));

const categories = (): readonly HelpCategory[] => [
  {
    id: 'basics',
    icon: 'info',
    count: 4,
    title: t('gallery.help.samples.categories.basics.title'),
    description: t('gallery.help.samples.categories.basics.description'),
  },
  {
    id: 'chat',
    icon: 'routeChat',
    count: 3,
    title: t('gallery.help.samples.categories.chat.title'),
    description: t('gallery.help.samples.categories.chat.description'),
  },
  {
    id: 'account',
    icon: 'profile',
    count: 1,
    title: t('gallery.help.samples.categories.account.title'),
    description: t('gallery.help.samples.categories.account.description'),
  },
];

const releases = (): readonly ChangelogRelease[] => [
  {
    version: '1.4.0',
    date: '2026-10-16',
    sections: [
      {
        title: t('gallery.help.samples.releases.newest.features'),
        items: [
          t('gallery.help.samples.releases.newest.featureThemes'),
          t('gallery.help.samples.releases.newest.featureHelp'),
        ],
      },
      {
        title: t('gallery.help.samples.releases.newest.fixes'),
        items: [t('gallery.help.samples.releases.newest.fixStart')],
      },
    ],
  },
  {
    version: '1.0.0',
    date: '2026-09-01',
    sections: [
      {
        title: t('gallery.help.samples.releases.older.features'),
        items: [t('gallery.help.samples.releases.older.first')],
      },
    ],
  },
];

/** When the sample error happened (a machine timestamp). */
const SAMPLE_ERROR_AT = '2026-10-16T09:30:00Z';

const diagnosticsPayload = (): string =>
  JSON.stringify(
    {
      appVersion: '1.4.0',
      platform: 'web',
      os: 'linux',
      locale: 'en',
      recentErrors: [t('gallery.help.diagnosticsPreview.error')],
    },
    null,
    2,
  );

function HelpSearchSpecimen() {
  const [query, setQuery] = useState('theme');
  const all = articles();
  const needle = query.trim().toLowerCase();
  const results = all.filter((article) => article.title.toLowerCase().includes(needle));
  return <HelpSearch query={query} onQueryChange={setQuery} results={results} onOpen={noop} />;
}

type FeedbackKind = 'bug' | 'idea' | 'praise' | 'other';

function FeedbackFormSpecimen() {
  const kinds: readonly FeedbackCategoryOption<FeedbackKind>[] = (['bug', 'idea', 'praise', 'other'] as const).map(
    (value) => ({ value, label: t(`gallery.help.feedbackForm.${value}`) }),
  );
  const [value, setValue] = useState<FeedbackFormValue<FeedbackKind>>({
    category: 'idea',
    message: '',
    includeDiagnostics: true,
  });
  return (
    <FeedbackForm
      value={value}
      onChange={setValue}
      categories={kinds}
      onSubmit={noop}
      diagnostics={<DiagnosticsSpecimen />}
    />
  );
}

function DiagnosticsSpecimen() {
  return (
    <DiagnosticsPreview
      label={t('gallery.help.diagnosticsPreview.label')}
      fields={[
        { id: 'version', label: t('gallery.help.diagnosticsPreview.version'), value: '1.4.0' },
        { id: 'platform', label: t('gallery.help.diagnosticsPreview.platform'), value: 'web · linux' },
        { id: 'locale', label: t('gallery.help.diagnosticsPreview.locale'), value: 'en' },
      ]}
      errors={[{ id: 'e1', title: t('gallery.help.diagnosticsPreview.error'), at: SAMPLE_ERROR_AT }]}
      payload={diagnosticsPayload()}
    />
  );
}

function ChangelogListSpecimen() {
  const [unread, setUnread] = useState<readonly string[]>(['1.4.0']);
  return (
    <ChangelogList
      label={t('gallery.help.changelogList.label')}
      releases={releases()}
      unread={unread}
      onMarkAllRead={() => {
        setUnread([]);
      }}
    />
  );
}

export function HelpSection() {
  const [first] = releases();
  return (
    <GallerySection name="help" title={t('gallery.help.title')}>
      <Specimen caption={t('gallery.help.helpButton.caption')}>
        <HelpButton label={t('gallery.help.helpButton.label')} />
      </Specimen>
      <Specimen caption={t('gallery.help.helpButton.unreadCaption')}>
        <HelpButton label={t('gallery.help.helpButton.label')} unread={t('gallery.help.helpButton.unread')} />
      </Specimen>
      <Specimen caption={t('gallery.help.unreadDot.caption')}>
        <Inline gap="2" align="center">
          <Text weight="semibold">{t('gallery.help.unreadDot.inline')}</Text>
          <UnreadDot label={t('gallery.help.unreadDot.label')} />
        </Inline>
      </Specimen>
      <Specimen caption={t('gallery.help.helpSearch.caption')}>
        <HelpSearchSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.help.helpCategoryList.caption')}>
        <HelpCategoryList label={t('gallery.help.helpCategoryList.label')} categories={categories()} onOpen={noop} />
      </Specimen>
      <Specimen caption={t('gallery.help.helpArticleList.caption')}>
        <HelpArticleList
          label={t('gallery.help.helpArticleList.label')}
          title={t('gallery.help.helpArticleList.title')}
          articles={articles()}
          onOpen={noop}
        />
      </Specimen>
      <Specimen caption={t('gallery.help.helpArticleHeader.caption')}>
        <HelpArticleHeader
          title={t('gallery.help.samples.articles.themes.title')}
          category={t('gallery.help.samples.articles.themes.category')}
          updated="2026-10-16"
          headingLevel={3}
        />
      </Specimen>
      <Specimen caption={t('gallery.help.helpArticle.caption')}>
        <HelpArticle
          title={t('gallery.help.samples.articles.themes.title')}
          category={t('gallery.help.samples.articles.themes.category')}
          updated="2026-10-16"
          headingLevel={3}
          related={articles().slice(1, 2)}
          onOpenRelated={noop}
          footer={<Text tone="muted">{t('gallery.help.helpArticle.footer')}</Text>}
        >
          <Text>{t('gallery.help.helpArticle.body')}</Text>
        </HelpArticle>
      </Specimen>
      <Specimen caption={t('gallery.help.feedbackForm.caption')}>
        <FeedbackFormSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.help.diagnosticsPreview.caption')}>
        <DiagnosticsSpecimen />
      </Specimen>
      {first === undefined ? null : (
        <Specimen caption={t('gallery.help.changelogEntry.caption')}>
          <ChangelogEntry release={first} unread />
        </Specimen>
      )}
      <Specimen caption={t('gallery.help.changelogList.caption')}>
        <ChangelogListSpecimen />
      </Specimen>
      {/* @gen:specimens:help */}
    </GallerySection>
  );
}
