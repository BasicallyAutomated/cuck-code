/**
 * Async states: StateView in all four states, ErrorState (full and compact), PageEdge, Spinner, the streaming
 * swell (labelled, bare and compact beside a row title), Skeleton.
 */
import type { ApiErrorBody } from '../../../api/contract/index.ts';
import { t } from '../../../copy/index.ts';
import {
  Button,
  ErrorState,
  Grid,
  Inline,
  PageEdge,
  Skeleton,
  Spinner,
  Stack,
  StateView,
  SwellIndicator,
  Text,
  VisuallyHidden,
  type AsyncState,
} from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';

const SAMPLE_ERROR: ApiErrorBody = {
  code: 'unavailable',
  // Developer-facing only; ErrorState never renders it.
  message: '',
  retryable: true,
  requestId: 'req_gallery_0001',
};

const noop = (): void => undefined;

type Items = readonly number[];

type StateCaption =
  | 'gallery.states.loadingTitle'
  | 'gallery.states.errorTitle'
  | 'gallery.states.emptyTitle'
  | 'gallery.states.successTitle';

const STATES: readonly { readonly caption: StateCaption; readonly state: AsyncState<Items> }[] = [
  { caption: 'gallery.states.loadingTitle', state: { status: 'loading' } },
  { caption: 'gallery.states.errorTitle', state: { status: 'error', error: SAMPLE_ERROR, retry: noop } },
  { caption: 'gallery.states.emptyTitle', state: { status: 'success', data: [] } },
  { caption: 'gallery.states.successTitle', state: { status: 'success', data: [1, 2, 3] } },
];

export function StatesSection() {
  return (
    <GallerySection name="states" title={t('gallery.sections.states')}>
      <Grid gap="6" minColumn="md">
        {STATES.map(({ caption, state }) => (
          <Specimen key={caption} caption={t(caption)}>
            <StateView
              state={state}
              label={t('gallery.states.label')}
              isEmpty={(items) => items.length === 0}
              empty={{
                title: t('gallery.states.emptyHeading'),
                description: t('gallery.states.emptyDescription'),
                action: <Button size="sm">{t('gallery.states.emptyAction')}</Button>,
              }}
            >
              {(items) => (
                <Stack gap="1" as="ul">
                  {items.map((n) => (
                    <li key={n}>
                      <Text>{t('gallery.states.item', { n })}</Text>
                    </li>
                  ))}
                </Stack>
              )}
            </StateView>
          </Specimen>
        ))}
        <Specimen caption={t('gallery.captions.compactError')}>
          <ErrorState error={SAMPLE_ERROR} onRetry={noop} compact />
        </Specimen>
        <Specimen caption={t('gallery.captions.pageEdge')}>
          <Stack gap="2">
            <PageEdge
              state="loading"
              reserveSpace
              loadingLabel={t('gallery.states.pageEdgeLoading')}
              endLabel={t('gallery.states.pageEdgeEnd')}
            />
            <PageEdge
              state="error"
              reserveSpace
              error={SAMPLE_ERROR}
              onRetry={noop}
              loadingLabel={t('gallery.states.pageEdgeLoading')}
              endLabel={t('gallery.states.pageEdgeEnd')}
            />
            <PageEdge
              state="end"
              reserveSpace
              loadingLabel={t('gallery.states.pageEdgeLoading')}
              endLabel={t('gallery.states.pageEdgeEnd')}
            />
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.captions.spinner')}>
          <Stack gap="3">
            <Spinner size="sm" />
            <Spinner size="md" />
            <Spinner size="lg" label={t('gallery.content.spinner')} />
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.captions.swell')}>
          <Stack gap="3">
            <SwellIndicator label={t('gallery.content.swellLabel')} />
            <SwellIndicator />
            <Inline gap="2" align="center">
              <Text size="sm" weight="medium">
                {t('gallery.states.item', { n: 1 })}
              </Text>
              <SwellIndicator compact />
              <VisuallyHidden>{t('gallery.content.swellHidden')}</VisuallyHidden>
            </Inline>
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.captions.skeleton')}>
          <Stack gap="3">
            <Skeleton lines={3} />
            <Skeleton shape="circle" />
            <Skeleton shape="block" size="sm" />
          </Stack>
        </Specimen>
        {/* @gen:specimens:states */}
      </Grid>
    </GallerySection>
  );
}
