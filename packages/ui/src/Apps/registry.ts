/**
 * APP_BLOCKS — the block registry: for each block type of the contract's library (APP_BLOCK_SPECS), the component
 * that renders it, its icon and name in the builder, and the fresh block the builder adds. AppView renders through
 * it, AppOutline and AppBlockPicker list from it. The mapped type makes a missing type a compile error: a new block
 * type is a spec entry, a component and one entry here (docs/recipes/add-a-block-type.md). A team that renders a
 * type differently passes its own registry (`{ ...APP_BLOCKS, chart: { ...APP_BLOCKS.chart, component: Mine } }`).
 */
import type { AppBlockType, AppField, BlockAppDocument } from '../contract/app-contract.generated.ts';
import { t } from '../adapters/strings.ts';
import type { AppBlockRegistry } from '../types.ts';
import { AppButtonBlock } from './AppButtonBlock/AppButtonBlock.tsx';
import { AppCardBlock } from './AppCardBlock/AppCardBlock.tsx';
import { AppChartBlock } from './AppChartBlock/AppChartBlock.tsx';
import { AppFormBlock } from './AppFormBlock/AppFormBlock.tsx';
import { AppGridBlock } from './AppGridBlock/AppGridBlock.tsx';
import { AppHeadingBlock } from './AppHeadingBlock/AppHeadingBlock.tsx';
import { AppImageBlock } from './AppImageBlock/AppImageBlock.tsx';
import { AppInputBlock } from './AppInputBlock/AppInputBlock.tsx';
import { AppListBlock } from './AppListBlock/AppListBlock.tsx';
import { AppModelBlock } from './AppModelBlock/AppModelBlock.tsx';
import { AppStatBlock } from './AppStatBlock/AppStatBlock.tsx';
import { AppTableBlock } from './AppTableBlock/AppTableBlock.tsx';
import { AppTabsBlock } from './AppTabsBlock/AppTabsBlock.tsx';
import { AppTextBlock } from './AppTextBlock/AppTextBlock.tsx';

const firstCollection = (document: BlockAppDocument) => document.collections?.[0];
const fieldsOf = (document: BlockAppDocument): readonly AppField[] => firstCollection(document)?.fields ?? [];
const GROUPABLE = new Set(['choice', 'text', 'date', 'boolean']);

export const APP_BLOCKS: AppBlockRegistry = {
  heading: {
    component: AppHeadingBlock,
    icon: 'heading',
    label: () => t('ui.apps.blocks.heading'),
    create: (id) => ({ id, type: 'heading', text: t('ui.apps.defaults.heading') }),
  },
  text: {
    component: AppTextBlock,
    icon: 'blockText',
    label: () => t('ui.apps.blocks.text'),
    create: (id) => ({ id, type: 'text', text: t('ui.apps.defaults.text') }),
  },
  image: {
    component: AppImageBlock,
    icon: 'image',
    label: () => t('ui.apps.blocks.image'),
    create: (id) => ({ id, type: 'image', src: '', alt: '' }),
  },
  form: {
    component: AppFormBlock,
    icon: 'blockForm',
    label: () => t('ui.apps.blocks.form'),
    create: (id, document) => ({
      id,
      type: 'form',
      collection: firstCollection(document)?.id ?? '',
      fields: fieldsOf(document).map((field) => field.id),
      submitLabel: t('ui.apps.defaults.submit'),
    }),
  },
  input: {
    component: AppInputBlock,
    icon: 'blockInput',
    label: () => t('ui.apps.blocks.input'),
    create: (id, document) => ({ id, type: 'input', variable: document.variables?.[0]?.id ?? '' }),
  },
  table: {
    component: AppTableBlock,
    icon: 'blockTable',
    label: () => t('ui.apps.blocks.table'),
    create: (id, document) => ({
      id,
      type: 'table',
      collection: firstCollection(document)?.id ?? '',
      columns: fieldsOf(document).map((field) => field.id),
    }),
  },
  list: {
    component: AppListBlock,
    icon: 'list',
    label: () => t('ui.apps.blocks.list'),
    create: (id, document) => ({
      id,
      type: 'list',
      collection: firstCollection(document)?.id ?? '',
      primary: fieldsOf(document)[0]?.id ?? '',
    }),
  },
  chart: {
    component: AppChartBlock,
    icon: 'blockChart',
    label: () => t('ui.apps.blocks.chart'),
    create: (id, document) => ({
      id,
      type: 'chart',
      chart: 'bar',
      title: t('ui.apps.defaults.chart'),
      collection: firstCollection(document)?.id ?? '',
      groupBy: fieldsOf(document).find((field) => GROUPABLE.has(field.type))?.id ?? '',
      measure: { op: 'count' },
    }),
  },
  stat: {
    component: AppStatBlock,
    icon: 'blockStat',
    label: () => t('ui.apps.blocks.stat'),
    create: (id, document) => {
      const collection = firstCollection(document);
      const variable = document.variables?.[0];
      return {
        id,
        type: 'stat',
        label: t('ui.apps.defaults.stat'),
        value:
          collection !== undefined
            ? { kind: 'aggregate', collection: collection.id, op: 'count' }
            : { kind: 'expression', expression: variable?.id ?? '0' },
      };
    },
  },
  button: {
    component: AppButtonBlock,
    icon: 'blockButton',
    label: () => t('ui.apps.blocks.button'),
    create: (id) => ({ id, type: 'button', label: t('ui.apps.defaults.button'), action: { kind: 'resetVariables' } }),
  },
  grid: {
    component: AppGridBlock,
    icon: 'blockLayout',
    label: () => t('ui.apps.blocks.grid'),
    create: (id) => ({ id, type: 'grid', columns: 2, children: [] }),
  },
  tabs: {
    component: AppTabsBlock,
    icon: 'blockTabs',
    label: () => t('ui.apps.blocks.tabs'),
    create: (id) => ({
      id,
      type: 'tabs',
      tabs: [{ id: `${id}-tab-1`, label: t('ui.apps.defaults.tab', { number: 1 }), children: [] }],
    }),
  },
  card: {
    component: AppCardBlock,
    icon: 'blockCard',
    label: () => t('ui.apps.blocks.card'),
    create: (id) => ({ id, type: 'card', children: [] }),
  },
  model: {
    component: AppModelBlock,
    icon: 'model3d',
    label: () => t('ui.apps.blocks.model'),
    create: (id) => ({ id, type: 'model', url: '', alt: '' }),
  },
};

/** Renders nothing: a block of a type the build switched off. */
const NoBlock = () => null;

/**
 * `registry` with `types` switched off: the builder does not offer them and their blocks render nothing (a document
 * may still hold them; the validator still accepts them). The glue passes it where a capability removes a block
 * type (`CAPABILITIES.threeD.appsBlock` and the `model` block: src/app/apps/registry.ts).
 */
export function withoutAppBlocks(registry: AppBlockRegistry, types: readonly AppBlockType[]): AppBlockRegistry {
  const out: Record<string, unknown> = { ...registry };
  for (const type of types) out[type] = { ...registry[type], component: NoBlock, hidden: true };
  return out as AppBlockRegistry;
}
