/**
 * Settings › "Billing" (a shell settings section, capability `billing.enabled`; the dialog titles it): the
 * PaymentMethodCard (Update / Add opens the provider's customer portal: POST /v1/billing/portal, then the
 * platform opens its URL) and, with `billing.invoices`, the InvoiceList over GET /v1/billing/invoices (newest
 * pages first, "Show older invoices" for more; View opens the provider's hosted invoice).
 */
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { CursorPage, Invoice } from '../../api/contract/index.ts';
import { t } from '../../copy/index.ts';
import { ActionBar, InvoiceList, PaymentMethodCard, Stack, StateView, Text, useToast } from '@cuckcode/ui';
import { useServices } from '../services.ts';
import { toApiErrorBody, toAsyncState } from '../shell/index.ts';
import { INVOICE_PAGE_SIZE, invoicesQueryKey, subscriptionQuery } from './queries.ts';

const INVOICES: boolean = CAPABILITIES.billing.invoices;

function Invoices() {
  const { api, platform } = useServices();
  const query = useInfiniteQuery({
    queryKey: invoicesQueryKey,
    queryFn: ({ pageParam, signal }) =>
      api.listInvoices({ limit: INVOICE_PAGE_SIZE, ...(pageParam === null ? {} : { before: pageParam }) }, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (page: CursorPage<Invoice>) => page.prevCursor,
  });
  const invoices = query.data?.pages.flatMap((page) => page.data);
  const urls = new Map(invoices?.map((invoice) => [invoice.id, invoice.url]));
  return (
    <Stack gap="3">
      <Text weight="semibold">{t('billing.settings.billing.invoices')}</Text>
      <StateView
        state={toAsyncState({ status: query.status, data: invoices, error: query.error }, () => {
          void query.refetch();
        })}
        label={t('billing.settings.billing.invoicesLoading')}
        errorTitle={t('billing.settings.billing.invoicesError')}
      >
        {(list) => (
          <Stack gap="3">
            <InvoiceList
              label={t('billing.settings.billing.invoices')}
              invoices={list}
              canOpen={(invoice) => urls.get(invoice.id) != null}
              onOpen={(invoice) => {
                const url = urls.get(invoice.id);
                if (url != null) void platform.openExternal(url);
              }}
            />
            {query.hasNextPage ? (
              <ActionBar
                align="start"
                size="sm"
                actions={[
                  {
                    id: 'more',
                    label: t('billing.settings.billing.more'),
                    loading: query.isFetchingNextPage,
                    onSelect: () => {
                      void query.fetchNextPage();
                    },
                  },
                ]}
              />
            ) : null}
          </Stack>
        )}
      </StateView>
    </Stack>
  );
}

export function Component() {
  const { api, platform } = useServices();
  const toast = useToast();
  const subscription = useQuery(subscriptionQuery(api));
  const portal = useMutation({
    mutationFn: () => api.openBillingPortal(),
    onSuccess: ({ url }) => {
      void platform.openExternal(url);
    },
    onError: (error) => {
      toast.show({
        tone: 'danger',
        title: t('billing.settings.billing.portalFailed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
      });
    },
  });
  return (
    <Stack gap="5">
      <Text tone="muted" size="sm">
        {t('billing.settings.billing.description')}
      </Text>
      <StateView
        state={toAsyncState(subscription, () => {
          void subscription.refetch();
        })}
        label={t('billing.settings.plan.loading')}
        errorTitle={t('billing.settings.plan.errorTitle')}
      >
        {(current) => (
          <PaymentMethodCard
            headingLevel={4}
            method={current.paymentMethod}
            actions={[
              {
                id: 'portal',
                label:
                  current.paymentMethod === null
                    ? t('billing.settings.billing.add')
                    : t('billing.settings.billing.manage'),
                icon: 'externalLink',
                loading: portal.isPending,
                onSelect: () => {
                  portal.mutate();
                },
              },
            ]}
          />
        )}
      </StateView>
      {INVOICES ? <Invoices /> : null}
    </Stack>
  );
}
