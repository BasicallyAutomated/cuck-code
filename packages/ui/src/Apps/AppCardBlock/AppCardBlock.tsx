/**
 * AppCardBlock — an app's blocks grouped on a Card (the props' JSDoc in ../../types.ts says when to use it): the
 * title is a heading at the runtime's level, and names the card's section.
 */
import { useId } from 'react';
import type { AppCardBlockProps } from '../../types.ts';
import { Card } from '../../Card/Card.tsx';
import { Heading } from '../../Heading/Heading.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { AppBlockList } from '../AppBlockList/AppBlockList.tsx';
import { useAppRuntime } from '../runtime.ts';

export function AppCardBlock({ block }: AppCardBlockProps) {
  const { headingLevel } = useAppRuntime();
  const titleId = useId();
  const titled = block.title !== undefined;
  return (
    <Card as={titled ? 'section' : 'div'} {...(titled ? { 'aria-labelledby': titleId } : {})}>
      <Stack gap="3">
        {titled ? (
          <Heading level={headingLevel} size="md" id={titleId}>
            {block.title}
          </Heading>
        ) : null}
        <AppBlockList blocks={block.children} />
      </Stack>
    </Card>
  );
}
