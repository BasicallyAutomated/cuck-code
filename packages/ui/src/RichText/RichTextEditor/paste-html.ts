/**
 * The paste sanitiser: what Word, Google Docs and web pages put on the clipboard → clean content. Two stages:
 *
 *  1. `cleanPastedHtml` (ProseMirror's `transformPastedHTML`, a string → string pass, no DOM): drops what is never
 *     content (comments, Word's conditional blocks and VML, `<style>`, `<script>`, `<meta>`, `<link>`, `<title>`,
 *     `<xml>`, Office-namespaced tags like `<o:p>`), turns Word's list paragraphs (`mso-list`, with the bullet or
 *     number drawn as text) into real `<ul>`/`<ol>` lists (nesting levels are flattened), unwraps Google Docs'
 *     `<b style="font-weight:normal" id="docs-internal-guid-…">` wrapper so the whole paste is not bold, and takes
 *     every `style` attribute out: the formatting one carried (bold, italic, struck through, a cell's alignment)
 *     becomes a `data-paste-*` flag the schema reads. Styles must go before the parse: the CSP (`style-src 'self'`)
 *     refuses an inline style even in the detached document ProseMirror parses into, and reports each one.
 *  2. The editor's schema then parses the result (in a detached document: nothing loads, nothing runs): only the
 *     enabled marks and nodes survive, links and images keep only safe URLs (http(s), mailto, relative), and a
 *     `data:` image is dropped. `cleanPastedSlice` (`transformPasted`, ./paste.ts) finishes: non-breaking spaces become spaces
 *     and the empty paragraphs Word and Docs pad with are removed.
 *
 * Images in a paste stay remote until the person loads them (the node view's "Load image"); files pasted or
 * dropped are uploaded instead (./upload.ts).
 */
const REMOVE_WITH_CONTENT = [
  /<!--\[if[\s\S]*?<!\[endif\]-->/gi,
  /<!--[\s\S]*?-->/g,
  /<(style|script|title|xml|template|noscript|object|iframe)\b[\s\S]*?<\/\1\s*>/gi,
  /<(?:meta|link|base)\b[^>]*>/gi,
] as const;

/** Word's "downlevel-revealed" conditionals: the markers go, what they hold stays. */
const REVEALED_MARKERS = /<!\[(?:if [^\]]*|endif)\]>/gi;
/** Office-namespaced tags (`<o:p>`, `<w:sdt>`, `<v:shape>`): the tag goes, any text inside stays. */
const NAMESPACED_TAG = /<\/?[a-z]+:[a-z][\w-]*\b[^>]*>/gi;
/** Google Docs wraps a whole paste in a non-bold `<b>`; its closing tag is then a stray `</b>` the parser ignores. */
const DOCS_WRAPPER = /<b\b[^>]*\bid=["']?docs-internal-guid-[^>]*>/gi;

/** One Word list paragraph: its attributes and content. */
const WORD_LIST_PARAGRAPH = /<p\b([^>]*\bmso-list:[^>]*)>([\s\S]*?)<\/p>/gi;
/** The marker Word draws as text (`·`, `o`, `1.`, `a)`), in a span Word itself hides when it shows real lists. */
const WORD_LIST_MARKER = /<span\b[^>]*mso-list:\s*Ignore[^>]*>([^<]*)(?:<span\b[^>]*>[^<]*<\/span>)?<\/span>/i;
const ORDERED_MARKER = /^\(?[0-9a-zA-Z]{1,4}[.)]/;

function wordLists(html: string): string {
  const items: { readonly start: number; readonly end: number; readonly ordered: boolean; readonly body: string }[] =
    [];
  for (const match of html.matchAll(WORD_LIST_PARAGRAPH)) {
    const content = match[2] ?? '';
    const marker = WORD_LIST_MARKER.exec(content);
    const markerText = (marker?.[1] ?? '').replace(/&nbsp;|\u00a0/g, '').trim();
    items.push({
      start: match.index,
      end: match.index + match[0].length,
      ordered: ORDERED_MARKER.test(markerText),
      body: marker === null ? content : content.replace(marker[0], ''),
    });
  }
  if (items.length === 0) return html;
  let out = '';
  let at = 0;
  let open: 'ul' | 'ol' | null = null;
  for (const item of items) {
    const between = html.slice(at, item.start);
    const tag = item.ordered ? 'ol' : 'ul';
    if (open !== null && (between.trim() !== '' || open !== tag)) {
      out += `</${open}>`;
      open = null;
    }
    out += open === null ? between : '';
    if (open === null) {
      out += `<${tag}>`;
      open = tag;
    }
    out += `<li><p>${item.body}</p></li>`;
    at = item.end;
  }
  if (open !== null) out += `</${open}>`;
  return out + html.slice(at);
}

/** Stage 1 (a string pass): the clipboard's HTML without what is never content, Word lists as lists. */
export function cleanPastedHtml(html: string): string {
  let out = html;
  for (const pattern of REMOVE_WITH_CONTENT) out = out.replace(pattern, '');
  out = out.replace(REVEALED_MARKERS, '');
  out = wordLists(out);
  out = out.replace(NAMESPACED_TAG, '');
  out = out.replace(DOCS_WRAPPER, '<span>');
  return stripStyles(out);
}

/** An opening tag (its name, its attributes, a self-closing slash). */
const OPENING_TAG = /<([a-zA-Z][\w:-]*)(\s[^<>]*?)?(\/?)>/g;
/** A `style` attribute, quoted either way or bare. */
const STYLE_ATTRIBUTE = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const BOLD_WEIGHT = /font-weight\s*:\s*(bold(?:er)?|[6-9]00)\b/i;
const ALIGN = /text-align\s*:\s*(left|center|right)\b/i;

/** The formatting a `style` value carries, as flags the schema's parse rules read (./extensions.ts). */
function styleFlags(style: string): string {
  let flags = '';
  if (BOLD_WEIGHT.test(style)) flags += ' data-paste-bold=""';
  if (/font-style\s*:\s*italic\b/i.test(style)) flags += ' data-paste-italic=""';
  if (/text-decoration[\w-]*\s*:[^;]*\bline-through\b/i.test(style)) flags += ' data-paste-strike=""';
  const align = ALIGN.exec(style)?.[1]?.toLowerCase();
  if (align !== undefined) flags += ` data-align="${align}"`;
  return flags;
}

/** Every `style` attribute out, its formatting kept as flags. */
export function stripStyles(html: string): string {
  return html.replace(OPENING_TAG, (whole: string, name: string, attributes: string | undefined, close: string) => {
    const found = attributes === undefined ? null : STYLE_ATTRIBUTE.exec(attributes);
    if (found === null || attributes === undefined) return whole;
    const style = found[1] ?? found[2] ?? found[3] ?? '';
    return `<${name}${attributes.replace(STYLE_ATTRIBUTE, '')}${styleFlags(style)}${close}>`;
  });
}
