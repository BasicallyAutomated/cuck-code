/**
 * A dialog opened from a sheet (the walk of accounts phase 3: a phone's Members sheet opening Share): it dims the sheet
 * under it like the page, with a backdrop of its own. Base UI draws none for a nested dialog unless told to, which
 * left the sheet's controls bright under the dialog.
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Button } from '../Button/Button.tsx';
import { Dialog } from './Dialog.tsx';

afterEach(cleanup);

const sheetTitle = t('gallery.sheet.endTitle');
const opener = t('gallery.overlays.dialogOpen');
const title = t('gallery.overlays.dialogTitle');

function SheetWithDialog() {
  const [inner, setInner] = useState(false);
  return (
    <Dialog open onOpenChange={() => undefined} title={sheetTitle} presentation="sheet">
      <Button
        onClick={() => {
          setInner(true);
        }}
      >
        {opener}
      </Button>
      <Dialog open={inner} onOpenChange={setInner} title={title}>
        {null}
      </Dialog>
    </Dialog>
  );
}

/** The modal backdrops on the page (each surface's scrim). */
const backdrops = (): Element[] => [...document.querySelectorAll('[role="presentation"][class*="backdrop"]')];

describe('a dialog opened from a sheet', () => {
  it('draws a backdrop of its own over the sheet, after the sheet’s, on the layer above it', async () => {
    render(<SheetWithDialog />);
    const sheet = await screen.findByRole('dialog', { name: sheetTitle });
    expect(backdrops()).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: opener }));
    const dialog = await screen.findByRole('dialog', { name: title });
    expect(backdrops()).toHaveLength(2);
    const [sheetScrim, dialogScrim] = backdrops() as [Element, Element];
    // The dialog's scrim is the centred one (not the drawer layer's): after the sheet in the page, under the dialog.
    expect(sheetScrim.className).toMatch(/drawer-backdrop/);
    expect(dialogScrim.className).not.toMatch(/drawer-backdrop/);
    expect(sheet.compareDocumentPosition(dialogScrim) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(dialogScrim.compareDocumentPosition(dialog) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
