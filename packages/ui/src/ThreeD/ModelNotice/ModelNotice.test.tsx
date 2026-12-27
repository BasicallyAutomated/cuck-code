import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { MODEL_LIMITS, type ModelRefusal } from '../../lib/gltf/prepare.ts';
import { ModelNotice } from './ModelNotice.tsx';

afterEach(cleanup);

const REFUSALS: readonly ModelRefusal[] = [
  'invalid',
  'version',
  'external',
  'compressed',
  'tooLarge',
  'tooComplex',
  'textures',
  'empty',
];

describe('ModelNotice', () => {
  it.each(REFUSALS)('says why a model is refused (%s), as a status', (kind) => {
    render(<ModelNotice kind={kind} />);
    expect(screen.getByRole('status')).toHaveTextContent(t(`ui.threeD.notice.${kind}.title`));
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('names the limits the model went over', () => {
    const limits = { ...MODEL_LIMITS, maxTriangles: 2_500, maxDrawCalls: 12 };
    render(<ModelNotice kind="tooComplex" limits={limits} />);
    expect(
      screen.getByText(t('ui.threeD.notice.tooComplex.description', { triangles: '2,500', drawCalls: '12' })),
    ).toBeInTheDocument();
  });

  it('a failed download is an alert with Try again', async () => {
    const onRetry = vi.fn();
    render(<ModelNotice kind="failed" onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toHaveTextContent(t('ui.threeD.notice.failed.title'));
    await userEvent.click(screen.getByRole('button', { name: t('ui.threeD.notice.retry') }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
