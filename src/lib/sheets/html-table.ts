/**
 * HTML tables on the clipboard: Excel, Google Sheets and Numbers put a `text/html` table there next to the TSV.
 * `parseHtmlTable` reads the first table's cells with a tolerant scan (no DOM, no HTML sink: it only collects
 * text); `toHtmlTable` writes cells as an escaped table for `clipboardData.setData('text/html', …)`.
 *
 * Environment-neutral (main thread and workers).
 */

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
  });
}

const TAG = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

const colspanOf = (attributes: string): number => {
  const match = /\bcolspan\s*=\s*["']?(\d+)/i.exec(attributes);
  const span = match === null ? 1 : Number(match[1]);
  return Number.isFinite(span) && span >= 1 ? Math.min(span, 1000) : 1;
};

/** The first table's rows of cell text (padded to the widest row); null when the HTML has no table. */
export function parseHtmlTable(html: string): string[][] | null {
  const open = html.search(/<table\b/i);
  if (open < 0) return null;
  const rows: string[][] = [];
  let row: string[] | null = null;
  let cell: string | null = null;
  let span = 1;
  let skipDepth = 0;
  let last = open;
  let depth = 0;
  const appendText = (text: string): void => {
    if (cell === null || skipDepth > 0 || depth > 1) return;
    cell += text.replace(/\s+/g, ' ');
  };
  const closeCell = (): void => {
    if (row === null || cell === null) return;
    row.push(
      decodeEntities(cell)
        .replace(/ *\n */g, '\n')
        .trim(),
    );
    for (let i = 1; i < span; i += 1) row.push('');
    cell = null;
  };
  const closeRow = (): void => {
    closeCell();
    if (row !== null) rows.push(row);
    row = null;
  };
  TAG.lastIndex = open;
  for (let match = TAG.exec(html); match !== null; match = TAG.exec(html)) {
    appendText(html.slice(last, match.index));
    last = match.index + match[0].length;
    const name = (match[2] ?? '').toLowerCase();
    const closing = match[1] === '/';
    if (name === '') continue;
    if (name === 'style' || name === 'script') {
      skipDepth += closing ? -1 : 1;
      skipDepth = Math.max(0, skipDepth);
      continue;
    }
    if (name === 'table') {
      if (closing) {
        depth -= 1;
        if (depth <= 0) {
          last = -1;
          break;
        }
      } else depth += 1;
      continue;
    }
    if (depth > 1) continue;
    if (name === 'tr') {
      if (closing) closeRow();
      else {
        closeRow();
        row = [];
      }
    } else if (name === 'td' || name === 'th') {
      if (closing) closeCell();
      else {
        closeCell();
        row ??= [];
        cell = '';
        span = colspanOf(match[3] ?? '');
      }
    } else if (name === 'br' && cell !== null && skipDepth === 0) {
      cell += '\n';
    }
  }
  if (last >= 0) appendText(html.slice(last));
  closeRow();
  const width = Math.max(0, ...rows.map((r) => r.length));
  return rows.map((r) => [...r, ...Array.from({ length: width - r.length }, () => '')]);
}

export interface HtmlTableCell {
  readonly text: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
}

const escapeHtml = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** Cells as an HTML table (text escaped, line breaks as `<br>`, bold and italic as `<b>` and `<i>`). */
export function toHtmlTable(rows: readonly (readonly HtmlTableCell[])[]): string {
  const cells = (row: readonly HtmlTableCell[]): string =>
    row
      .map((cell) => {
        let content = escapeHtml(cell.text).replace(/\r?\n/g, '<br>');
        if (cell.italic === true) content = `<i>${content}</i>`;
        if (cell.bold === true) content = `<b>${content}</b>`;
        return `<td>${content}</td>`;
      })
      .join('');
  return `<table><tbody>${rows.map((row) => `<tr>${cells(row)}</tr>`).join('')}</tbody></table>`;
}
