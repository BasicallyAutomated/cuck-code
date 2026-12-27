/**
 * The in-app preview's helper, injected first into every HTML page of a project's files preview (`/pf/…`, the editor
 * panel's Preview tab; 2026-11-26). It talks ONLY to the frame's parent, by `postMessage`, and only when framed:
 *
 *  - to the parent: `{ source: 'cuck-preview', type: 'location', path, title }` on load and navigation, and
 *    `{ type: 'reference', reference }` when the person picks an element (right-click → "Reference in chat", or the
 *    parent's pick mode);
 *  - from the parent (`{ target: 'cuck-preview', … }`): `changed` with the paths that changed (a stylesheet alone is
 *    swapped in place; anything else reloads the page and keeps its scroll), `css` with a stylesheet's unsaved text
 *    (applied over the file as the person types), `pick` (pick mode on or off) and `reload`.
 *
 * The page runs at an opaque origin under the preview's CSP sandbox; the parent checks that a message came from its own
 * frame (`event.source`) and reads only the fields below, so the page can claim nothing else. Nothing here reaches the
 * network but the page's own files.
 *
 * The capability path may arrive under a prefix: inside AutoHUB the hub serves the same page at
 * `/api/plugins/cuck/ui/preview/<door>/pf/…` (hub API 2.10). So the script's base is the page's own path up to and
 * including `base` (`base` itself when it is not there), and page paths and stylesheet paths read the same either way.
 */
import { scriptSafe } from './shim.ts';

/** The helper's script for a page whose capability path is `base` (ends with `/`). */
export function liveAgentScript(base: string): string {
  const body = `(function(){
if(window.__cuckPreview)return;window.__cuckPreview=1;
var P0=${scriptSafe(JSON.stringify(base))};var P1=location.pathname.indexOf(P0);var B=P1<0?P0:location.pathname.slice(0,P1+P0.length);var framed=window.parent!==window;
function post(m){if(!framed)return;m.source='cuck-preview';try{window.parent.postMessage(m,'*');}catch(e){}}
function page(){var p=location.pathname;return p.indexOf(B)===0?p.slice(B.length):p;}
function where(){post({type:'location',path:page()+location.search+location.hash,title:String(document.title||'').slice(0,200)});}
try{var kept=JSON.parse(window.name||'{}');window.name='';if(kept&&kept.cuckScroll&&kept.cuckPath===location.pathname){addEventListener('load',function(){scrollTo(kept.cuckScroll[0],kept.cuckScroll[1]);});}}catch(e){}
addEventListener('DOMContentLoaded',where);addEventListener('hashchange',where);addEventListener('popstate',where);
function reload(){try{window.name=JSON.stringify({cuckScroll:[scrollX,scrollY],cuckPath:location.pathname});}catch(e){}location.reload();}
function links(){return Array.prototype.slice.call(document.querySelectorAll('link[rel~="stylesheet"]'));}
function rel(href){try{var u=new URL(href,location.href);var p=u.pathname;return p.indexOf(B)===0?decodeURIComponent(p.slice(B.length)):null;}catch(e){return null;}}
function swap(paths){var want={};paths.forEach(function(p){want[p]=1;});var done=0;links().forEach(function(l){var r=rel(l.href);if(r===null||!want[r])return;var u=new URL(l.href);u.searchParams.set('cuck',String(Date.now()));var n=l.cloneNode();n.disabled=false;n.href=u.href;n.onload=function(){l.remove();};l.after(n);done++;var o=document.querySelector('style[data-cuck-path="'+r.replace(/"/g,'')+'"]');if(o)o.remove();});return done;}
function absolutize(text,href){return text.replace(/url\\(\\s*(['"]?)([^'")]+)\\1\\s*\\)/g,function(m,q,u){if(/^(data:|blob:|https?:|#|\\/)/i.test(u))return m;try{return 'url('+q+new URL(u,href).href+q+')';}catch(e){return m;}});}
function liveCss(path,text){var l=links().filter(function(x){return rel(x.href)===path;})[0];if(!l)return;var s=document.querySelector('style[data-cuck-path="'+path.replace(/"/g,'')+'"]');if(!s){s=document.createElement('style');s.setAttribute('data-cuck-path',path);l.after(s);}s.textContent=absolutize(String(text),l.href);l.disabled=true;}
function changed(paths){if(!paths.length){reload();return;}var css=paths.filter(function(p){return /\\.css$/i.test(p);});var other=paths.filter(function(p){return !/\\.css$/i.test(p)&&!/\\.(md|txt|log)$/i.test(p);});if(other.length){reload();return;}if(css.length)swap(css);}
var esc=window.CSS&&CSS.escape?CSS.escape:function(s){return String(s).replace(/[^a-zA-Z0-9_-]/g,'\\\\$&');};
function unique(sel){try{return document.querySelectorAll(sel).length===1;}catch(e){return false;}}
function selectorOf(el){if(el.id&&unique('#'+esc(el.id)))return '#'+esc(el.id);var parts=[],n=el;while(n&&n.nodeType===1&&n!==document.documentElement&&parts.length<8){var part=n.tagName.toLowerCase();if(n!==el&&n.id&&unique('#'+esc(n.id))){parts.unshift('#'+esc(n.id));break;}var cls=Array.prototype.slice.call(n.classList).filter(function(c){return c.indexOf('cuck-')!==0;}).slice(0,2);if(cls.length)part+='.'+cls.map(esc).join('.');var par=n.parentElement;if(par){var same=Array.prototype.filter.call(par.children,function(c){return c.tagName===n.tagName;});if(same.length>1)part+=':nth-of-type('+(same.indexOf(n)+1)+')';}parts.unshift(part);n=par;}return parts.join(' > ');}
function referenceOf(el){var r=el.getBoundingClientRect();var html=el.outerHTML||'';if(html.length>800)html=html.slice(0,800)+'\\u2026';var text=String(el.innerText||el.textContent||'').replace(/\\s+/g,' ').trim();if(text.length>200)text=text.slice(0,200)+'\\u2026';return {page:page(),selector:selectorOf(el),tag:el.tagName.toLowerCase(),text:text,html:html,rect:{x:Math.round(r.left+scrollX),y:Math.round(r.top+scrollY),width:Math.round(r.width),height:Math.round(r.height)},viewport:{width:innerWidth,height:innerHeight}};}
var box=null;function mark(el){if(!box){box=document.createElement('div');box.setAttribute('data-cuck-preview','');box.style.cssText='position:fixed;z-index:2147483646;pointer-events:none;border:2px solid #e5484d;background:rgba(229,72,77,.12);border-radius:2px;transition:all 60ms;';document.documentElement.appendChild(box);}if(!el){box.style.display='none';return;}var r=el.getBoundingClientRect();box.style.display='block';box.style.left=r.left+'px';box.style.top=r.top+'px';box.style.width=r.width+'px';box.style.height=r.height+'px';}
var menu=null;function closeMenu(){if(menu){menu.remove();menu=null;}mark(null);}
function pickTarget(t){while(t&&t.nodeType===1&&t.hasAttribute('data-cuck-preview'))t=t.parentElement;return t&&t.nodeType===1&&t!==document.documentElement?t:null;}
function openMenu(el,x,y){closeMenu();mark(el);menu=document.createElement('div');menu.setAttribute('data-cuck-preview','');var root=menu.attachShadow({mode:'closed'});root.innerHTML='<style>:host{all:initial}div{position:fixed;z-index:2147483647;font:13px/1.3 system-ui,sans-serif;background:#17171c;color:#f6f6f7;border:1px solid #34343e;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.35);padding:4px;min-width:200px}button{all:unset;display:block;box-sizing:border-box;width:100%;padding:7px 10px;border-radius:6px;cursor:pointer}button:hover,button:focus{background:#2a2a33}small{display:block;color:#9a9aa4;padding:4px 10px 6px;font:11px ui-monospace,monospace;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}</style><div><small></small><button data-a="ref">Reference in chat</button><button data-a="close">Cancel</button></div>';var panel=root.querySelector('div');panel.style.left=Math.min(x,innerWidth-230)+'px';panel.style.top=Math.min(y,innerHeight-110)+'px';root.querySelector('small').textContent=selectorOf(el);root.addEventListener('click',function(ev){var a=ev.target&&ev.target.getAttribute&&ev.target.getAttribute('data-a');if(a==='ref')post({type:'reference',reference:referenceOf(el)});closeMenu();});document.documentElement.appendChild(menu);var b=root.querySelector('button');if(b)b.focus();}
var picking=false;
document.addEventListener('contextmenu',function(e){if(!framed)return;var el=pickTarget(e.target);if(!el)return;e.preventDefault();openMenu(el,e.clientX,e.clientY);},true);
document.addEventListener('mousemove',function(e){if(picking)mark(pickTarget(e.target));},true);
document.addEventListener('click',function(e){if(menu&&!(e.target&&e.target.hasAttribute&&e.target.hasAttribute('data-cuck-preview'))){closeMenu();}if(!picking)return;var el=pickTarget(e.target);if(!el)return;e.preventDefault();e.stopPropagation();picking=false;mark(null);post({type:'reference',reference:referenceOf(el)});post({type:'pick',on:false});},true);
document.addEventListener('keydown',function(e){if(e.key==='Escape'){closeMenu();if(picking){picking=false;mark(null);post({type:'pick',on:false});}}},true);
addEventListener('scroll',function(){if(menu)closeMenu();},true);
addEventListener('message',function(e){if(e.source!==window.parent)return;var m=e.data;if(!m||m.target!=='cuck-preview')return;if(m.type==='changed'&&Array.isArray(m.paths))changed(m.paths.map(String));else if(m.type==='css'&&typeof m.path==='string'&&typeof m.text==='string')liveCss(m.path,m.text);else if(m.type==='pick'){picking=!!m.on;if(!picking)mark(null);}else if(m.type==='reload')reload();});
})();`;
  return `<script>${body}</script>`;
}
