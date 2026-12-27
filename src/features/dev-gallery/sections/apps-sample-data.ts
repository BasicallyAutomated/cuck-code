/**
 * The sample app of the "Apps" gallery section: one block app ("Plant care") that uses every block type, and its seed
 * records (./apps-sample.tsx renders it). Its words are the gallery's copy (data in a real app).
 */
import type { AppBlock, AppDataRecord, BlockAppDocument } from '../../../api/contract/index.ts';
import { t } from '../../../copy/index.ts';

/** The sample's image URL (a stand-in: the gallery resolves it to a painted picture). */
export const SAMPLE_IMAGE_URL = 'https://images.example.com/plants.png';

/** The sample's 3D model URL (a stand-in: the gallery answers it with the mock's generated lamp). */
export const SAMPLE_MODEL_URL = 'https://models.example.com/desk-lamp.glb';

type BlockWords =
  | 'heading'
  | 'text'
  | 'imageAlt'
  | 'modelAlt'
  | 'statCount'
  | 'statSoil'
  | 'chartTitle'
  | 'formTitle'
  | 'submit'
  | 'tableTitle'
  | 'listTitle'
  | 'button'
  | 'cardTitle';

/** The sample's words for a block (data in the document). */
const s = (key: BlockWords): string => t(`gallery.apps.sample.blocks.${key}`);

/** The sample app's document (built when called: its words come from the catalog). */
export function sampleDocument(): BlockAppDocument {
  const rooms = [
    t('gallery.apps.sample.rooms.kitchen'),
    t('gallery.apps.sample.rooms.office'),
    t('gallery.apps.sample.rooms.bedroom'),
  ];
  const blocks: AppBlock[] = [
    { id: 'heading', type: 'heading', text: s('heading') },
    { id: 'text', type: 'text', text: s('text'), tone: 'muted' },
    { id: 'image', type: 'image', src: SAMPLE_IMAGE_URL, alt: s('imageAlt') },
    { id: 'model', type: 'model', url: SAMPLE_MODEL_URL, alt: s('modelAlt') },
    {
      id: 'figures',
      type: 'grid',
      columns: 2,
      children: [
        {
          id: 'count',
          type: 'stat',
          label: s('statCount'),
          value: { kind: 'aggregate', collection: 'plants', op: 'count' },
        },
        {
          id: 'soil',
          type: 'stat',
          label: s('statSoil'),
          value: { kind: 'expression', expression: 'pots * size * if(deluxe, 1.5, 1)' },
          format: { kind: 'number' },
        },
      ],
    },
    {
      id: 'chart',
      type: 'chart',
      chart: 'bar',
      title: s('chartTitle'),
      collection: 'plants',
      groupBy: 'room',
      measure: { op: 'count' },
    },
    {
      id: 'form',
      type: 'form',
      title: s('formTitle'),
      collection: 'plants',
      fields: ['name', 'room', 'water', 'watered'],
      submitLabel: s('submit'),
    },
    {
      id: 'table',
      type: 'table',
      title: s('tableTitle'),
      collection: 'plants',
      columns: ['name', 'room', 'water', 'watered'],
      allowDelete: true,
    },
    { id: 'list', type: 'list', title: s('listTitle'), collection: 'plants', primary: 'name', secondary: 'watered' },
    {
      id: 'calculator',
      type: 'card',
      title: s('cardTitle'),
      children: [
        { id: 'in-pots', type: 'input', variable: 'pots' },
        { id: 'in-size', type: 'input', variable: 'size' },
        { id: 'in-deluxe', type: 'input', variable: 'deluxe' },
        { id: 'reset', type: 'button', label: s('button'), action: { kind: 'resetVariables' } },
      ],
    },
    {
      id: 'tabs',
      type: 'tabs',
      tabs: [
        {
          id: 'care',
          label: t('gallery.apps.sample.tabs.care'),
          children: [{ id: 'care-text', type: 'text', text: s('text') }],
        },
        {
          id: 'log',
          label: t('gallery.apps.sample.tabs.log'),
          children: [{ id: 'log-list', type: 'list', collection: 'plants', primary: 'name', secondary: 'room' }],
        },
      ],
    },
  ];
  return {
    schemaVersion: 1,
    kind: 'blocks',
    collections: [
      {
        id: 'plants',
        label: t('gallery.apps.sample.collection'),
        fields: [
          { id: 'name', label: t('gallery.apps.sample.fields.name'), type: 'text', required: true },
          { id: 'room', label: t('gallery.apps.sample.fields.room'), type: 'choice', options: rooms },
          { id: 'water', label: t('gallery.apps.sample.fields.water'), type: 'number' },
          { id: 'watered', label: t('gallery.apps.sample.fields.watered'), type: 'date' },
        ],
      },
    ],
    variables: [
      { id: 'pots', label: t('gallery.apps.sample.inputs.pots'), type: 'number', initial: 3, min: 1, max: 20, step: 1 },
      {
        id: 'size',
        label: t('gallery.apps.sample.inputs.size'),
        type: 'choice',
        initial: 'small',
        options: [
          { id: 'small', label: t('gallery.apps.sample.inputs.small'), value: 1 },
          { id: 'large', label: t('gallery.apps.sample.inputs.large'), value: 3 },
        ],
      },
      { id: 'deluxe', label: t('gallery.apps.sample.inputs.deluxe'), type: 'toggle', initial: false },
    ],
    blocks,
  };
}

/** The sample's records (fixed dates: the gallery's screenshots never move). */
export function sampleRecords(): Readonly<Record<string, readonly AppDataRecord[]>> {
  const plant = (id: string, name: string, room: string, water: number, watered: string): AppDataRecord => ({
    id,
    values: { name, room, water, watered },
    createdAt: `${watered}T09:00:00.000Z`,
  });
  return {
    plants: [
      plant('p-1', t('gallery.apps.sample.records.fern'), t('gallery.apps.sample.rooms.kitchen'), 250, '2026-10-02'),
      plant('p-2', t('gallery.apps.sample.records.fig'), t('gallery.apps.sample.rooms.office'), 400, '2026-10-05'),
      plant('p-3', t('gallery.apps.sample.records.cactus'), t('gallery.apps.sample.rooms.office'), 50, '2026-10-08'),
    ],
  };
}

/** The ids of the sample's top-level blocks (what a specimen picks). */
export type SampleBlockId =
  'heading' | 'text' | 'image' | 'model' | 'figures' | 'chart' | 'form' | 'table' | 'list' | 'calculator' | 'tabs';
