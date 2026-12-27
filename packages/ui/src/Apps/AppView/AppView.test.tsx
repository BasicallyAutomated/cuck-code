import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppBlockProps, AppBlockRegistry } from '../../types.ts';
import { t } from '../../../../../src/copy/index.ts';
import { TestApp } from '../../../../../tests/unit/ui/apps-fixtures.tsx';
import { APP_BLOCKS } from '../registry.ts';

afterEach(cleanup);

describe('AppView', () => {
  it('is a region named by its label holding the blocks in order', () => {
    render(
      <TestApp
        blocks={[
          { id: 'h', type: 'heading', text: 'Plan' },
          { id: 'p', type: 'text', text: 'First.\n\nSecond.' },
        ]}
      />,
    );
    const region = screen.getByRole('region', { name: t('ui.apps.builder.previewLabel') });
    expect(region).toHaveTextContent('PlanFirst.Second.');
    expect(screen.getByRole('heading', { level: 2, name: 'Plan' })).toBeVisible();
  });

  it('a code app shows its code slot, or says it cannot run here', () => {
    const code = {
      schemaVersion: 1,
      kind: 'code',
      html: '<p>x</p>',
      permissions: { storage: false, ai: false, fetchOrigins: [] },
    } as const;
    const { rerender } = render(<TestApp document={code} />);
    expect(screen.getByText(t('ui.apps.code.unavailable.title'))).toBeVisible();
    rerender(<TestApp document={code} code={<p>the frame</p>} />);
    expect(screen.getByText('the frame')).toBeVisible();
    expect(screen.queryByText(t('ui.apps.code.unavailable.title'))).toBeNull();
  });

  it('renders each type through the registry it is given', () => {
    function Shout({ block }: AppBlockProps) {
      return <p>{block.type === 'heading' ? block.text.toUpperCase() : ''}</p>;
    }
    const registry: AppBlockRegistry = { ...APP_BLOCKS, heading: { ...APP_BLOCKS.heading, component: Shout } };
    render(<TestApp blocks={[{ id: 'h', type: 'heading', text: 'Plan' }]} registry={registry} />);
    expect(screen.getByText('PLAN')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Plan' })).toBeNull();
  });

  it('starts its headings one level down when asked', () => {
    render(<TestApp blocks={[{ id: 'h', type: 'heading', text: 'Plan' }]} headingLevel={3} />);
    expect(screen.getByRole('heading', { level: 3, name: 'Plan' })).toBeVisible();
  });
});
