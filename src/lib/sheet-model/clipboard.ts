/**
 * Spreadsheet clipboard formats, the way Excel and Google Sheets exchange cells:
 *  - `text/plain`: tab-separated values (one line per row) of the cells as displayed;
 *  - `text/html`: a `<table>` of the same cells (bold and italic kept), which both read.
 * Copying within the app also keeps the block itself (inputs, formulas and styles) in memory: a paste whose text
 * is exactly what was copied pastes that block instead, so formulas shift as they do in a spreadsheet. Anything
 * else is pasted as typed values (an HTML table first, else the TSV).
 */
import type { SheetCellStyle } from '../../api/contract/index.ts';
import { parseDelimited, parseHtmlTable, toDelimited, toHtmlTable, type CellRange } from '../sheets/index.ts';
import { cellAt, sheetById } from './content.ts';
import type { PasteBlock, SheetStore } from './store.ts';

export interface ClipboardPayload {
  readonly text: string;
  readonly html: string;
  /** What a paste of `text` within the app pastes (formulas and styles). */
  readonly block: PasteBlock;
}

let lastCopy: { readonly text: string; readonly block: PasteBlock } | null = null;

/**
 * The clipboard formats of `range` on `sheetId`, remembered for an in-app paste. A `cut` pastes its formulas as
 * they were (no shift); the caller clears the cut cells.
 */
export function copyRange(store: SheetStore, sheetId: string, range: CellRange, cut = false): ClipboardPayload {
  const sheet = sheetById(store.getSnapshot().content, sheetId);
  const texts: string[][] = [];
  const html: { text: string; bold?: boolean; italic?: boolean }[][] = [];
  const cells: { input: string; style?: SheetCellStyle }[][] = [];
  for (let row = range.start.row; row <= range.end.row; row += 1) {
    const textRow: string[] = [];
    const htmlRow: { text: string; bold?: boolean; italic?: boolean }[] = [];
    const cellRow: { input: string; style?: SheetCellStyle }[] = [];
    for (let col = range.start.col; col <= range.end.col; col += 1) {
      const cell = sheet === undefined ? undefined : cellAt(sheet, row, col);
      const text = store.display(sheetId, row, col);
      textRow.push(text);
      htmlRow.push({
        text,
        ...(cell?.style?.bold === true ? { bold: true } : {}),
        ...(cell?.style?.italic === true ? { italic: true } : {}),
      });
      cellRow.push({ input: cell?.input ?? '', ...(cell?.style === undefined ? {} : { style: cell.style }) });
    }
    texts.push(textRow);
    html.push(htmlRow);
    cells.push(cellRow);
  }
  const payload: ClipboardPayload = {
    text: toDelimited(texts, '\t'),
    html: toHtmlTable(html),
    block: cut ? { cells, internal: true } : { cells, internal: true, origin: range.start },
  };
  lastCopy = { text: payload.text, block: payload.block };
  return payload;
}

/** What a paste of these clipboard contents writes: the in-app block when it is the last copy, else values. */
export function pasteBlock(text: string, html: string): PasteBlock | null {
  if (lastCopy !== null && text !== '' && normalize(text) === normalize(lastCopy.text)) return lastCopy.block;
  const rows = (html === '' ? null : parseHtmlTable(html)) ?? (text === '' ? null : parseDelimited(text, '\t'));
  if (rows === null || rows.length === 0) return null;
  return { cells: rows.map((row) => row.map((input) => ({ input }))) };
}

const normalize = (text: string): string => text.replace(/\r\n/g, '\n').replace(/\n$/, '');

/** Forgets the in-app copy (tests). */
export function resetClipboard(): void {
  lastCopy = null;
}
