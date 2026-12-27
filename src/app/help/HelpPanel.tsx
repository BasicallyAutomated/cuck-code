/**
 * The help center (capability `help.center`; its own lazy chunk): a Sheet over the page, its view in the URL
 * (./overlays.ts). Composed only from the library's Help parts:
 *  - home: HelpSearch, "About this page" (the page's articles: `help.contextual`), the topics (HelpCategoryList) and
 *    "More help" (What's new with its unread dot, Send feedback, Contact support, Keyboard shortcuts);
 *  - a topic: its articles;
 *  - an article: HelpArticle, its markdown body rendered by the app's markdown pipeline, the related articles and a
 *    "Still stuck?" foot.
 * Every view is a StateView over the articles' index (loading, error with retry, empty, populated). Opening a view
 * moves focus to its heading, so a screen reader hears where it is.
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { useCopy } from '../../copy/index.ts';
import { searchArticles } from '../../lib/help-content.ts';
import {
  Button,
  Callout,
  EmptyState,
  Heading,
  HelpArticle,
  HelpArticleList,
  HelpCategoryList,
  HelpSearch,
  Inline,
  Sheet,
  Skeleton,
  Stack,
  StateView,
  type HelpArticleSummary,
  type HelpCategory,
} from '@cuckcode/ui';
import { MarkdownPreview } from '../markdown/index.ts';
import { useServices } from '../services.ts';
import { toAsyncState, useShellLayout } from '../shell/index.ts';
import { openOverlay } from '../shell/command-palette/palette-state.ts';
import { useLocation } from 'react-router';
import { categoryOf, HELP_CATEGORIES, OTHER_CATEGORY } from './categories.ts';
import { articlesForFeature, featureOfPath } from './contextual.ts';
import { FEEDBACK_PARAM, useHelpPanel, useOpenInstead, WHATS_NEW_PARAM, type HelpView } from './overlays.ts';
import { helpArticleQuery, helpIndexQuery, type HelpEntry } from './queries.ts';
import { useSupportAction } from './support.ts';
import { useWhatsNew } from './use-whats-new.ts';

/** How long after a view change focus landing on the dialog itself is moved on to the new view's heading. */
const FOCUS_RESCUE_MS = 1_000;

const sameView = (a: HelpView, b: HelpView): boolean =>
  a.kind === b.kind && (a.kind === 'home' || (b.kind !== 'home' && a.id === b.id));

const summaryOf = (entry: HelpEntry): HelpArticleSummary => ({
  id: entry.id,
  title: entry.title,
  summary: entry.summary,
  category: categoryOf(entry.category).title(),
});

export interface HelpPanelProps {
  /** Null while closed (the panel stays mounted for its exit motion). */
  readonly view: HelpView | null;
}

export function HelpPanel({ view }: HelpPanelProps) {
  const t = useCopy();
  const { api } = useServices();
  const panel = useHelpPanel();
  const { layout } = useShellLayout();
  const index = useQuery(helpIndexQuery(api));
  // Keep showing the last view while the sheet plays its exit motion.
  const [lastView, setLastView] = useState<HelpView>(view ?? { kind: 'home' });
  if (view !== null && !sameView(view, lastView)) setLastView(view);
  const shown = view ?? lastView;
  // The view the panel opened on (focus stays with the sheet there); moving on focuses each new view's heading.
  const [openedOn, setOpenedOn] = useState<HelpView | null>(view);
  if (view === null && openedOn !== null) setOpenedOn(null);
  if (view !== null && openedOn === null) setOpenedOn(view);
  const opening = openedOn !== null && sameView(shown, openedOn);

  return (
    <Sheet
      open={view !== null}
      onOpenChange={(next) => {
        if (!next) panel.close();
      }}
      title={t('help.panel.title')}
      edge={layout === 'compact' ? 'bottom' : 'end'}
    >
      <StateView
        state={toAsyncState(index, () => void index.refetch())}
        label={t('help.panel.label')}
        errorTitle={t('help.panel.errorTitle')}
        isEmpty={(entries) => entries.length === 0}
        empty={{ title: t('help.panel.empty'), description: t('help.panel.emptyDescription'), icon: 'help' }}
      >
        {(entries) =>
          shown.kind === 'article' ? (
            <ArticleView id={shown.id} entries={entries} opening={opening} />
          ) : shown.kind === 'topic' ? (
            <TopicView id={shown.id} entries={entries} opening={opening} />
          ) : (
            <HomeView entries={entries} />
          )
        }
      </StateView>
    </Sheet>
  );
}

/**
 * Focus the view's heading when the person moved to it inside the panel; not for the view the panel opened on (the
 * sheet focuses itself then).
 */
function useFocusOnChange(key: string, opening: boolean) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (opening) return undefined;
    const focus = (): void => {
      ref.current?.focus();
    };
    focus();
    // The control that was pressed has just left the DOM, and the dialog's focus manager rescues focus to the dialog
    // itself a moment later: when it lands there, move it on to the heading.
    const dialog = ref.current?.closest('[role="dialog"]');
    const onFocusIn = (event: Event): void => {
      if (event.target === dialog) focus();
    };
    dialog?.addEventListener('focusin', onFocusIn);
    const stop = setTimeout(() => {
      dialog?.removeEventListener('focusin', onFocusIn);
    }, FOCUS_RESCUE_MS);
    return () => {
      clearTimeout(stop);
      dialog?.removeEventListener('focusin', onFocusIn);
    };
  }, [key, opening]);
  return ref;
}

function BackToHome() {
  const t = useCopy();
  const panel = useHelpPanel();
  return (
    <Inline>
      <Button
        variant="ghost"
        size="sm"
        icon="chevronLeft"
        onClick={() => {
          panel.show({ kind: 'home' });
        }}
      >
        {t('help.panel.back')}
      </Button>
    </Inline>
  );
}

function HomeView({ entries }: { readonly entries: readonly HelpEntry[] }) {
  const t = useCopy();
  const panel = useHelpPanel();
  const { pathname } = useLocation();
  const [query, setQuery] = useState('');
  const open = (id: string) => {
    panel.show({ kind: 'article', id });
  };
  const results = useMemo(() => searchArticles(entries, query).map(summaryOf), [entries, query]);
  const about = CAPABILITIES.help.contextual ? articlesForFeature(featureOfPath(pathname), entries) : [];
  const categories = useMemo<readonly HelpCategory[]>(() => {
    const known = HELP_CATEGORIES.map((category) => ({
      id: category.id,
      icon: category.icon,
      title: category.title(),
      description: category.description(),
      count: entries.filter((entry) => entry.category === category.id).length,
    }));
    const others = entries.filter((entry) => !HELP_CATEGORIES.some((category) => category.id === entry.category));
    const other = {
      id: OTHER_CATEGORY.id,
      icon: OTHER_CATEGORY.icon,
      title: OTHER_CATEGORY.title(),
      description: OTHER_CATEGORY.description(),
      count: others.length,
    };
    return [...known, other].filter((category) => category.count > 0);
  }, [entries]);

  return (
    <Stack gap="6">
      <HelpSearch query={query} onQueryChange={setQuery} results={results} onOpen={open} />
      {query.trim() !== '' ? null : (
        <>
          {about.length === 0 ? null : (
            <HelpArticleList
              label={t('help.panel.aboutPage')}
              title={t('help.panel.aboutPage')}
              articles={about.map(summaryOf)}
              onOpen={open}
            />
          )}
          <Stack gap="2">
            <Heading level={3} size="sm">
              {t('help.panel.topics')}
            </Heading>
            <HelpCategoryList
              label={t('help.panel.topics')}
              categories={categories}
              onOpen={(id) => {
                panel.show({ kind: 'topic', id });
              }}
            />
          </Stack>
          <MoreHelp />
        </>
      )}
    </Stack>
  );
}

/** What's new, Send feedback, Contact support and Keyboard shortcuts, as far as this build has them. */
function MoreHelp() {
  const t = useCopy();
  const panel = useHelpPanel();
  const switchTo = useOpenInstead();
  const support = useSupportAction((preset) => {
    switchTo(FEEDBACK_PARAM, preset);
  });
  const whatsNew = useWhatsNew();
  const entries: (HelpArticleSummary & { readonly run: () => void })[] = [];
  if (CAPABILITIES.help.whatsNew) {
    entries.push({
      id: 'whats-new',
      icon: 'whatsNew',
      title: t('help.actions.whatsNew'),
      summary: whatsNew.unread.length > 0 ? t('help.settings.whatsNewUnread') : t('help.settings.whatsNew'),
      unread: whatsNew.unread.length > 0,
      run: () => {
        switchTo(WHATS_NEW_PARAM);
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
        switchTo(FEEDBACK_PARAM);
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
  if (CAPABILITIES.commandPalette.enabled) {
    entries.push({
      id: 'shortcuts',
      icon: 'keyboard',
      title: t('help.actions.shortcuts'),
      run: () => {
        panel.close();
        openOverlay('shortcuts');
      },
    });
  }
  if (entries.length === 0) return null;
  return (
    <HelpArticleList
      label={t('help.panel.more')}
      title={t('help.panel.more')}
      articles={entries}
      onOpen={(id) => entries.find((entry) => entry.id === id)?.run()}
    />
  );
}

interface ViewProps {
  readonly id: string;
  readonly entries: readonly HelpEntry[];
  /** The panel opened on this view (the sheet has focus). */
  readonly opening: boolean;
}

function TopicView({ id, entries, opening }: ViewProps) {
  const t = useCopy();
  const panel = useHelpPanel();
  const titleRef = useFocusOnChange(`topic:${id}`, opening);
  const known = HELP_CATEGORIES.some((category) => category.id === id);
  const category = known ? categoryOf(id) : OTHER_CATEGORY;
  const inTopic = entries.filter((entry) =>
    known ? entry.category === id : !HELP_CATEGORIES.some((candidate) => candidate.id === entry.category),
  );
  return (
    <Stack gap="4">
      <BackToHome />
      <Heading level={3} size="xl" tabIndex={-1} ref={titleRef}>
        {category.title()}
      </Heading>
      <HelpArticleList
        label={t('help.panel.topicArticles', { topic: category.title() })}
        articles={inTopic.map(summaryOf)}
        onOpen={(article) => {
          panel.show({ kind: 'article', id: article });
        }}
        hideCategory
        empty={t('help.panel.empty')}
      />
    </Stack>
  );
}

function ArticleView({ id, entries, opening }: ViewProps) {
  const t = useCopy();
  const { api, markdown } = useServices();
  const panel = useHelpPanel();
  const switchTo = useOpenInstead();
  const support = useSupportAction((preset) => {
    switchTo(FEEDBACK_PARAM, preset);
  });
  const titleRef = useFocusOnChange(`article:${id}`, opening);
  const article = useQuery(helpArticleQuery(api, id, entries));
  const entry = entries.find((candidate) => candidate.id === id);

  if (entry === undefined) {
    return (
      <Stack gap="4">
        <BackToHome />
        <EmptyState
          title={t('help.article.notFound')}
          description={t('help.article.notFoundDescription')}
          illustration="noResults"
        />
      </Stack>
    );
  }
  const related = entry.related.flatMap((relatedId) => entries.filter((candidate) => candidate.id === relatedId));
  const renderKey = `help:${id}`;
  const footer =
    support === null && !CAPABILITIES.help.feedback ? undefined : (
      <Callout tone="neutral" icon="support">
        <Stack gap="2">
          {t('help.article.stillStuck')}
          <Inline gap="2" wrap>
            {support === null ? null : (
              <Button size="sm" variant="secondary" onClick={support}>
                {t('help.actions.support')}
              </Button>
            )}
            {CAPABILITIES.help.feedback ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  switchTo(FEEDBACK_PARAM);
                }}
              >
                {t('help.actions.feedback')}
              </Button>
            ) : null}
          </Inline>
        </Stack>
      </Callout>
    );
  return (
    <Stack gap="4">
      <BackToHome />
      <HelpArticle
        title={entry.title}
        category={categoryOf(entry.category).title()}
        headingLevel={3}
        titleRef={titleRef}
        related={related.map(summaryOf)}
        onOpenRelated={(relatedId) => {
          panel.show({ kind: 'article', id: relatedId });
        }}
        {...(entry.updated === null ? {} : { updated: entry.updated })}
        {...(footer === undefined ? {} : { footer })}
      >
        <StateView
          state={toAsyncState(article, () => void article.refetch())}
          label={t('help.panel.label')}
          errorTitle={t('help.article.errorTitle')}
          loading={<Skeleton lines={4} />}
        >
          {(loaded) =>
            loaded?.body === undefined ? null : (
              <MarkdownPreview
                client={markdown}
                renderKey={renderKey}
                scope={renderKey}
                markdown={loaded.body}
                images={api}
              />
            )
          }
        </StateView>
      </HelpArticle>
    </Stack>
  );
}
