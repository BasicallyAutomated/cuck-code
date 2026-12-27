import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PersonCell } from './PersonCell.tsx';

afterEach(cleanup);

describe('PersonCell', () => {
  it('shows the name, the second line and a named avatar', () => {
    render(<PersonCell name="Sam Rivera" secondary="sam@acme.example" avatar={{ initials: 'SR' }} presence="away" />);
    expect(screen.getByText('Sam Rivera', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText('sam@acme.example')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Sam Rivera/ })).toBeInTheDocument();
  });
});
