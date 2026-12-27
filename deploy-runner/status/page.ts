/**
 * The status page's HTML: a sign-in form, and one page that lists the targets and their jobs and follows a job's
 * steps and log live (it polls the page's own JSON every two seconds). No framework, no external request, one
 * inline script under a per-response nonce; the colours follow the viewer's light or dark preference.
 */
const STYLE = `
:root{color-scheme:light dark;--bg:#f6f6f4;--fg:#1d1d1b;--muted:#6b6b66;--card:#ffffff;--line:#deded8;--bad:#b3261e;--ok:#1e7a3c;--warn:#8a5a00}
@media (prefers-color-scheme:dark){:root{--bg:#161615;--fg:#ededea;--muted:#a3a39c;--card:#20201e;--line:#34342f;--bad:#f2b8b5;--ok:#8fd19e;--warn:#f0c674}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.45 system-ui,sans-serif}
main{max-width:960px;margin:0 auto;padding:16px}h1{font-size:20px;margin:0 0 12px}h2{font-size:16px;margin:20px 0 8px}
.card{background:var(--card);border:1px solid var(--line);border-radius:6px;padding:12px;margin:0 0 10px}
.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between}
.muted{color:var(--muted)}.bad{color:var(--bad)}.ok{color:var(--ok)}.warn{color:var(--warn)}
button{font:inherit;padding:6px 12px;border-radius:4px;border:1px solid var(--line);background:var(--card);color:var(--fg);cursor:pointer}
button.danger{border-color:var(--bad);color:var(--bad)}input{font:inherit;padding:8px;border-radius:4px;border:1px solid var(--line);background:var(--card);color:var(--fg);width:100%}
pre{white-space:pre-wrap;word-break:break-word;max-height:420px;overflow:auto;background:var(--bg);padding:8px;border-radius:4px;font-size:13px;margin:8px 0 0}
ol{margin:6px 0 0;padding-left:20px}label{display:block;margin:10px 0 4px}a{color:inherit}
`;

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

export function signInPage(runnerId: string, message: string | null): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Deploys sign-in</title><style>${STYLE}</style></head><body><main>
<h1>Deploys on ${escapeHtml(runnerId)}</h1>
<div class="card"><p class="muted">This page has its own sign-in, so it works when the hub does not.</p>
${message === null ? '' : `<p class="bad" role="alert">${escapeHtml(message)}</p>`}
<form method="post" action="/login"><label for="u">Name</label><input id="u" name="user" autocomplete="username" required>
<label for="c">Authenticator code</label><input id="c" name="code" inputmode="numeric" pattern="[0-9]{6}" autocomplete="one-time-code" required>
<p><button type="submit">Sign in</button></p></form></div></main></body></html>`;
}

export function statusPage(runnerId: string, user: string, csrf: string, nonce: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Deploys</title><style>${STYLE}</style></head><body><main>
<div class="row"><h1>Deploys on ${escapeHtml(runnerId)}</h1><form method="post" action="/logout"><input type="hidden" name="csrf" value="${csrf}"><span class="muted">${escapeHtml(user)}</span> <button type="submit">Sign out</button></form></div>
<p id="notice" role="status" class="muted"></p>
<h2>Targets</h2><div id="targets" class="muted">Loading…</div>
<h2>Job</h2><div id="job" class="muted">Pick a job.</div>
<h2>Actions on this page</h2><div id="actions" class="muted"></div>
</main><script nonce="${nonce}">
const CSRF=${JSON.stringify(csrf)};let current=null,after=0,logText='';
const $=(id)=>document.getElementById(id);
const esc=(t)=>String(t).replace(/[&<>"']/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function get(p){const r=await fetch(p,{credentials:'same-origin'});if(r.status===401){location.href='/login';throw new Error('signed out')}return r.json()}
async function act(p,body){const r=await fetch(p,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json','x-csrf':CSRF},body:JSON.stringify(body||{})});const v=await r.json();$('notice').textContent=r.ok?'Done: '+(v.message||'ok'):'Refused: '+(v.message||r.status);refresh()}
function cls(s){return s==='succeeded'||s==='deployed'?'ok':s==='failed'||s==='rolled_back'?'bad':s==='running'||s==='rolling_back'?'warn':'muted'}
async function refresh(){try{const s=await get('/api/state');
$('targets').innerHTML=s.targets.map(t=>'<div class="card"><div class="row"><strong>'+esc(t.name)+'</strong><span class="muted">'+esc(t.currentVersion||'version unknown')+(t.lockedBy?' · deploying':'')+(t.unconfirmedJobId?' · not confirmed yet':'')+'</span><button data-restart="'+esc(t.id)+'">Restart the containers</button></div><ol>'+(s.jobs[t.id]||[]).map(j=>'<li><a href="#" data-job="'+esc(j.id)+'">'+esc(j.version)+'</a> <span class="'+cls(j.status)+'">'+esc(j.status.replace('_',' '))+'</span> <span class="muted">'+esc(j.createdAt)+'</span></li>').join('')+'</ol></div>').join('')||'No targets.';
$('actions').innerHTML=s.actions.map(a=>'<div>'+esc(a.at)+' · '+esc(a.actor)+' · '+esc(a.action)+(a.detail?' · '+esc(a.detail):'')+'</div>').join('')||'None yet.';
if(current)await follow()}catch(e){$('notice').textContent='Cannot reach the runner: '+e.message}}
async function follow(){const v=await get('/api/jobs/'+current+'?after='+after);for(const l of v.log){logText+=l.at.slice(11,19)+' '+l.text+'\\n';after=l.seq}
$('job').innerHTML='<div class="card"><div class="row"><strong>'+esc(v.version)+' → '+esc(v.targetId)+'</strong><span class="'+cls(v.status)+'">'+esc(v.status.replace('_',' '))+'</span></div>'+(v.reason?'<p>'+esc(v.reason)+'</p>':'')+'<p class="muted">'+(v.classification.reversible?'Reversible':'Not reversible: '+esc(v.classification.reasons.map(r=>r.what).join('; ')))+'</p>'+(v.rollbackChoice?'<div class="card"><p class="bad"><strong>This deploy cannot be undone automatically and it went live.</strong> Choose how it goes back.</p><p><button class="danger" data-restore="'+esc(v.id)+'" data-at="'+esc(v.rollbackChoice.snapshotAt||'')+'">Roll back and restore the copy from '+esc(v.rollbackChoice.snapshotAt||'the snapshot')+' (loses what was written since)</button></p><p><button data-imageonly="'+esc(v.id)+'">Roll back the image only (the old version on the new schema)</button></p><p class="muted">Copy: '+esc(v.rollbackChoice.snapshotPath)+'</p></div>':'<div class="row"><span></span><span><button class="danger" data-rollback="'+esc(v.id)+'">Roll back</button> <button data-retry="'+esc(v.id)+'">Retry</button></span></div>')+'<ol>'+v.steps.map(s=>'<li><span class="'+cls(s.status==='done'?'succeeded':s.status==='failed'?'failed':s.status==='running'?'running':'x')+'">'+esc(s.status)+'</span> '+esc(s.name)+(s.detail?' <span class="muted">'+esc(s.detail)+'</span>':'')+'</li>').join('')+'</ol><pre>'+esc(logText)+'</pre></div>'}
document.addEventListener('click',(e)=>{const t=e.target;if(!(t instanceof HTMLElement))return;
if(t.dataset.job){e.preventDefault();current=t.dataset.job;after=0;logText='';follow()}
if(t.dataset.rollback&&confirm('Roll this deploy back?'))act('/api/jobs/'+t.dataset.rollback+'/rollback',{why:'from the status page'});
if(t.dataset.retry)act('/api/jobs/'+t.dataset.retry+'/retry');
if(t.dataset.restore&&confirm('Restore the copy from '+(t.dataset.at||'the snapshot')+'? Everything written since is lost.'))act('/api/jobs/'+t.dataset.restore+'/rollback',{why:'restore chosen on the status page',mode:'restore'});
if(t.dataset.imageonly&&confirm('Move the images back only? The old version then runs on the new schema.'))act('/api/jobs/'+t.dataset.imageonly+'/rollback',{why:'image-only rollback chosen on the status page',mode:'image'});
if(t.dataset.restart&&confirm('Restart this target\\'s containers?'))act('/api/targets/'+t.dataset.restart+'/restart')});
refresh();setInterval(refresh,2000);
</script></body></html>`;
}
