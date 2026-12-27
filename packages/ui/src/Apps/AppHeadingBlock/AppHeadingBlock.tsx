/** AppHeadingBlock — an app's section heading (the props' JSDoc in ../../types.ts says when to use it). */
import type { AppHeadingBlockProps } from '../../types.ts';
import { Heading } from '../../Heading/Heading.tsx';
import { useAppRuntime } from '../runtime.ts';

export function AppHeadingBlock({ block }: AppHeadingBlockProps) {
  const { headingLevel } = useAppRuntime();
  const sub = block.level === 3;
  return (
    <Heading level={sub ? (headingLevel === 2 ? 3 : 4) : headingLevel} size={sub ? 'md' : 'lg'}>
      {block.text}
    </Heading>
  );
}
