/** `/`: hero, features, screenshots, pricing, questions, download. Sections the config turns off are left out. */
import type { Plan } from '../../../src/api/contract/index.ts';
import type { Chrome } from '../chrome.ts';
import { DownloadButtons, type DownloadItem } from '../components/DownloadButtons.ts';
import { Faq } from '../components/Faq.ts';
import { FeatureGrid } from '../components/FeatureGrid.ts';
import { Hero } from '../components/Hero.ts';
import { PricingTable, type PlanItem } from '../components/PricingTable.ts';
import { ScreenshotStrip, type ScreenshotItem } from '../components/ScreenshotStrip.ts';
import { Section } from '../components/Section.ts';
import { DOCS_ROOT } from '../docs.ts';
import { html, type SafeHtml } from '../html.ts';
import type { DownloadLinks, FeatureSection, Screenshot } from '../types.ts';

export interface ScreenshotAsset {
  readonly src: string;
  readonly width: number;
  readonly height: number;
}

export interface LandingInput {
  readonly features: readonly FeatureSection[];
  readonly screenshots: readonly (Screenshot & {
    readonly lightAsset: ScreenshotAsset | null;
    readonly darkAsset: ScreenshotAsset | null;
  })[];
  readonly plans: readonly Plan[] | null;
}

/** Amount in minor units → the locale's currency format (the currency's own number of decimals). */
export function formatMoney(locale: string, amountMinor: number, currency: string): string {
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(amountMinor / 10 ** digits);
}

export function planItems(chrome: Chrome, plans: readonly Plan[], action: string): PlanItem[] {
  const { copy, locale, t } = chrome;
  return plans.map((plan) => {
    const month = plan.price?.month ?? null;
    const year = plan.price?.year ?? null;
    const price =
      month !== null
        ? t(copy.pricing.perMonth, { price: formatMoney(locale, month.amountMinor, month.currency) })
        : year !== null
          ? formatMoney(locale, year.amountMinor, year.currency)
          : copy.pricing.free;
    return {
      name: plan.name,
      description: t(plan.description),
      price,
      alternative:
        month !== null && year !== null
          ? t(copy.pricing.perYear, { price: formatMoney(locale, year.amountMinor, year.currency) })
          : null,
      highlights: plan.highlights,
      recommended: plan.recommended ? copy.pricing.recommended : null,
      action: { href: action, label: t(copy.pricing.choose, { plan: plan.name }) },
    };
  });
}

/** Fills `{version}` and `{name}` (the product name as the installers spell it, URL-encoded). */
export function downloadItems(chrome: Chrome, links: DownloadLinks, version: string): DownloadItem[] {
  const { copy } = chrome;
  const url = (template: string | null): string | null =>
    template === null
      ? null
      : template.replaceAll('{version}', version).replaceAll('{name}', encodeURIComponent(chrome.appName));
  const items: (DownloadItem | null)[] = [
    pick(url(links.windows), copy.download.platforms.windows, 'monitor'),
    pick(url(links.macos), copy.download.platforms.macos, 'apple'),
    pick(url(links.linuxDeb), copy.download.platforms.linuxDeb, 'download'),
    pick(url(links.linuxRpm), copy.download.platforms.linuxRpm, 'download'),
    pick(url(links.web), copy.download.platforms.web, 'globe'),
  ];
  const present = items.filter((item): item is DownloadItem => item !== null);
  return present.map((item, index) => (index === 0 ? { ...item, primary: true } : item));
}

function pick(href: string | null, label: string, icon: string): DownloadItem | null {
  return href === null ? null : { href, label, icon };
}

export function landingPage(chrome: Chrome, input: LandingInput): SafeHtml {
  const { copy, t, config } = chrome;
  const downloads = downloadItems(chrome, config.downloads, config.version);
  const sections: SafeHtml[] = [];

  sections.push(
    Hero({
      title: copy.hero.title,
      lede: chrome.brand.app.description.long,
      logo: chrome.assets.logo,
      actions: [
        ...(downloads.length > 0 ? [{ href: '#download', label: t(copy.hero.primary), icon: 'download' }] : []),
        { href: DOCS_ROOT, label: copy.hero.secondary, variant: 'secondary' as const },
      ],
    }),
  );

  if (input.features.length > 0) {
    sections.push(
      Section({
        id: 'features',
        title: copy.features.title,
        lede: t(copy.features.lede),
        children: FeatureGrid({
          items: input.features.map((feature) => ({
            icon: feature.icon,
            title: t(copy.features.items[feature.copy].title),
            body: t(copy.features.items[feature.copy].body),
          })),
        }),
      }),
    );
  }

  if (input.screenshots.length > 0) {
    const items: ScreenshotItem[] = input.screenshots.map((shot) => ({
      caption: copy.screenshots.items[shot.caption].caption,
      alt: t(copy.screenshots.items[shot.caption].alt),
      light: shot.lightAsset,
      dark: shot.darkAsset,
      placeholder: copy.screenshots.placeholder,
    }));
    sections.push(
      Section({
        id: 'screenshots',
        title: copy.screenshots.title,
        lede: copy.screenshots.lede,
        tone: 'sunken',
        children: ScreenshotStrip({ items, label: copy.screenshots.label }),
      }),
    );
  }

  if (input.plans !== null && input.plans.length > 0) {
    sections.push(
      Section({
        id: 'pricing',
        title: copy.pricing.title,
        lede: copy.pricing.lede,
        children: PricingTable({ plans: planItems(chrome, input.plans, config.downloads.web ?? '#download') }),
      }),
    );
  }

  sections.push(
    Section({
      id: 'faq',
      title: copy.faq.title,
      tone: 'sunken',
      children: Faq({ items: copy.faq.items.map((item) => ({ question: t(item.question), answer: t(item.answer) })) }),
    }),
  );

  if (downloads.length > 0) {
    sections.push(
      Section({
        id: 'download',
        title: t(copy.download.title),
        lede: copy.download.lede,
        children: DownloadButtons({ items: downloads }),
      }),
    );
  }

  return chrome.page({ url: '/', title: null, current: 'home', children: html`${sections}` });
}
