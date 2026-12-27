/**
 * The spreadsheet content's zod schemas (src/api/contract/sheet.ts), shared by the documents schemas (a sheet
 * document's `sheet`, and the create and update bodies). The limits are SHEET_LIMITS: an answer over them is refused
 * like any other malformed answer.
 */
import * as z from 'zod';
import { SHEET_LIMITS } from '../../contract/index.ts';
import { count, exactPartial, id } from '../schemas.ts';

const DISCRIMINATOR = 'kind' as const;

/** "A1" … "GR10000": a column of letters and a row number from 1. */
const address = z.string().regex(/^[A-Z]{1,3}[1-9]\d*$/);
const sizeKey = z.string().regex(/^\d+$/);
const decimals = z.number().int().min(0).max(10);

export const sheetPaletteColorSchema = z.enum(['neutral', 'accent', 'success', 'warning', 'danger']);

export const sheetNumberFormatSchema = z.discriminatedUnion(DISCRIMINATOR, [
  z.object({ kind: z.literal('general') }).readonly(),
  z.object({ kind: z.literal('number'), decimals }).readonly(),
  z.object({ kind: z.literal('currency'), currency: z.string().regex(/^[A-Z]{3}$/), decimals }).readonly(),
  z.object({ kind: z.literal('percent'), decimals }).readonly(),
  z.object({ kind: z.literal('date') }).readonly(),
]);

export const sheetCellStyleSchema = z
  .object(
    exactPartial({
      bold: z.boolean(),
      italic: z.boolean(),
      align: z.enum(['start', 'center', 'end']),
      wrap: z.boolean(),
      format: sheetNumberFormatSchema,
      fill: sheetPaletteColorSchema,
      color: sheetPaletteColorSchema,
    }),
  )
  .readonly();

export const sheetCellDataSchema = z
  .object(exactPartial({ input: z.string().max(SHEET_LIMITS.input), style: sheetCellStyleSchema }))
  .readonly();

export const sheetFilterSchema = z
  .object({ headerRow: count, hidden: z.record(sizeKey, z.array(z.string()).readonly()).readonly() })
  .readonly();

export const sheetChartSpecSchema = z
  .object({
    id,
    type: z.enum(['bar', 'line', 'donut']),
    range: z.string().regex(/^[A-Z]{1,3}[1-9]\d*(?::[A-Z]{1,3}[1-9]\d*)?$/),
    title: z.string().max(SHEET_LIMITS.name),
  })
  .readonly();

export const sheetDataSchema = z
  .object({
    id,
    name: z.string().min(1).max(SHEET_LIMITS.name),
    rowCount: z.number().int().min(1).max(SHEET_LIMITS.rows),
    columnCount: z.number().int().min(1).max(SHEET_LIMITS.columns),
    cells: z.record(address, sheetCellDataSchema).readonly(),
    ...exactPartial({
      columnWidths: z.record(sizeKey, z.number().positive()).readonly(),
      rowHeights: z.record(sizeKey, z.number().positive()).readonly(),
      frozen: z.object({ rows: count, columns: count }).readonly(),
      filter: sheetFilterSchema,
      charts: z.array(sheetChartSpecSchema).max(SHEET_LIMITS.charts).readonly(),
    }),
  })
  .readonly();

export const sheetContentSchema = z
  .object({ sheets: z.array(sheetDataSchema).min(1).max(SHEET_LIMITS.sheets).readonly() })
  .refine(
    (content) =>
      content.sheets.reduce((total, sheet) => total + Object.keys(sheet.cells).length, 0) <= SHEET_LIMITS.cells,
  )
  .readonly();
