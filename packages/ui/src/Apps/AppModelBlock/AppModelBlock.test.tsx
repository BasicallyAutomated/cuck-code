import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestApp } from '../../../../../tests/unit/ui/apps-fixtures.tsx';
import { t } from '../../../../../src/copy/index.ts';
import { AppBlockPicker } from '../AppBlockPicker/AppBlockPicker.tsx';
import { APP_BLOCKS, withoutAppBlocks } from '../registry.ts';

afterEach(cleanup);

const URL = 'https://models.example.com/lamp.glb';
const blocks = [{ id: 'm', type: 'model', url: URL, alt: 'A desk lamp' }] as const;

describe('AppModelBlock', () => {
  it('says 3D cannot be shown where the app runs without a model loader', () => {
    render(<TestApp blocks={blocks} />);
    expect(screen.getByText(t('ui.apps.model.unavailable.title'))).toBeInTheDocument();
  });

  it('shows the model viewer with a loader; without WebGL (jsdom) its fallback, and nothing is fetched', async () => {
    const loadModel = vi.fn(() => Promise.resolve(new Blob()));
    render(<TestApp blocks={blocks} loadModel={loadModel} />);
    expect(await screen.findByText(t('ui.threeD.fallback.unavailable.title'))).toBeInTheDocument();
    expect(loadModel).not.toHaveBeenCalled();
  });

  it('asks for an address while the block has none', () => {
    render(
      <TestApp
        blocks={[{ id: 'm', type: 'model', url: '', alt: '' }]}
        loadModel={() => Promise.reject(new Error('not called'))}
      />,
    );
    expect(screen.getByText(t('ui.apps.model.noAddress'))).toBeInTheDocument();
  });

  it('renders nothing and is not offered when the registry switches the type off', async () => {
    const registry = withoutAppBlocks(APP_BLOCKS, ['model']);
    const loadModel = vi.fn(() => Promise.resolve(new Blob()));
    const { container } = render(<TestApp blocks={blocks} registry={registry} loadModel={loadModel} />);
    expect(container.querySelector('[data-ui="scene-3d"]')).toBeNull();
    expect(screen.queryByText(t('ui.apps.model.unavailable.title'))).toBeNull();
    cleanup();

    render(<AppBlockPicker onPick={() => undefined} registry={registry} />);
    await userEvent.click(screen.getByRole('button', { name: t('ui.apps.builder.add') }));
    expect(await screen.findByRole('menuitem', { name: t('ui.apps.blocks.heading') })).toBeVisible();
    expect(screen.queryByRole('menuitem', { name: t('ui.apps.blocks.model') })).toBeNull();
  });

  it('is offered by the default registry', async () => {
    render(<AppBlockPicker onPick={() => undefined} />);
    await userEvent.click(screen.getByRole('button', { name: t('ui.apps.builder.add') }));
    expect(await screen.findByRole('menuitem', { name: t('ui.apps.blocks.model') })).toBeVisible();
  });
});
