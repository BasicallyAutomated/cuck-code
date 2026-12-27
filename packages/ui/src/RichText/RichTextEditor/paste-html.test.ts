import { describe, expect, it } from 'vitest';
import { cleanPastedHtml } from './paste-html.ts';

describe('cleanPastedHtml', () => {
  it('drops what is never content: comments, conditionals, style, script, meta, Office tags', () => {
    const html =
      '<meta charset="utf-8"><style>p{color:red}</style><!--[if gte mso 9]><xml><o:x/></xml><![endif]-->' +
      '<script>alert(1)</script><!--StartFragment--><p>Kept<o:p></o:p></p><title>t</title><iframe src="x"></iframe>';
    expect(cleanPastedHtml(html)).toBe('<p>Kept</p>');
  });

  it("turns Word's list paragraphs into lists, bullets and numbers apart", () => {
    const item = (marker: string, text: string) =>
      `<p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>${marker}<span style='font:7.0pt'>&nbsp;&nbsp;</span></span><![endif]>${text}<o:p></o:p></p>`;
    const html = `${item('·', 'One')}\n${item('·', 'Two')}<p>Between</p>${item('1.', 'First')}${item('2.', 'Second')}`;
    expect(cleanPastedHtml(html)).toBe(
      '<ul><li><p>One</p></li><li><p>Two</p></li></ul><p>Between</p><ol><li><p>First</p></li><li><p>Second</p></li></ol>',
    );
  });

  it("unwraps Google Docs' non-bold wrapper", () => {
    const html = '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1234"><p>Text</p></b>';
    expect(cleanPastedHtml(html)).toBe('<span><p>Text</p></b>');
  });

  it('takes every style attribute out, keeping the formatting it carried as flags', () => {
    expect(
      cleanPastedHtml(
        '<p style="text-align:center;color:red">A <span style="font-weight:700">bold</span> ' +
          '<span style=\'font-style:italic\'>slanted</span> <s style=x>gone</s> <span style="text-decoration: line-through">struck</span></p>',
      ),
    ).toBe(
      '<p data-align="center">A <span data-paste-bold="">bold</span> <span data-paste-italic="">slanted</span> ' +
        '<s>gone</s> <span data-paste-strike="">struck</span></p>',
    );
  });

  it('leaves ordinary HTML alone', () => {
    const html = '<h2>Title</h2><p>A <strong>bold</strong> <a href="https://example.com">link</a>.</p>';
    expect(cleanPastedHtml(html)).toBe(html);
  });
});
