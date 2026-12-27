import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { fitScale } from './fit.ts';
import { PageFrame } from './PageFrame.tsx';

afterEach(cleanup);

describe('PageFrame', () => {
  it('frames the page sandboxed, never same-origin, and names it', () => {
    render(<PageFrame src="https://preview.test/p/" title={t('gallery.layout.pageFrame.label')} size={null} />);
    const frame = screen.getByTitle(t('gallery.layout.pageFrame.label'));
    expect(frame.getAttribute('src')).toBe('https://preview.test/p/');
    expect(frame.getAttribute('sandbox')).toContain('allow-scripts');
    expect(frame.getAttribute('sandbox')).not.toContain('allow-same-origin');
  });
  it('sizes the page at the device size', () => {
    render(
      <PageFrame
        src="https://preview.test/p/"
        title={t('gallery.layout.pageFrame.label')}
        size={{ width: 390, height: 844 }}
      />,
    );
    const frame = screen.getByTitle(t('gallery.layout.pageFrame.label'));
    expect(frame.style.inlineSize).toBe('390px');
    expect(frame.style.blockSize).toBe('844px');
  });
  it('shrinks to fit, never enlarges, and fills with no size', () => {
    expect(fitScale({ width: 1440, height: 900 }, { width: 720, height: 900 })).toBe(0.5);
    expect(fitScale({ width: 390, height: 844 }, { width: 2000, height: 2000 })).toBe(1);
    expect(fitScale(null, { width: 100, height: 100 })).toBe(1);
    expect(fitScale({ width: 390, height: 844 }, { width: 0, height: 0 })).toBe(1);
  });
});
