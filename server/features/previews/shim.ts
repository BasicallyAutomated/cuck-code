/**
 * The storage shim (A0.6: `localStorage` and `sessionStorage` throw at an opaque origin). Every HTML file of a
 * published build is served with one small script first in its `<head>` that puts a Storage-shaped object in their
 * place:
 *
 *  - `localStorage` starts from what this viewer saved before (the hub inlines it, so reads are synchronous as the
 *    real API is) and each change is sent back to `<capability path>__cc/storage` (PUT, the whole map, debounced;
 *    `keepalive` on page hide). It is kept per page and per viewer (a signed-in person, or the anonymous viewer the
 *    capability names), at most STORAGE_LIMIT bytes, like a browser's own quota.
 *  - `sessionStorage` lives in memory for the page's life.
 *  - The capability path may arrive under a prefix (inside AutoHUB, hub API 2.10): saves go to the page's own path up to
 *    and including `base`. The hub serves previews read only, so there a save is refused and the data lives as long as
 *    the page does (as `sessionStorage` does).
 *
 * IndexedDB is not shimmed (it cannot be, transparently): the Publish check names it.
 */

/** A viewer's saved storage for one page, in bytes of its JSON. */
export const STORAGE_LIMIT = 1024 * 1024;

/** The reserved path under a page's capability path (a build may not contain it). */
export const RESERVED_PREFIX = '__cc/';

/** Text safe inside an inline `<script>` (no `</script>`, no line separators that end a JS string). */
export function scriptSafe(json: string): string {
  return json
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** The shim's script for a page whose capability path is `base` (ends with `/`), with this viewer's saved data. */
export function shimScript(base: string, saved: Readonly<Record<string, string>>): string {
  const body = `(function(){
var P0=${scriptSafe(JSON.stringify(base))},D=${scriptSafe(JSON.stringify(saved))};
var P1=location.pathname.indexOf(P0),B=P1<0?P0:location.pathname.slice(0,P1+P0.length);
function S(d,p){var m=new Map(Object.entries(d||{})),t=null;
function save(k){if(!p)return;if(t)clearTimeout(t);var go=function(){t=null;try{fetch(B+'__cc/storage',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(Object.fromEntries(m)),keepalive:!!k});}catch(e){}};if(k)go();else t=setTimeout(go,250);}
var s={getItem:function(k){k=String(k);return m.has(k)?m.get(k):null;},setItem:function(k,v){m.set(String(k),String(v));save();},removeItem:function(k){m.delete(String(k));save();},clear:function(){m.clear();save();},key:function(i){var a=Array.from(m.keys());return i>=0&&i<a.length?a[i]:null;},flush:function(){save(true);}};
Object.defineProperty(s,'length',{get:function(){return m.size;}});return s;}
var L=S(D,true),T=S({},false);
try{Object.defineProperty(window,'localStorage',{value:L,configurable:true});}catch(e){}
try{Object.defineProperty(window,'sessionStorage',{value:T,configurable:true});}catch(e){}
addEventListener('pagehide',function(){L.flush();});
})();`;
  return `<script>${body}</script>`;
}

/** `html` with `script` first in its head (after `<head …>`; else after `<html …>`; else first). */
export function injectFirst(html: string, script: string): string {
  const head = /<head(?:\s[^>]*)?>/i.exec(html);
  if (head !== null)
    return html.slice(0, head.index + head[0].length) + script + html.slice(head.index + head[0].length);
  const root = /<html(?:\s[^>]*)?>/i.exec(html);
  if (root !== null)
    return html.slice(0, root.index + root[0].length) + script + html.slice(root.index + root[0].length);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype !== null) return doctype[0] + script + html.slice(doctype[0].length);
  return script + html;
}

/** Parses a stored map: only string values, under the limit; null when it is not one. */
export function parseStorage(text: string): Record<string, string> | null {
  if (Buffer.byteLength(text) > STORAGE_LIMIT) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item !== 'string') return null;
    out[key] = item;
  }
  return out;
}
