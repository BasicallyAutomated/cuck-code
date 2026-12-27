import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_BLOCK_SPECS, type AppBlock } from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import { withBlocks } from '../../../../../tests/unit/ui/apps-fixtures.tsx';
import { AppPropertyField } from './AppPropertyField.tsx';

afterEach(cleanup);

const DOC = withBlocks([]);

describe('AppPropertyField', () => {
  it('an optional text is removed when emptied', async () => {
    const onChange = vi.fn();
    const block: AppBlock = {
      id: 'f',
      type: 'form',
      collection: 'tasks',
      fields: ['title'],
      submitLabel: 'Add',
      title: 'T',
    };
    render(
      <AppPropertyField
        name="title"
        entry={APP_BLOCK_SPECS.form.props.title}
        value="T"
        block={block}
        document={DOC}
        onChange={onChange}
      />,
    );
    await userEvent.clear(screen.getByRole('textbox', { name: t('ui.apps.properties.names.title') }));
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it("a stat's value switches between data and a calculation", async () => {
    const onChange = vi.fn();
    const block: AppBlock = { id: 's', type: 'stat', label: 'S', value: { kind: 'expression', expression: 'rate' } };
    render(
      <AppPropertyField
        name="value"
        entry={APP_BLOCK_SPECS.stat.props.value}
        value={block.value}
        block={block}
        document={DOC}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole('textbox', { name: t('ui.apps.properties.expression') })).toHaveAccessibleDescription(
      t('ui.apps.properties.expressionHint', { names: 'rate, rush, size' }),
    );
    await userEvent.click(screen.getByRole('button', { name: t('ui.apps.properties.valueKinds.aggregate') }));
    expect(onChange).toHaveBeenLastCalledWith({ kind: 'aggregate', collection: 'tasks', op: 'count' });
  });

  it('children are not edited here', () => {
    const block: AppBlock = { id: 'c', type: 'card', children: [] };
    const { container } = render(
      <AppPropertyField
        name="children"
        entry={APP_BLOCK_SPECS.card.props.children}
        value={[]}
        block={block}
        document={DOC}
        onChange={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
