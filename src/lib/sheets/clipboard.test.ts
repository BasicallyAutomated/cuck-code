/** Delimited text (CSV, the clipboard's TSV) and clipboard HTML tables. */
import { describe, expect, it } from 'vitest';
import { detectDelimiter, parseDelimited, toDelimited } from './csv.ts';
import { decodeEntities, parseHtmlTable, toHtmlTable } from './html-table.ts';

describe('parseDelimited', () => {
  it('reads plain rows, CRLF or LF, without an empty last row', () => {
    expect(parseDelimited('a,b\r\nc,d\r\n', ',')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
    expect(parseDelimited('a,b\nc,d', ',')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
    expect(parseDelimited('', ',')).toEqual([]);
    expect(parseDelimited('\n', ',')).toEqual([['']]);
  });

  it('keeps empty fields', () => {
    expect(parseDelimited('a,,c,', ',')).toEqual([['a', '', 'c', '']]);
    expect(parseDelimited('a\t\tc', '\t')).toEqual([['a', '', 'c']]);
  });

  it('reads RFC 4180 quoting: delimiters, quotes and line breaks inside', () => {
    expect(parseDelimited('"a,b","say ""hi""","line\nbreak"\n1,2,3', ',')).toEqual([
      ['a,b', 'say "hi"', 'line\nbreak'],
      ['1', '2', '3'],
    ]);
    expect(parseDelimited('""', ',')).toEqual([['']]);
    expect(parseDelimited('x;"y;z"', ';')).toEqual([['x', 'y;z']]);
  });

  it('drops a byte order mark', () => {
    expect(parseDelimited('\uFEFFname,qty\nx,1', ',')).toEqual([
      ['name', 'qty'],
      ['x', '1'],
    ]);
  });
});

describe('toDelimited', () => {
  it('quotes only what needs it, CRLF between rows', () => {
    expect(
      toDelimited(
        [
          ['a', 'b,c'],
          ['say "hi"', 'two\nlines'],
        ],
        ',',
      ),
    ).toBe('a,"b,c"\r\n"say ""hi""","two\nlines"');
    expect(toDelimited([['a\tb', 'c,d']], '\t')).toBe('"a\tb"\tc,d');
  });

  it('round-trips', () => {
    const rows = [
      ['Name', 'Note', 'Amount'],
      ['Ana', 'likes "tea", a lot', '12.5'],
      ['Bo', 'multi\nline', ''],
      ['', '', ''],
    ];
    for (const delimiter of [',', '\t', ';'] as const) {
      expect(parseDelimited(toDelimited(rows, delimiter), delimiter)).toEqual(rows);
    }
  });
});

describe('detectDelimiter', () => {
  it('picks the most frequent separator on the first line', () => {
    expect(detectDelimiter('a\tb\tc\n1,2')).toBe('\t');
    expect(detectDelimiter('a;b;c\n1,5;2')).toBe(';');
    expect(detectDelimiter('a,b\n')).toBe(',');
    expect(detectDelimiter('"x;y;z",b\n')).toBe(',');
    expect(detectDelimiter('single')).toBe(',');
  });
});

/** What Excel (Windows) puts on the clipboard as text/html, trimmed. */
const EXCEL_HTML = `<html xmlns:o="urn:schemas-microsoft-com:office:office">
<head><meta http-equiv=Content-Type content="text/html; charset=utf-8">
<style><!--table {mso-displayed-decimal-separator:"\\.";} td {padding-top:1px;}--></style></head>
<body link="#0563C1">
<!--StartFragment-->
<table border=0 cellpadding=0 cellspacing=0 width=128 style='border-collapse: collapse;width:96pt'>
 <col width=64 span=2 style='width:48pt'>
 <tr height=20 style='height:15.0pt'>
  <td height=20 class=xl65 width=64 style='height:15.0pt;width:48pt'>Fruit</td>
  <td class=xl65 width=64 style='width:48pt'>Qty</td>
 </tr>
 <tr height=20 style='height:15.0pt'>
  <td height=20 style='height:15.0pt'>Fish &amp; chips</td>
  <td align=right x:num>10</td>
 </tr>
 <tr height=20 style='height:15.0pt'>
  <td height=20 colspan=2 style='height:15.0pt'>Line one<br>
  line two</td>
 </tr>
</table>
<!--EndFragment-->
</body></html>`;

/** What Google Sheets puts on the clipboard. */
const SHEETS_HTML =
  '<meta charset="utf-8"><google-sheets-html-origin><style type="text/css"><!--td {border: 1px solid #cccccc;}--></style>' +
  '<table xmlns="http://www.w3.org/1999/xhtml" cellspacing="0" cellpadding="0" dir="ltr" border="1" data-sheets-root="1">' +
  '<colgroup><col width="100"/><col width="100"/></colgroup><tbody>' +
  '<tr style="height:21px;"><td style="overflow:hidden;" data-sheets-value="{&quot;1&quot;:2,&quot;2&quot;:&quot;a&lt;b&quot;}">a&lt;b</td>' +
  '<td style="text-align:right;" data-sheets-value="{&quot;1&quot;:3,&quot;3&quot;:3.5}">3.5</td></tr>' +
  '<tr style="height:21px;"><td></td><td>caf&#233; &#x2615;&nbsp;</td></tr>' +
  '</tbody></table></google-sheets-html-origin>';

describe('parseHtmlTable', () => {
  it('reads an Excel clipboard table (styles, comments, colspan, <br>)', () => {
    expect(parseHtmlTable(EXCEL_HTML)).toEqual([
      ['Fruit', 'Qty'],
      ['Fish & chips', '10'],
      ['Line one\nline two', ''],
    ]);
  });

  it('reads a Google Sheets clipboard table (entities, attributes with >)', () => {
    expect(parseHtmlTable(SHEETS_HTML)).toEqual([
      ['a<b', '3.5'],
      ['', 'café ☕'],
    ]);
  });

  it('reads th cells, pads short rows and skips nested tables', () => {
    expect(
      parseHtmlTable(
        '<table><tr><th>A</th><th>B</th><th>C</th></tr><tr><td>1<table><tr><td>x</td></tr></table></td></tr></table>',
      ),
    ).toEqual([
      ['A', 'B', 'C'],
      ['1', '', ''],
    ]);
  });

  it('answers null without a table, and copes with an unclosed one', () => {
    expect(parseHtmlTable('<p>hello</p>')).toBeNull();
    expect(parseHtmlTable('plain text')).toBeNull();
    expect(parseHtmlTable('<table><tr><td>a<td>b')).toEqual([['a', 'b']]);
  });

  it('round-trips what toHtmlTable writes', () => {
    const html = toHtmlTable([
      [
        { text: 'Total', bold: true },
        { text: '<5> & "6"', italic: true },
      ],
      [{ text: 'two\nlines' }, { text: '' }],
    ]);
    expect(html).toBe(
      '<table><tbody><tr><td><b>Total</b></td><td><i>&lt;5&gt; &amp; &quot;6&quot;</i></td></tr>' +
        '<tr><td>two<br>lines</td><td></td></tr></tbody></table>',
    );
    expect(parseHtmlTable(html)).toEqual([
      ['Total', '<5> & "6"'],
      ['two\nlines', ''],
    ]);
  });

  it('decodes entities and leaves unknown ones', () => {
    expect(decodeEntities('&lt;&gt;&amp;&quot;&#39;&apos;&nbsp;&#65;&#x42;&bogus;&#xFFFFFFF;')).toBe(
      "<>&\"'' AB&bogus;&#xFFFFFFF;",
    );
  });
});
