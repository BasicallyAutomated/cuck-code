import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CopyText } from '../../../../../src/copy/index.ts';
import { QrCode } from './QrCode.tsx';
import { qrPath } from './qr.ts';

afterEach(cleanup);

const c = (text: string): CopyText => text as CopyText;
const URI = 'otpauth://totp/Updraft:ada%40example.com?secret=KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU&issuer=Updraft';

describe('QrCode', () => {
  it('is one image named by its label', () => {
    render(<QrCode value={URI} label={c('QR code for your authenticator app')} />);
    const image = screen.getByRole('img', { name: 'QR code for your authenticator app' });
    expect(image.getAttribute('viewBox')).toMatch(/^0 0 \d+ \d+$/);
    expect(image.querySelectorAll('path')).toHaveLength(1);
  });

  it('draws a square code with its quiet zone, denser for longer text and more correction', () => {
    const short = qrPath('hi', 'L');
    const long = qrPath(URI, 'H');
    // Version 1 is 21 modules; the quiet zone adds 4 each side.
    expect(short.side).toBe(29);
    expect(long.side).toBeGreaterThan(short.side);
    // The finder pattern's corner module (the quiet zone's first dark one) is drawn.
    expect(short.path.startsWith('M4,4h1v1h-1z')).toBe(true);
  });
});
