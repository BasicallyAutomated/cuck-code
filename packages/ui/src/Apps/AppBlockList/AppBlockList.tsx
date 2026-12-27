/**
 * AppBlockList — blocks in a column, each rendered by the runtime's registry (the props' JSDoc in ../../types.ts says
 * when to use it). The registry is read from the runtime, not imported, so layout blocks can render lists of blocks
 * without an import cycle.
 */
import type { ComponentType } from 'react';
import type { AppBlockListProps, AppBlockProps } from '../../types.ts';
import { Stack } from '../../Stack/Stack.tsx';
import { useAppRuntime } from '../runtime.ts';

export function AppBlockList({ blocks }: AppBlockListProps) {
  const { registry } = useAppRuntime();
  return (
    <Stack gap="4">
      {blocks.map((block) => {
        // The registry is keyed by type, so this entry's component takes exactly this block.
        const Block = registry[block.type].component as ComponentType<AppBlockProps>;
        return <Block key={block.id} block={block} />;
      })}
    </Stack>
  );
}
