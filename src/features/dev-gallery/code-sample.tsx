/**
 * Sample code for the CodeBlock specimens: catalog text, highlighted with the same `syn-*` classes the
 * markdown worker emits (a deliberately tiny tokenizer — the real highlighter lives in the worker).
 */
import type { ReactNode } from 'react';
import { t } from '../../copy/index.ts';

const TOKEN =
  /(\/\/.*$)|('[^']*')|\b(\d+)\b|\b(const|let|function|return|export|import|from|async|await|if|else)\b|\b([A-Z]\w*)\b/gm;

function highlight(source: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let index = 0;
  for (const match of source.matchAll(TOKEN)) {
    const at = match.index;
    if (at > last) out.push(source.slice(last, at));
    const [text, comment, string, number, keyword] = match;
    const scope = comment
      ? 'syn-comment'
      : string
        ? 'syn-string'
        : number
          ? 'syn-number'
          : keyword
            ? 'syn-keyword'
            : 'syn-type';
    out.push(
      <span key={index++} className={scope}>
        {text}
      </span>,
    );
    last = at + text.length;
  }
  if (last < source.length) out.push(source.slice(last));
  return out;
}

export interface CodeSample {
  readonly code: string;
  readonly highlighted: ReactNode[];
}

export function shortSample(): CodeSample {
  const code = t('gallery.code.sample');
  return { code, highlighted: highlight(code) };
}

export function longSample(lines: number): CodeSample {
  const code = Array.from({ length: lines }, (_, i) => t('gallery.code.longLine', { n: i + 1 })).join('\n');
  return { code, highlighted: highlight(code) };
}
