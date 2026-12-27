import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TestApp } from '../../../../../tests/unit/ui/apps-fixtures.tsx';

afterEach(cleanup);

describe('AppTextBlock', () => {
  it('one paragraph per blank-line-separated part, as text (never markup)', () => {
    render(<TestApp blocks={[{ id: 't', type: 'text', text: 'One <b>x</b>\n\n\nTwo', tone: 'muted' }]} />);
    const paragraphs = screen.getAllByText(/One|Two/);
    expect(paragraphs.map((paragraph) => paragraph.tagName)).toEqual(['P', 'P']);
    expect(paragraphs[0]).toHaveTextContent('One <b>x</b>');
    expect(document.querySelector('b')).toBeNull();
  });
});
