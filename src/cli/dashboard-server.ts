import http from 'node:http';
import fs from 'node:fs';
import { ExecutionMemory } from '../memory/ExecutionMemory.js';
import { log } from '../core/logger.js';
import { defaultEventLogPath, readEventLines } from '../core/AgentEvent.js';

/**
 * Local, dependency-free monitoring dashboard.
 *
 * Serves:
 *   GET /                -> o campus interativo (MON-002: home = monitor; mesmo HTML de /campus)
 *   GET /campus          -> o campus interativo (palco + HUD, SSE) — MON-001
 *   GET /events          -> SSE (`text/event-stream`) dos eventos em tempo real
 *   GET /api/events      -> replay dos eventos: ?since=<n> (index do JSONL)
 *   GET /api/traces      -> all task JSONs under <cwd>/.harness/tasks (fallback do campus)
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

    // MON-002: a home do dashboard e o campus interativo (o HTML antigo saiu).
    if (url === '/' || url.startsWith('/?')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(CAMPUS_HTML);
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

    // MON-002: `/api/tests` e `/api/traces/:id` (so o HTML antigo usava) foram apagados;
    // caem no 404 default abaixo.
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
