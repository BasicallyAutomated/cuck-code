/**
 * AppPropertiesPanel — one block's properties, from its spec (the props' JSDoc in ../../types.ts says when to use
 * it): its kind as the heading, one AppPropertyField per property (children are edited in the outline), each with
 * its issue as the error in the catalog's words; an issue of the block itself above them.
 */
import { APP_BLOCK_SPECS, type AppPropEntry } from '../../contract/index.ts';
import type { AppPropertiesPanelProps } from '../../types.ts';
import { Callout } from '../../Callout/Callout.tsx';
import { Heading } from '../../Heading/Heading.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { withProperty } from '../AppBuilder/edit.ts';
import { AppPropertyField } from '../AppPropertyField/AppPropertyField.tsx';
import { issueText, issuesByProperty } from '../issues.ts';
import { APP_BLOCKS } from '../registry.ts';

export function AppPropertiesPanel({ block, document, onChange, issues = [], path }: AppPropertiesPanelProps) {
  const props: Readonly<Record<string, AppPropEntry>> = APP_BLOCK_SPECS[block.type].props;
  const byProperty = issuesByProperty(issues, path);
  const own = byProperty.get('') ?? byProperty.get('id');
  return (
    <Stack gap="4">
      <Heading level={3} size="md">
        {APP_BLOCKS[block.type].label()}
      </Heading>
      {own === undefined ? null : <Callout tone="danger">{issueText(own)}</Callout>}
      {Object.entries(props).map(([name, entry]) => {
        if (entry.spec.kind === 'children') return null;
        const issue = byProperty.get(name);
        return (
          <AppPropertyField
            key={name}
            name={name}
            entry={entry}
            value={(block as unknown as Readonly<Record<string, unknown>>)[name]}
            block={block}
            document={document}
            onChange={(value) => {
              onChange(withProperty(block, name, value));
            }}
            {...(issue === undefined ? {} : { error: issueText(issue) })}
          />
        );
      })}
    </Stack>
  );
}
