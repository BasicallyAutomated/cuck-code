/**
 * AppStatBlock — one figure on a Tile titled by the block's label (the props' JSDoc in ../../types.ts says when to
 * use it): an aggregate waits for its collection (StateView: loading, error with Retry; no data is 0, not empty), an
 * expression follows the variables as they change.
 */
import { t } from '../../adapters/strings.ts';
import type { AppStatBlockProps } from '../../types.ts';
import { Stat } from '../../Stat/Stat.tsx';
import { StateView } from '../../StateView/StateView.tsx';
import { Tile } from '../../Tile/Tile.tsx';
import { aggregate, dataText, useAppRuntime } from '../runtime.ts';

export function AppStatBlock({ block }: AppStatBlockProps) {
  const runtime = useAppRuntime();
  const { value } = block;
  const format = block.format ?? { kind: 'number' as const };
  return (
    <Tile title={block.label} headingLevel={runtime.headingLevel} size="sm">
      {value.kind === 'expression' ? (
        <Stat value={runtime.evaluate(value.expression)} format={format} />
      ) : (
        <StateView
          state={runtime.records(value.collection)}
          label={t('ui.apps.stat.region', { name: dataText(block.label) })}
        >
          {(records) => <Stat value={aggregate(records, value.op, value.field)} format={format} />}
        </StateView>
      )}
    </Tile>
  );
}
