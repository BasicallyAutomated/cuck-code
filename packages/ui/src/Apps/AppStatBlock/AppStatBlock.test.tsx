import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { formatValue } from '../../Chart/format.ts';
import { TestApp } from '../../../../../tests/unit/ui/apps-fixtures.tsx';

afterEach(cleanup);

describe('AppStatBlock', () => {
  it('an aggregate of a collection, in its format', () => {
    render(
      <TestApp
        blocks={[
          {
            id: 's',
            type: 'stat',
            label: 'Billable',
            value: { kind: 'aggregate', collection: 'tasks', op: 'sum', field: 'hours' },
            format: { kind: 'currency', currency: 'EUR' },
          },
          { id: 'n', type: 'stat', label: 'Tasks', value: { kind: 'aggregate', collection: 'tasks', op: 'count' } },
        ]}
      />,
    );
    expect(screen.getByRole('region', { name: 'Billable' })).toHaveTextContent(
      formatValue(13, { kind: 'currency', currency: 'EUR' }),
    );
    expect(screen.getByRole('region', { name: 'Tasks' })).toHaveTextContent('3');
  });

  it('a calculation over the variables, with no records to wait for', () => {
    render(
      <TestApp
        blocks={[{ id: 's', type: 'stat', label: 'Day rate', value: { kind: 'expression', expression: 'rate * 8' } }]}
        records={{ tasks: { status: 'loading' } }}
      />,
    );
    expect(screen.getByRole('region', { name: 'Day rate' })).toHaveTextContent(formatValue(400));
  });
});
