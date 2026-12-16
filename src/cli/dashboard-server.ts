import http from 'node:http';
import fs from 'node:fs';
import { ExecutionMemory } from '../memory/ExecutionMemory.js';
import { log } from '../core/logger.js';
import { defaultEventLogPath, readEventLines } from '../core/AgentEvent.js';

/**
 * Local, dependency-free monitoring dashboard.
 *
 * Serves:
 *   GET /                -> HTML (Tailwind via CDN) with 3s auto-refresh
 *   GET /api/traces      -> all task JSONs under <cwd>/.harness/tasks
 *   GET /api/traces/:id  -> a single task
 *   GET /api/events      -> replay dos eventos (MON-001): ?since=<n> (index do JSONL)
 *   GET /events          -> SSE (`text/event-stream`) dos eventos em tempo real
 *
 * Bound to 127.0.0.1 by default; read-only over local task memory.
 */
export interface DashboardOptions {
  cwd: string;
  port?: number;
  host?: string;
}

export function startDashboard(opts: DashboardOptions): Promise<http.Server> {
  const port = opts.port ?? Number(process.env.DASHBOARD_PORT ?? 3000);
  const host = opts.host ?? '127.0.0.1';
  const memory = new ExecutionMemory(opts.cwd);
  const eventsLog = defaultEventLogPath(opts.cwd);

  const server = http.createServer(async (req, res) => {
    const url = req.url ?? '/';

    if (url === '/' || url.startsWith('/?')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(HTML);
      return;
    }

    // MON-001: o campus vivo (salas = squads, nós = especialistas, HUD).
    if (url === '/campus' || url.startsWith('/campus?')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(CAMPUS_HTML);
      return;
    }

    // MON-001: SSE — read-only, unidirecional. O `EventSource` reconecta sozinho.
    if (url === '/events' || url.startsWith('/events?')) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(': conectado\n\n');
      let ultimoTamanho = 0;

      const enviarNovos = (): void => {
        try {
          if (!fs.existsSync(eventsLog)) return;
          const total = fs.statSync(eventsLog).size;
          if (total <= ultimoTamanho) return;
          const fd = fs.openSync(eventsLog, 'r');
          const buf = Buffer.alloc(total - ultimoTamanho);
          fs.readSync(fd, buf, 0, buf.length, ultimoTamanho);
          fs.closeSync(fd);
          ultimoTamanho = total;
          for (const linha of buf.toString('utf8').split('\n')) {
            if (linha.trim()) res.write(`data: ${linha}\n\n`);
          }
        } catch {
          // tolerante: não derruba o SSE
        }
      };

      enviarNovos();
      const timer = setInterval(enviarNovos, 500);
      req.on('close', () => clearInterval(timer));
      return;
    }

    // MON-001: replay dos eventos (a partir de um índice `since`).
    if (url === '/api/events' || url.startsWith('/api/events?')) {
      const since = Number(new URL(url, 'http://x').searchParams.get('since') ?? '0') || 0;
      const todos = readEventLines(eventsLog);
      const eventos = todos.slice(Math.max(0, since));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ total: todos.length, since, events: eventos }));
      return;
    }

    if (url === '/api/traces') {
      const tasks = await memory.listAll();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ tasks }));
      return;
    }

    // Observabilidade dos testes: todas as execuções, de todas as tasks.
    if (url === '/api/tests') {
      const tasks = await memory.listAll();
      const runs = tasks.flatMap((t) => (t.testRuns ?? []).map((r) => ({ taskId: t.id, ...r })));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ runs }));
      return;
    }

    const m = url.match(/^\/api\/traces\/([^/]+)$/);
    if (m && m[1]) {
      const task = await memory.load(decodeURIComponent(m[1]));
      if (!task) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'task not found' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(task));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      log.ok(`Dashboard disponível em http://${host}:${port} (auto-refresh 3s)`);
      resolve(server);
    });
  });
}

const HTML = `<!doctype html>
<html lang="pt-BR" class="h-full">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>AI Harness — Dashboard</title>
<script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="h-full bg-slate-950 text-slate-100 antialiased">
<header class="border-b border-slate-800 px-6 py-4 flex items-center justify-between">
  <div>
    <h1 class="text-lg font-semibold">AI Harness · Monitor de Execução</h1>
    <p class="text-xs text-slate-400">Linha do tempo, transição de personas e log de pensamento da IA</p>
  </div>
  <span id="clock" class="text-xs text-slate-400"></span>
</header>
<main class="p-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
  <section class="lg:col-span-1 space-y-6">
    <div>
      <h2 class="text-xs uppercase tracking-wide text-slate-500 mb-2">Testes das aplicações</h2>
      <div id="tests" class="space-y-3"></div>
    </div>
    <div>
      <h2 class="text-xs uppercase tracking-wide text-slate-500 mb-2">Tasks</h2>
      <div id="tasks" class="space-y-3"></div>
    </div>
  </section>
  <section id="detail" class="lg:col-span-2">
    <div class="text-slate-500 text-sm">Selecione uma task à esquerda.</div>
  </section>
</main>
<script>
const STATUS_BADGE = {
  planned:'bg-slate-700', coded:'bg-blue-700', 'qa-passed':'bg-green-700',
  'qa-failed':'bg-red-700', reworked:'bg-purple-700', synced:'bg-teal-700', error:'bg-red-800'
};
function el(tag, cls, txt){const e=document.createElement(tag);if(cls)e.className=cls;if(txt!==undefined)e.textContent=txt;return e;}
function statusIcon(s){return s==='thinking'?'🧠':s==='tool_executed'?'🔧':s==='success'?'✅':s==='error'?'❌':'•';}
const TEST_BADGE = { running:'bg-amber-600', passed:'bg-green-700', failed:'bg-red-700' };
const STEP_BADGE = { running:'bg-amber-600', passed:'bg-green-700', failed:'bg-red-700', skipped:'bg-slate-600' };
function dur(ms){ return ms===undefined||ms===null ? '—' : (Math.round(ms/100)/10) + 's'; }
function testTitle(r){ return r.kind==='readiness' ? 'prontidão' : ('e2e' + (r.journey ? ' · ' + r.journey : '')); }
async function refreshTests(){
  let data;
  try{ data = await (await fetch('/api/tests')).json(); }catch(e){ return; }
  const runs = (data.runs||[]).slice(0,12);
  const box = document.getElementById('tests');
  box.innerHTML = '';
  if(runs.length===0){ box.appendChild(el('div','text-slate-500 text-sm','Nenhuma verificação ainda. Rode: ai e2e (ou ai e2e --readiness).')); }
  runs.forEach(r=>{
    const card = el('div','rounded-lg border border-slate-800 p-3 bg-slate-900/60');
    const top = el('div','flex items-center justify-between gap-2');
    top.appendChild(el('span','font-medium text-sm', testTitle(r)));
    top.appendChild(el('span','text-[10px] px-2 py-0.5 rounded ' + (TEST_BADGE[r.status]||'bg-slate-700'), r.status));
    card.appendChild(top);
    card.appendChild(el('div','text-[11px] text-slate-400 truncate mt-1', r.headline || r.command || ''));
    card.appendChild(el('div','text-[10px] text-slate-500 mt-1',
      'task: ' + r.taskId + ' · ' + dur(r.durationMs) + ' · 5xx ' + ((r.facts&&r.facts.fiveXX)||0) + ' · console ' + ((r.facts&&r.facts.consoleErrors)||0)));
    const chips = el('div','flex flex-wrap gap-1 mt-2');
    (r.steps||[]).forEach(s=>{
      chips.appendChild(el('span','text-[10px] px-1.5 py-0.5 rounded ' + (STEP_BADGE[s.status]||'bg-slate-700') + ' text-slate-100', s.name + ' · ' + dur(s.durationMs)));
    });
    if((r.steps||[]).length>0) card.appendChild(chips);
    if(r.digestPath) card.appendChild(el('div','text-[10px] text-slate-500 mt-1 truncate','digest: ' + r.digestPath));
    box.appendChild(card);
  });
}
async function refresh(){
  document.getElementById('clock').textContent = new Date().toLocaleString('pt-BR');
  let data;
  try{ data = await (await fetch('/api/traces')).json(); }catch(e){ return; }
  const tasks = data.tasks || [];
  const list = document.getElementById('tasks');
  list.innerHTML = '';
  if(tasks.length===0){ list.appendChild(el('div','text-slate-500 text-sm','Nenhuma task em .harness/tasks ainda.')); }
  tasks.forEach(t=>{
    const card = el('button','w-full text-left rounded-lg border border-slate-800 hover:border-slate-600 p-3 bg-slate-900/60');
    const top = el('div','flex items-center justify-between');
    top.appendChild(el('span','font-medium text-sm', t.id));
    const badge = el('span','text-[10px] px-2 py-0.5 rounded ' + (STATUS_BADGE[t.status]||'bg-slate-700'), t.status);
    top.appendChild(badge);
    card.appendChild(top);
    card.appendChild(el('div','text-xs text-slate-400 truncate mt-1', t.description || '(sem descrição)'));
    card.appendChild(el('div','text-[10px] text-slate-500 mt-1', 'trace: ' + (t.executionTrace?.length||0) + ' · reworks: ' + (t.qaFeedbackHistory?.length||0)));
    card.onclick = ()=>showTask(t);
    list.appendChild(card);
  });
  if(window.__selected){ const t = tasks.find(x=>x.id===window.__selected); if(t) showTask(t); }
}
function personaSequence(trace){
  const seq=[]; (trace||[]).forEach(e=>{ if(seq[seq.length-1]!==e.activePersona) seq.push(e.activePersona); });
  return seq;
}
async function showTask(t){
  window.__selected = t.id;
  const d = document.getElementById('detail');
  d.innerHTML='';
  const head = el('div','mb-4');
  head.appendChild(el('h2','text-xl font-semibold', t.id));
  head.appendChild(el('p','text-sm text-slate-400 mt-1', t.description||'(sem descrição)'));
  d.appendChild(head);

  const tree = el('div','mb-4 p-3 rounded-lg bg-slate-900/60 border border-slate-800');
  tree.appendChild(el('div','text-xs uppercase tracking-wide text-slate-500 mb-2','Árvore de transição de personas'));
  const seq = personaSequence(t.executionTrace);
  const row = el('div','flex flex-wrap items-center gap-2');
  seq.forEach((p,i)=>{ if(i>0) row.appendChild(el('span','text-slate-600','→')); row.appendChild(el('span','px-2 py-1 rounded bg-indigo-900/70 text-indigo-200 text-xs', p)); });
  if(seq.length===0) row.appendChild(el('span','text-slate-500 text-xs','(sem dados)'));
  tree.appendChild(row); d.appendChild(tree);

  if((t.testRuns||[]).length>0){
    const box = el('div','mb-4 p-3 rounded-lg bg-slate-900/60 border border-slate-800');
    box.appendChild(el('div','text-xs uppercase tracking-wide text-slate-500 mb-2','Verificações'));
    t.testRuns.forEach(r=>{
      const item = el('div','mb-2');
      const top = el('div','flex items-center justify-between gap-2');
      top.appendChild(el('span','text-sm', testTitle(r) + ' · ' + dur(r.durationMs)));
      top.appendChild(el('span','text-[10px] px-2 py-0.5 rounded ' + (TEST_BADGE[r.status]||'bg-slate-700'), r.status));
      item.appendChild(top);
      if(r.headline) item.appendChild(el('div','text-[11px] text-slate-400', r.headline));
      const chips = el('div','flex flex-wrap gap-1 mt-1');
      (r.steps||[]).forEach(s=>{
        const chip = el('span','text-[10px] px-1.5 py-0.5 rounded ' + (STEP_BADGE[s.status]||'bg-slate-700') + ' text-slate-100', s.name + ' · ' + dur(s.durationMs));
        if(s.detail) chip.title = s.detail;
        chips.appendChild(chip);
      });
      if((r.steps||[]).length>0) item.appendChild(chips);
      if(r.digestPath) item.appendChild(el('div','text-[10px] text-slate-500 truncate','digest: ' + r.digestPath));
      box.appendChild(item);
    });
    d.appendChild(box);
  }

  if(t.architectureDecision){
    const arch = el('div','mb-4 p-3 rounded-lg bg-slate-900/60 border border-slate-800');
    arch.appendChild(el('div','text-xs uppercase tracking-wide text-slate-500 mb-1','Decisão de arquitetura'));
    arch.appendChild(el('pre','text-xs whitespace-pre-wrap text-slate-300', t.architectureDecision));
    d.appendChild(arch);
  }

  const tl = el('div','relative border-l border-slate-800 ml-2');
  tl.appendChild(el('div','text-xs uppercase tracking-wide text-slate-500 mb-2 pl-4','Linha do tempo / log de pensamento'));
  (t.executionTrace||[]).forEach(e=>{
    const item = el('div','mb-3 pl-5 relative');
    const dot = el('span','absolute top-1 w-2.5 h-2.5 rounded-full bg-slate-600');
    dot.style.left = '-5px';
    item.appendChild(dot);
    const meta = el('div','text-[11px] text-slate-400');
    meta.textContent = (e.timestamp? new Date(e.timestamp).toLocaleTimeString('pt-BR'):'') + ' · ' + e.activePersona + ' · ' + e.status + (e.model?(' · '+e.model):'') + (e.toolCalled?(' · '+e.toolCalled):'');
    item.appendChild(meta);
    if(e.thought){ item.appendChild(el('div','text-sm text-slate-200 mt-0.5 whitespace-pre-wrap', statusIcon(e.status)+' '+e.thought)); }
    tl.appendChild(item);
  });
  if((t.executionTrace||[]).length===0) tl.appendChild(el('div','text-slate-500 text-sm pl-5','(sem trace ainda)'));
  d.appendChild(tl);
}
refresh(); refreshTests(); setInterval(function(){ refresh(); refreshTests(); }, 3000);
</script>
</body>
</html>`;

/**
 * MON-001 — o campus vivo: salas = squads, nós = especialistas, handoff pai->filho,
 * HUD de custo/tokens. Página estática servida pelo dashboard: consome `GET /events`
 * (SSE) e degrada para polling de `/api/traces` se o SSE cair. Sem framework/build.
 * `prefers-reduced-motion` desliga o movimento (CA-7).
 */
const CAMPUS_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>AI Harness — Campus de Agentes</title>
<style>
  :root { --bg:#0b1220; --card:#111a2e; --line:#1f2a44; --txt:#e6edf7; --dim:#8b9bb4; --accent:#38bdf8; }
  * { box-sizing: border-box; }
  body { margin:0; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
         background: radial-gradient(1200px 600px at 20% -10%, #16233d 0%, var(--bg) 55%); color: var(--txt); }
  header { display:flex; align-items:center; justify-content:space-between; padding:14px 22px; border-bottom:1px solid var(--line); }
  header h1 { font-size:16px; margin:0; font-weight:600; }
  header p { margin:2px 0 0; font-size:11px; color:var(--dim); }
  .wrap { display:grid; grid-template-columns: 1fr 320px; gap:18px; padding:18px 22px; }
  .campus { position:relative; min-height:520px; border:1px solid var(--line); border-radius:16px;
            background: linear-gradient(160deg, #0e1830 0%, #0b1220 70%); overflow:hidden; }
  .rooms { display:grid; grid-template-columns: repeat(5, 1fr); gap:10px; padding:12px; height:100%; }
  .room { border:1px dashed #24314f; border-radius:12px; padding:8px; min-height:440px; background: rgba(17,26,46,.45); }
  .room h3 { margin:0 0 8px; font-size:11px; text-transform:uppercase; letter-spacing:.8px; color:var(--dim); }
  .agent { position:relative; border:1px solid var(--line); border-radius:10px; padding:8px 10px; margin-bottom:8px;
           background: var(--card); transition: transform .35s ease, border-color .3s ease, box-shadow .3s ease; }
  .agent:hover { border-color: var(--accent); box-shadow: 0 0 0 1px rgba(56,189,248,.25); }
  .agent .name { font-size:12px; font-weight:600; }
  .agent .meta { font-size:10px; color:var(--dim); margin-top:2px; }
  .phase { display:inline-block; font-size:9px; padding:1px 6px; border-radius:999px; margin-top:5px;
           background:#1e293b; color:#cbd5e1; text-transform:uppercase; letter-spacing:.4px; }
  .phase.thinking,.phase.reading { background:#0b3a53; color:#7dd3fc; }
  .phase.writing,.phase.testing { background:#0d3b26; color:#86efac; }
  .phase.reviewing { background:#3b2f0b; color:#fde68a; }
  .phase.done { background:#14532d; color:#bbf7d0; }
  .phase.error { background:#4c0519; color:#fda4af; }
  .handoff { font-size:9px; color:#7dd3fc; margin-top:4px; }
  .hud { display:flex; flex-direction:column; gap:14px; }
  .card { border:1px solid var(--line); border-radius:12px; padding:12px; background: var(--card); }
  .card h2 { margin:0 0 8px; font-size:11px; text-transform:uppercase; letter-spacing:.8px; color:var(--dim); }
  .kpi { display:flex; justify-content:space-between; font-size:12px; padding:3px 0; }
  .kpi b { color: var(--accent); font-variant-numeric: tabular-nums; }
  .empty { color:var(--dim); font-size:12px; padding:14px; }
  .live { font-size:10px; color:#86efac; } .live.fallback { color:#fde68a; }
  @media (prefers-reduced-motion: reduce) { .agent { transition: none !important; } }
</style>
</head>
<body>
<header>
  <div>
    <h1>AI Harness · Campus de Agentes</h1>
    <p>Salas = squads · nós = especialistas · handoff pai → filho</p>
  </div>
  <div><span id="live" class="live">conectando…</span> · <span id="clock" style="font-size:11px;color:var(--dim)"></span></div>
</header>
<div class="wrap">
  <section class="campus"><div id="rooms" class="rooms"></div></section>
  <aside class="hud">
    <div class="card">
      <h2>HUD de valor</h2>
      <div class="kpi"><span>Agentes ativos</span><b id="hud-agentes">0</b></div>
      <div class="kpi"><span>Etapas (squads)</span><b id="hud-squads">0</b></div>
      <div class="kpi"><span>Crédito (eventos)</span><b id="hud-creditos">0</b></div>
      <div class="kpi"><span>Eventos recebidos</span><b id="hud-eventos">0</b></div>
    </div>
    <div class="card">
      <h2>Últimos eventos</h2>
      <div id="feed" class="empty">aguardando eventos…</div>
    </div>
  </aside>
</div>
<script>
(function(){
  var SQUADS = ['spec','plan','code','qa','audit'];
  var eventos = 0, creditos = 0;
  var byId = {};
  var roomsEl = document.getElementById('rooms');

  function el(tag, cls, txt){ var e=document.createElement(tag); if(cls) e.className=cls; if(txt!==undefined) e.textContent=txt; return e; }

  function render(){
    roomsEl.innerHTML = '';
    var squads = {};
    Object.keys(byId).forEach(function(id){ var e=byId[id]; (squads[e.squad] = squads[e.squad]||[]).push(e); });
    var todas = SQUADS.concat(Object.keys(squads).filter(function(s){ return SQUADS.indexOf(s)<0; }));
    todas.forEach(function(squad){
      var room = el('div','room');
      room.appendChild(el('h3', null, squad));
      (squads[squad]||[]).forEach(function(e){
        var node = el('div','agent');
        node.setAttribute('aria-label', (e.persona||'agente') + ' — ' + (e.phase||'') + ' — ' + (e.model||''));
        node.appendChild(el('div','name', e.persona || e.agentId));
        node.appendChild(el('div','meta', (e.model||'') + (e.agentId ? ' · ' + e.agentId : '')));
        node.appendChild(el('span','phase ' + (e.phase||''), e.phase || ''));
        if (e.handoff && e.handoff.from) node.appendChild(el('div','handoff','↪ ' + e.handoff.from + ' → ' + e.handoff.to + (e.handoff.reason ? ' (' + e.handoff.reason + ')' : '')));
        if (e.error) node.appendChild(el('div','handoff','✗ ' + e.error));
        room.appendChild(node);
      });
      if ((squads[squad]||[]).length === 0) room.appendChild(el('div','empty','(ociosa)'));
      roomsEl.appendChild(room);
    });
    document.getElementById('hud-agentes').textContent = Object.keys(byId).length;
    document.getElementById('hud-squads').textContent = Object.keys(squads).length;
    document.getElementById('hud-creditos').textContent = creditos.toFixed(2);
    document.getElementById('hud-eventos').textContent = eventos;
  }

  function push(e){
    if (!e || !e.agentId) return;
    byId[e.agentId] = e;
    eventos++;
    if (e.metrics && typeof e.metrics.credits === 'number') creditos += e.metrics.credits;
    var feed = document.getElementById('feed');
    if (eventos === 1) feed.textContent = '';
    var item = el('div', null, (e.persona||e.agentId) + ' · ' + (e.phase||'') + (e.error ? ' · ✗ ' + e.error : ''));
    item.style.fontSize = '11px'; item.style.color = '#8b9bb4'; item.style.padding = '2px 0';
    feed.insertBefore(item, feed.firstChild);
    while (feed.children.length > 12) feed.removeChild(feed.lastChild);
    render();
  }

  function setLive(txt, fallback){ var l=document.getElementById('live'); l.textContent=txt; l.className='live'+(fallback?' fallback':''); }

  var es = null;
  function conectarSSE(){
    try { es = new EventSource('/events'); } catch(e){ return iniciarFallback(); }
    es.onopen = function(){ setLive('● ao vivo (SSE)'); };
    es.onmessage = function(ev){ try { push(JSON.parse(ev.data)); } catch(e){} };
    es.onerror = function(){ setLive('○ SSE caiu — polling', true); try { es.close(); } catch(e){} iniciarFallback(); };
  }
  var fallbackTimer = null;
  function iniciarFallback(){
    if (fallbackTimer) return;
    setLive('○ polling de /api/traces', true);
    var fetchOnce = function(){
      fetch('/api/traces').then(function(r){ return r.json(); }).then(function(d){
        (d.tasks||[]).forEach(function(t){
          (t.executionTrace||[]).forEach(function(tr){
            push({ agentId: (tr.agentId||tr.activePersona||'task') + '@' + t.id, persona: tr.activePersona,
                   squad: t.id, phase: tr.status === 'success' ? 'done' : (tr.status === 'error' ? 'error' : 'thinking'),
                   model: tr.model, at: tr.timestamp });
          });
        });
      }).catch(function(){});
    };
    fetchOnce(); fallbackTimer = setInterval(fetchOnce, 3000);
  }

  fetch('/api/events').then(function(r){ return r.json(); }).then(function(d){
    (d.events||[]).forEach(function(e){ if (e && e.agentId) byId[e.agentId] = e; });
    render();
  }).catch(function(){});

  setInterval(function(){ document.getElementById('clock').textContent = new Date().toLocaleTimeString('pt-BR'); }, 1000);
  conectarSSE();
  render();
})();
</script>
</body>
</html>`;
