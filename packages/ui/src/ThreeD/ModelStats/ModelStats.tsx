/**
 * ModelStats — a model's figures (the props' JSDoc in ../../types.ts says when to use it): a DescriptionList of
 * triangles, vertices, draw calls, materials, textures and the file's size, in the catalog's locale.
 */
import { t } from '../../adapters/strings.ts';
import type { DescriptionItem, ModelStatsProps } from '../../types.ts';
import { DescriptionList } from '../../DescriptionList/DescriptionList.tsx';
import { formatBytes, formatWhole } from '../lib/format.ts';

export function ModelStats({ stats, label }: ModelStatsProps) {
  const items: DescriptionItem[] = [
    { id: 'triangles', term: t('ui.threeD.stats.triangles'), details: formatWhole(stats.triangles) },
    { id: 'vertices', term: t('ui.threeD.stats.vertices'), details: formatWhole(stats.vertices) },
    { id: 'drawCalls', term: t('ui.threeD.stats.drawCalls'), details: formatWhole(stats.drawCalls) },
    { id: 'materials', term: t('ui.threeD.stats.materials'), details: formatWhole(stats.materials) },
    { id: 'textures', term: t('ui.threeD.stats.textures'), details: formatWhole(stats.textures) },
    { id: 'size', term: t('ui.threeD.stats.size'), details: formatBytes(stats.bytes) },
  ];
  return (
    <div data-ui="model-stats">
      <DescriptionList items={items} layout="columns" label={label ?? t('ui.threeD.stats.label')} />
    </div>
  );
}
