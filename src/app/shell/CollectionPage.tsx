import { useInfiniteQuery, type QueryKey } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useCopy, type CopyText } from '../../copy/index.ts';
import { Card, Grid, Stack, StateView, Text, type EmptyStateProps } from '@cuckcode/ui';
import { CollectionFooter } from './CollectionFooter.tsx';
import { COLLECTION_PAGE_SIZE, collectionQueryOptions, type FetchCollectionPage } from './collection-query.ts';
import { useCollectionPaging } from './collection-paging.ts';
import styles from './collection.module.css';
import { ShellPage } from './ShellPage.tsx';

export { COLLECTION_PAGE_SIZE } from './collection-query.ts';

export interface CollectionCopy {
  /** Accessible name of the list region (announced with aria-busy while loading). */
  readonly regionLabel: CopyText;
  readonly empty: EmptyStateProps;
  readonly errorTitle: CopyText;
  /** Visible count above the grid. */
  readonly shown: (count: number) => CopyText;
  /** Announced after "Load more" succeeds. */
  readonly loaded: (added: number, total: number) => CopyText;
}

export interface CollectionPageProps<T> {
  readonly title: CopyText;
  readonly queryKey: QueryKey;
  /** The list endpoint. A feature that prefetches the page warms `collectionQueryOptions` with the same key. */
  readonly fetchPage: FetchCollectionPage<T>;
  readonly getKey: (item: T) => string;
  /** One item's card content (the template wraps it in a list-item Card). */
  readonly renderItem: (item: T) => ReactNode;
  readonly copy: CollectionCopy;
  readonly pageSize?: number;
}

/**
 * Page template for a paged collection (library, workspace): the page header (h1 in every state), then a
 * StateView over a cursor-paged infinite query — loading, error with retry, empty, or a grid of cards (newest
 * first) with a "Load more" control that follows the cursor towards older items.
 *
 * Accessibility: the visible count says how many items are shown, each successful "Load more" is announced
 * politely, and focus never falls to <body> when the footer control is swapped (button → end marker, or
 * retry → button).
 */
export function CollectionPage<T>({
  title,
  queryKey,
  fetchPage,
  getKey,
  renderItem,
  copy,
  pageSize = COLLECTION_PAGE_SIZE,
}: CollectionPageProps<T>) {
  const t = useCopy();
  const query = useInfiniteQuery(collectionQueryOptions(queryKey, fetchPage, pageSize));
  const { state, footer } = useCollectionPaging(query, copy.loaded);

  return (
    <ShellPage title={title}>
      <div className={styles['content']}>
        <StateView
          state={state}
          label={copy.regionLabel}
          isEmpty={(list) => list.length === 0}
          empty={copy.empty}
          errorTitle={copy.errorTitle}
        >
          {(list) => (
            <Stack gap="4">
              <Text size="sm" tone="muted">
                {copy.shown(list.length)}
              </Text>
              {/* The list sits in StateView's region, which already carries the accessible name. */}
              <Grid as="ul" minColumn="md" gap="4">
                {list.map((item) => (
                  <Card key={getKey(item)} as="li">
                    {renderItem(item)}
                  </Card>
                ))}
              </Grid>
              <CollectionFooter
                paging={footer}
                loadMoreLabel={t('shell.collection.loadMore')}
                errorTitle={t('shell.collection.loadMoreFailed')}
                endLabel={t('shell.collection.end')}
              />
            </Stack>
          )}
        </StateView>
      </div>
    </ShellPage>
  );
}
