/**
 * Delimited text: CSV files (`,` or `;`) and the tab-separated text spreadsheets put on the clipboard. RFC 4180
 * quoting (a field with the delimiter, a quote or a line break is quoted, quotes doubled), CRLF or LF line ends
 * (a final line break is not an empty last row). Writing uses CRLF and the same quoting Excel uses for TSV.
 *
 * Environment-neutral (main thread and workers).
 */

export type Delimiter = ',' | '\t' | ';';

/** Rows of fields. */
export function parseDelimited(text: string, delimiter: Delimiter): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let fieldStarted = false;
  const source = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const endRow = (): void => {
    row.push(field);
    rows.push(row);
    row = [];
    field = '';
    fieldStarted = false;
  };
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i] ?? '';
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"' && !fieldStarted && field === '') {
      quoted = true;
      fieldStarted = true;
      continue;
    }
    if (char === delimiter) {
      row.push(field);
      field = '';
      fieldStarted = false;
      continue;
    }
    if (char === '\r' || char === '\n') {
      if (char === '\r' && source[i + 1] === '\n') i += 1;
      endRow();
      continue;
    }
    field += char;
    fieldStarted = true;
  }
  if (field !== '' || fieldStarted || row.length > 0) endRow();
  return rows;
}

/** Rows of fields as delimited text (CRLF between rows, none after the last). */
export function toDelimited(rows: readonly (readonly string[])[], delimiter: Delimiter): string {
  const quote = (field: string): string =>
    field.includes(delimiter) || /["\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field;
  return rows.map((row) => row.map(quote).join(delimiter)).join('\r\n');
}

/** The delimiter a file most likely uses: the most frequent of tab, `;` and `,` on its first line (default `,`). */
export function detectDelimiter(text: string): Delimiter {
  let line = '';
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    if (!quoted && (char === '\n' || char === '\r')) break;
    if (!quoted) line += char;
  }
  const counts: [Delimiter, number][] = [
    ['\t', line.split('\t').length - 1],
    [';', line.split(';').length - 1],
    [',', line.split(',').length - 1],
  ];
  const [best] = counts.toSorted((a, b) => b[1] - a[1]);
  return best !== undefined && best[1] > 0 ? best[0] : ',';
}
