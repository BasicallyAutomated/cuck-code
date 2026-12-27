import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { SchemaNode } from '../../types.ts';
import { SchemaView } from './SchemaView.tsx';

afterEach(cleanup);

const SCHEMA: SchemaNode = {
  type: 'WebhookDelivery',
  description: 'One attempt',
  properties: [
    { name: 'status', required: true, node: { type: 'string', enumValues: ['succeeded', 'failed'] } },
    {
      name: 'response',
      required: false,
      node: { type: 'object | null', properties: [{ name: 'body', required: true, node: { type: 'string' } }] },
    },
    { name: 'tags', required: false, node: { type: 'array', items: { type: 'string', description: 'A tag' } } },
  ],
};

describe('SchemaView', () => {
  it('a named region: the type, then each field with its type, required, allowed values and nested fields', () => {
    render(<SchemaView label={t('gallery.developers.schemaView.label')} schema={SCHEMA} />);
    const region = screen.getByRole('region', { name: t('gallery.developers.schemaView.label') });
    expect(region).toHaveTextContent('One attempt');
    const field = (name: string): HTMLElement => within(region).getByText(name).closest('li') as HTMLElement;
    const status = field('status');
    const response = field('response');
    const tags = field('tags');
    expect(status).toHaveTextContent(`status`);
    expect(status).toHaveTextContent(t('ui.schemaView.required'));
    expect(status).toHaveTextContent(t('ui.schemaView.oneOf', { values: 'succeeded, failed' }));
    expect(response).not.toHaveTextContent(t('ui.schemaView.required') + 'response');
    expect(response).toHaveTextContent('body');
    expect(tags).toHaveTextContent(t('ui.schemaView.each'));
    expect(tags).toHaveTextContent('A tag');
  });

  it('stops at maxDepth', () => {
    render(<SchemaView label={t('gallery.developers.schemaView.label')} schema={SCHEMA} maxDepth={1} />);
    expect(screen.queryByText('body')).toBeNull();
    expect(screen.getAllByText(t('ui.schemaView.deeper')).length).toBeGreaterThan(0);
  });
});
