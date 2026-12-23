import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ExecutionMemory } from '../memory/ExecutionMemory.js';
import { log } from '../core/logger.js';
import { centralEventLogPath, defaultEventLogPath, readEventLines, type AgentEvent } from '../core/AgentEvent.js';
import { nowPanel, timelineOf, visibleEvents, visibleProjects, type ViewFilter } from '../monitor/MonitorView.js';
import { demandGateOf } from '../monitor/DemandGate.js';

/**
 * Local, dependency-free monitoring dashboard.
 *
 * Serves:
 *   GET /                -> o campus interativo (MON-002: home = monitor; mesmo HTML de /campus)
 *   GET /campus          -> o campus interativo (palco + HUD, SSE) — MON-001
 *   GET /events          -> SSE (`text/event-stream`) dos eventos em tempo real
 *   GET /api/events      -> replay dos eventos visíveis: ?since=<n>&project=&include=simulated
 *   GET /api/now         -> painel "Agora" (MON-008): agentes ativos e falhas recentes
 *   GET /api/timeline    -> linha do tempo de uma demanda: ?trace=<id>
 *   GET /api/traces      -> all task JSONs under <cwd>/.harness/tasks (fallback do campus)
 *
 * Bound to 127.0.0.1 by default; read-only over local task memory.
 */
export interface DashboardOptions {
  cwd: string;
  port?: number;
  host?: string;
}

/**
 * MON-006: uma linha JSONL pertence ao projeto `projeto`? (o log é CENTRAL e
 * mistura projetos; a linha traz `project`). Linha sem `project` = qualquer projeto.
 */
function atendeProjeto(linha: string, projeto: string): boolean {
  try {
    const e = JSON.parse(linha) as { project?: string };
    return !e.project || e.project === projeto;
  } catch {
    return true;
  }
}

/** MON-008: filtro de visão a partir da query (`include=simulated`, `project=`). */
function filtroDaQuery(q: URLSearchParams): ViewFilter {
  return { includeSimulated: q.get('include') === 'simulated', project: q.get('project') || '' };
}

/** A linha (JSONL) com a origem resolvida, se visível com o filtro (mesma regra do replay). */
function eventoVisivel(linha: string, filtro: ViewFilter): AgentEvent | undefined {
  try {
    return visibleEvents([JSON.parse(linha) as AgentEvent], filtro)[0];
  } catch {
    return undefined;
  }
}

/**
 * MON-012: raiz do pacote `three` instalado (node_modules/three), ou null.
 * O `package.json` do three não é exportado; resolve('three') devolve o build,
 * daí subimos até a pasta que tem `examples/jsm`.
 */
function threePackageRoot(): string | null {
  try {
    const entry = createRequire(import.meta.url).resolve('three');
    let dir = path.dirname(entry);
    for (let i = 0; i < 4; i++) {
      if (fs.existsSync(path.join(dir, 'examples', 'jsm', 'controls', 'OrbitControls.js'))) return dir;
      dir = path.dirname(dir);
    }
    return null;
  } catch {
    return null;
  }
}

export function startDashboard(opts: DashboardOptions): Promise<http.Server> {
  const port = opts.port ?? Number(process.env.DASHBOARD_PORT ?? 3000);
  const host = opts.host ?? '127.0.0.1';
  const memory = new ExecutionMemory(opts.cwd);
  // MON-006: o monitor é CENTRAL — lê `<HARNESS_HOME>/logs/events.jsonl` (de
  // qualquer projeto). Sem central (instalação nova), cai no log do cwd.
  const central = centralEventLogPath();
  const eventsLog = fs.existsSync(central) ? central : defaultEventLogPath(opts.cwd);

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
      const qSse = new URL(url, 'http://x').searchParams;
      const projeto = qSse.get('project') || '';
      const filtroSse = filtroDaQuery(qSse);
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
          // Rotação/cap do JSONL: o arquivo encolheu → recomeça a leitura do
          // zero (senão o SSE ficaria mudo para sempre após a truncagem).
          if (total < ultimoTamanho) ultimoTamanho = 0;
          if (total <= ultimoTamanho) return;
          const fd = fs.openSync(eventsLog, 'r');
          const buf = Buffer.alloc(total - ultimoTamanho);
          fs.readSync(fd, buf, 0, buf.length, ultimoTamanho);
          fs.closeSync(fd);
          ultimoTamanho = total;
          for (const linha of buf.toString('utf8').split('\n')) {
            if (!linha.trim()) continue;
            if (projeto && !atendeProjeto(linha, projeto)) continue;
            // MON-008: só o visível (real por padrão); a origem vai resolvida no evento.
            const visivel = eventoVisivel(linha, filtroSse);
            if (visivel) res.write(`data: ${JSON.stringify(visivel)}\n\n`);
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
    // MON-006: `?project=<nome>` filtra os eventos do projeto (o log é central).
    if (url === '/api/events' || url.startsWith('/api/events?')) {
      const q = new URL(url, 'http://x').searchParams;
      const since = Number(q.get('since') ?? '0') || 0;
      const filtrados = visibleEvents(readEventLines(eventsLog), filtroDaQuery(q));
      const eventos = filtrados.slice(Math.max(0, since));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ total: filtrados.length, since, events: eventos }));
      return;
    }

    // MON-006: projetos presentes no log central (para o filtro da UI).
    if (url === '/api/projects' || url.startsWith('/api/projects?')) {
      const q = new URL(url, 'http://x').searchParams;
      const projetos = visibleProjects(readEventLines(eventsLog), filtroDaQuery(q));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ projects: projetos }));
      return;
    }

    // MON-008: painel "Agora" — o que o harness está fazendo neste instante.
    if (url === '/api/now' || url.startsWith('/api/now?')) {
      const q = new URL(url, 'http://x').searchParams;
      const itens = nowPanel(visibleEvents(readEventLines(eventsLog), filtroDaQuery(q)));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ at: new Date().toISOString(), items: itens }));
      return;
    }

    // MON-008: linha do tempo de uma demanda (etapas, gates, eventos, custo medido).
    // MON-009: mais o portão (G1/G2) e as provas por critério, lidos do alvo (0 crédito).
    if (url.startsWith('/api/timeline?')) {
      const q = new URL(url, 'http://x').searchParams;
      const trace = q.get('trace') || '';
      const visiveis = visibleEvents(readEventLines(eventsLog), filtroDaQuery(q));
      const linha = timelineOf(visiveis, trace);
      const projeto = q.get('project') || '';
      const cwdProjeto =
        (projeto && visiveis.find((e) => e.project === projeto && e.cwd)?.cwd) || opts.cwd;
      const gate = trace ? demandGateOf(cwdProjeto, trace) : undefined;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ...linha, ...(gate ? { gate } : {}) }));
      return;
    }

    // MON-012: three servido LOCAL (sem CDN) — /vendor/three/... do pacote three
    if (url.startsWith('/vendor/three/')) {
      const rel = decodeURIComponent(url.split('?')[0]!.slice('/vendor/three/'.length));
      const pkgRoot = threePackageRoot();
      const alvo = pkgRoot ? path.resolve(pkgRoot, rel) : '';
      const seguro = Boolean(pkgRoot) && alvo.startsWith(pkgRoot + path.sep) && !rel.includes('..');
      if (seguro && fs.existsSync(alvo) && fs.statSync(alvo).isFile()) {
        const ct = /\.(m?js)$/.test(alvo) ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': ct });
        res.end(fs.readFileSync(alvo));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }

    // MON-013: modelos GLTF CC0 servidos LOCAL (vendor/models/<modelo>/...) — sem CDN
    if (url.startsWith('/vendor/models/')) {
      const rel = decodeURIComponent(url.split('?')[0]!.slice('/vendor/models/'.length));
      const base = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'vendor', 'models');
      const alvo = path.resolve(base, rel);
      const seguro = alvo.startsWith(base + path.sep) && !rel.includes('..');
      if (seguro && fs.existsSync(alvo) && fs.statSync(alvo).isFile()) {
        const ct = /\.gltf$/.test(alvo)
          ? 'model/gltf+json; charset=utf-8'
          : /\.bin$/.test(alvo)
            ? 'application/octet-stream'
            : /\.jpe?g$/.test(alvo)
              ? 'image/jpeg'
              : /\.png$/.test(alvo)
                ? 'image/png'
                : 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': ct });
        res.end(fs.readFileSync(alvo));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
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
<title>AI Harness — Harness HQ</title>
<style>
  :root {
    --bg:#060912; --bg2:#0a1020; --card:rgba(13,20,38,.72); --line:rgba(120,160,220,.18);
    --txt:#e8eefb; --dim:#8ea0be; --accent:#5eead4; --accent2:#f0b35c; --rose:#fb7185; --violet:#a78bfa;
    --mono: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace;
    --sans: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Inter, sans-serif;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; }
  body { margin:0; font-family: var(--sans); color: var(--txt); overflow:hidden;
         background: radial-gradient(1200px 700px at 15% -10%, #132039 0%, var(--bg) 55%), var(--bg); }
  header { position:relative; z-index:5; display:flex; align-items:center; gap:16px; padding:12px 20px;
           border-bottom:1px solid var(--line); background: linear-gradient(180deg, rgba(10,16,32,.92), rgba(10,16,32,.55)); }
  .brand { display:flex; align-items:center; gap:10px; }
  .brand .logo { width:30px; height:30px; border-radius:9px; position:relative;
                 background: conic-gradient(from 210deg, var(--accent), var(--violet), var(--accent2), var(--accent));
                 box-shadow: 0 0 22px rgba(94,234,212,.35), inset 0 0 0 1px rgba(255,255,255,.12); }
  .brand .logo::after { content:""; position:absolute; inset:7px; border-radius:5px; background:#060912; }
  .brand .logo::before { content:""; position:absolute; inset:12px; border-radius:2px; background: var(--accent); z-index:1;
                         box-shadow: 0 0 10px var(--accent); }
  .brand h1 { font-size:14px; margin:0; font-weight:700; letter-spacing:.4px; }
  .brand h1 b { color: var(--accent); font-weight:700; }
  .brand p { margin:1px 0 0; font-size:10px; color: var(--dim); letter-spacing:.3px; }
  .spacer { flex:1; }
  .toolbar { display:flex; align-items:center; gap:8px; flex-wrap:wrap; justify-content:flex-end; }
  .pill { display:inline-flex; align-items:center; gap:6px; font-size:10px; padding:5px 10px; border-radius:999px;
          border:1px solid var(--line); background:rgba(10,16,32,.6); color:var(--dim); }
  .pill .dot { width:7px; height:7px; border-radius:50%; background:#4ade80; box-shadow:0 0 8px #4ade80; }
  .pill.fallback .dot { background:#f59e0b; box-shadow:0 0 8px #f59e0b; }
  .pill.demo .dot { background: var(--violet); box-shadow:0 0 8px var(--violet); }
  .btn { font-family:inherit; font-size:10px; text-transform:uppercase; letter-spacing:.6px; color:var(--dim);
         background:rgba(10,16,32,.6); border:1px solid var(--line); border-radius:8px; padding:6px 10px; cursor:pointer;
         transition: border-color .2s, color .2s, background .2s; }
  .btn:hover { color:var(--txt); border-color:rgba(94,234,212,.45); }
  .btn.active { color:var(--accent); border-color:rgba(94,234,212,.5); background:rgba(94,234,212,.10); }
  .view-toggle { display:inline-flex; border:1px solid var(--line); border-radius:8px; overflow:hidden; }
  .view-toggle button { border-radius:0; border:0; }
  #clock { font-family:var(--mono); font-size:11px; color:var(--dim); }
  .wrap { display:grid; grid-template-columns: 1fr 330px; gap:0; height: calc(100vh - 56px); }
  .stage { position:relative; min-height:0; overflow:hidden; }
  .hud { display:flex; flex-direction:column; gap:12px; padding:14px; overflow:auto; border-left:1px solid var(--line);
         background: linear-gradient(180deg, rgba(8,13,26,.75), rgba(6,9,18,.85)); backdrop-filter: blur(10px); }
  .card { border:1px solid var(--line); border-radius:14px; padding:12px; background: var(--card);
          backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); }
  .card h2 { margin:0 0 10px; font-size:10px; text-transform:uppercase; letter-spacing:1px; color:var(--dim);
             display:flex; justify-content:space-between; align-items:center; }
  .kpi { display:flex; align-items:baseline; justify-content:space-between; padding:4px 0; font-size:12px; }
  .kpi b { font-family:var(--mono); font-size:20px; color:var(--accent); font-variant-numeric:tabular-nums; line-height:1; }
  .bars { display:flex; flex-direction:column; gap:5px; margin-top:4px; }
  .bar-row { display:grid; grid-template-columns: 74px 1fr 22px; gap:8px; align-items:center; font-size:10px; color:var(--dim); }
  .bar-row .track { height:6px; border-radius:4px; background:rgba(120,160,220,.12); overflow:hidden; }
  .bar-row .fill { height:100%; width:0%; border-radius:4px; transition: width .4s ease; background: var(--accent); }
  .bar-row b { font-family:var(--mono); text-align:right; color:var(--txt); }
  .empty { color:var(--dim); font-size:11px; padding:10px 0; }
  .feed { max-height: 220px; overflow:auto; }
  .feed .ev { display:grid; grid-template-columns: 8px 1fr; gap:8px; padding:4px 0; font-size:11px; border-bottom:1px dashed rgba(120,160,220,.08); }
  .feed .ev:last-child { border-bottom:0; }
  .feed .ev i { width:8px; height:8px; border-radius:50%; margin-top:4px; background:var(--accent); }
  .feed .ev span { color:var(--dim); }
  .feed .ev b { color:var(--txt); font-weight:600; }
  .focus-body { font-size:11px; color:var(--dim); line-height:1.55; }
  .focus-body b { color:var(--txt); }
  .focus-body .err { color:var(--rose); }
  /* MON-008: painel Agora, estado vazio, selo de simulação, linha do tempo */
  .now-item { border:1px solid var(--line); border-radius:10px; padding:8px 10px; margin-bottom:8px; cursor:pointer; }
  .now-item:hover { border-color: var(--accent); }
  .now-item.error { border-color: var(--rose); }
  .now-item .top { display:flex; justify-content:space-between; gap:8px; font-size:12px; }
  .now-item .row { font-size:11px; color:var(--dim); margin-top:3px; }
  .now-item .row b { color:var(--txt); font-weight:600; }
  .now-item .why { color:var(--rose); font-size:11px; margin-top:4px; }
  .now-item .origin { display:inline-block; font-size:9px; text-transform:uppercase; letter-spacing:.4px;
                      padding:1px 5px; border-radius:6px; background:rgba(94,234,212,.12); color:var(--accent); }
  .sim-badge { display:inline-block; font-size:9px; text-transform:uppercase; letter-spacing:.6px; padding:1px 6px;
               border-radius:6px; background:#3b2f0b; color:#fde68a; margin-left:6px; }
  .stage-empty { position:absolute; inset:0; display:none; align-items:center; justify-content:center; z-index:3; pointer-events:none; }
  .stage-empty.on { display:flex; }
  .stage-empty .box { pointer-events:auto; max-width:440px; text-align:center; padding:18px 22px; border:1px solid var(--line);
                      border-radius:14px; background:var(--card); }
  .stage-empty h3 { margin:0 0 8px; font-size:15px; }
  .stage-empty p { margin:6px 0; font-size:12px; color:var(--dim); }
  .stage-empty code, .empty code { font-family:var(--mono); color:var(--accent); font-size:11px; }
  .tl-step { font-size:11px; margin:3px 0; }
  .tl-step.blocked { color:var(--rose); }
  .tl-ev { font-size:10.5px; color:var(--dim); font-family:var(--mono); margin:2px 0; }
  .legend { display:flex; flex-wrap:wrap; gap:6px 10px; font-size:10px; color:var(--dim); margin-top:4px; }
  .legend i { display:inline-block; width:8px; height:8px; border-radius:50%; margin-right:4px; vertical-align:middle; }
  /* ── script import ───────────────────────────────────────────────────── */
  #office { position:absolute; inset:0; width:100%; height:100%; display:none; z-index:1; cursor:grab; }
  #office:active { cursor:grabbing; }
  body.view-3d #office { display:block; }
  body.view-3d #rooms { display:none; }
  body.view-3d.no-webgl #office { display:none; }
  body.view-3d.no-webgl #rooms { display:grid; }

  /* ── fallback (visão técnica) ─────────────────────────────────────────── */
  .rooms { display:grid; grid-template-columns: repeat(5, 1fr); gap:10px; padding:14px; height:100%; overflow:auto;
           background: linear-gradient(160deg,#0a1328 0%,#060912 70%); }
  .room { border:1px dashed rgba(120,160,220,.25); border-radius:12px; padding:8px; min-height:200px; background: rgba(13,20,38,.5); }
  .room h3 { margin:0 0 8px; font-size:10px; text-transform:uppercase; letter-spacing:1px; color:var(--dim); }
  .agent { position:relative; border:1px solid var(--line); border-radius:10px; padding:8px 10px; margin-bottom:8px;
           background: rgba(13,20,38,.7); transition: transform .35s ease, border-color .3s ease, box-shadow .3s ease; }
  .agent:hover { border-color: var(--accent); box-shadow: 0 0 0 1px rgba(94,234,212,.25); }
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
  .agent.stale { opacity:.55; border-style:dashed; }
  .stale-tag { font-size:9px; color:var(--dim); margin-top:4px; }
  .filter-row { display:flex; align-items:center; gap:6px; font-size:11px; color:var(--dim); margin-top:4px; }
  .filter-row select { background:rgba(13,20,38,.9); color:var(--txt); border:1px solid var(--line); border-radius:6px; font-size:11px; padding:1px 4px; }
  /* MON-004: timeline do fluxo da feature (spec → plan → auth → code → qa → review → ship → validada) */
  .flow-timeline { display:flex; flex-wrap:wrap; gap:5px; font-size:10px; }
  .flow-step { display:inline-flex; align-items:center; gap:4px; padding:2px 7px; border-radius:999px;
               border:1px solid var(--line); background:rgba(13,20,38,.7); color:var(--dim); cursor:pointer; }
  .flow-step .st { font-weight:700; }
  .flow-step.start { border-color:#7dd3fc; color:#7dd3fc; }
  .flow-step.done, .flow-step.approved, .flow-step.validated { border-color:#86efac; color:#bbf7d0; }
  .flow-step.blocked { border-color:#fb7185; color:#fda4af; }
  .flow-step.cur { box-shadow:0 0 0 1px rgba(94,234,212,.5); }

  /* ── overlays do palco 3D ─────────────────────────────────────────────── */
  .office-tip { position:absolute; z-index:3; display:none; pointer-events:none; font-size:11px; padding:6px 9px; border-radius:10px;
                background: rgba(6,9,18,.9); border:1px solid rgba(94,234,212,.3); color:var(--txt); white-space:nowrap;
                box-shadow: 0 10px 30px rgba(0,0,0,.4); }
  .office-legend { position:absolute; z-index:2; left:14px; bottom:12px; display:none; gap:10px; font-size:10px; color:var(--dim);
                   background:rgba(6,9,18,.55); border:1px solid var(--line); border-radius:10px; padding:6px 10px; backdrop-filter:blur(8px); }
  body.view-3d:not(.no-webgl) .office-legend { display:flex; }
  .office-legend i { display:inline-block; width:8px; height:8px; border-radius:50%; margin-right:4px; vertical-align:middle; }
  .stage-title { position:absolute; z-index:2; left:16px; top:14px; display:none; pointer-events:none; }
  body.view-3d:not(.no-webgl) .stage-title { display:block; }
  .stage-title h2 { margin:0; font-size:13px; letter-spacing:.4px; font-weight:700; }
  .stage-title p { margin:2px 0 0; font-size:10px; color:var(--dim); }
  .stage-hint { position:absolute; z-index:2; right:14px; bottom:12px; display:none; font-size:10px; color:var(--dim);
                background:rgba(6,9,18,.5); border:1px solid var(--line); border-radius:10px; padding:5px 9px; backdrop-filter:blur(8px); }
  body.view-3d:not(.no-webgl) .stage-hint { display:block; }
  @media (prefers-reduced-motion: reduce) { .agent { transition: none !important; } }
</style>
</head>
<body class="view-3d">
<header>
  <div class="brand">
    <span class="logo" aria-hidden="true"></span>
    <div>
      <h1>AI <b>Harness</b> · Harness HQ</h1>
      <p>sala de operações dos agentes · squads, handoffs e fases ao vivo</p>
    </div>
  </div>
  <div class="spacer"></div>
  <div class="toolbar">
    <span class="view-toggle" role="tablist" aria-label="Alternar visão">
      <button id="view-3d" type="button" class="btn active" role="tab">Escritório 3D</button>
      <button id="view-technical" type="button" class="btn" role="tab">Visão técnica</button>
    </span>
    <button id="btn-demo" type="button" class="btn" title="Popula uma sessão simulada no cliente (0 crédito)">Demo</button>
    <button id="btn-tour" type="button" class="btn" title="Tour pela câmera">Tour</button>
    <button id="btn-reset" type="button" class="btn" title="Resetar câmera">Resetar</button>
    <span id="live" class="pill"><span class="dot"></span><span id="live-txt">conectando…</span></span>
    <span id="clock"></span>
  </div>
</header>
<div class="wrap">
  <section class="stage">
    <div class="stage-title"><h2>Harness HQ</h2><p>arraste para orbitar · clique num agente para ver os detalhes</p></div>
    <div id="rooms" class="rooms"></div>
    <canvas id="office" aria-label="Escritório 3D dos agentes" tabindex="0"></canvas>
    <div id="office-tip" class="office-tip"></div>
    <div id="stage-empty" class="stage-empty" role="status" aria-live="polite"><div class="box">
      <h3>nenhum trabalho real em andamento</h3>
      <p>Abra uma sessão nova do chat num repositório com <code>.harness/</code> (confira com <code>ai ops umbrella check</code>) ou rode uma etapa, por exemplo <code>ai build code &lt;T-id&gt; "…" --spec &lt;ID&gt;</code>.</p>
      <p>Para ver simulações e testes, ligue <b>Mostrar simulação</b> nos filtros.</p>
    </div></div>
    <div class="office-legend">
      <span><i style="background:#7dd3fc"></i>pensando</span>
      <span><i style="background:#86efac"></i>escrevendo</span>
      <span><i style="background:#fde68a"></i>revisando</span>
      <span><i style="background:#bbf7d0"></i>concluído</span>
      <span><i style="background:#fda4af"></i>erro</span>
    </div>
    <div class="stage-hint">arraste para orbitar · role para zoom · clique numa sala</div>
  </section>
  <aside class="hud">
    <div class="card">
      <h2>Agora <span id="now-count" style="font-family:var(--mono)"></span></h2>
      <div id="now-panel"><div class="empty">carregando…</div></div>
    </div>
    <div class="card">
      <h2>Pulso</h2>
      <div class="kpi"><span>Agentes ativos</span><b id="hud-agentes">0</b></div>
      <div class="kpi"><span>Etapas (squads)</span><b id="hud-squads">0</b></div>
      <div class="kpi"><span>Crédito (eventos)</span><b id="hud-creditos">0</b></div>
      <div class="kpi"><span>Eventos recebidos</span><b id="hud-eventos">0</b></div>
    </div>
    <div class="card">
      <h2>Fases agora</h2>
      <div id="phase-bars" class="bars"></div>
    </div>
    <div class="card">
      <h2>Fluxo da feature <span id="flow-trace" style="font-family:var(--mono)"></span></h2>
      <div id="flow-timeline" class="flow-timeline"><div class="empty">sem transições de etapa ainda</div></div>
    </div>
    <div class="card">
      <h2>Filtros</h2>
      <label class="filter-row"><input type="checkbox" id="flt-only-active" /> <span>Só ativos (esconde done/error)</span></label>
      <label class="filter-row"><input type="checkbox" id="flt-simulated" /> <span>Mostrar simulação e teste</span></label>
      <label class="filter-row"><span>Janela:</span>
        <select id="flt-window">
          <option value="0">tudo</option>
          <option value="15">últimos 15 min</option>
          <option value="60" selected>última 1 h</option>
          <option value="240">últimas 4 h</option>
        </select>
      </label>
      <label class="filter-row"><span>Projeto:</span>
        <select id="flt-project">
          <option value="">todos</option>
        </select>
      </label>
      <div class="filter-row" style="justify-content:space-between">
        <span id="hud-ativos-min">ativos: 0</span>
        <span id="hud-encerrados">encerrados: 0</span>
      </div>
    </div>
    <div class="card">
      <h2>Últimos eventos <span id="feed-count" style="font-family:var(--mono)"></span></h2>
      <div id="feed" class="feed"><div class="empty">aguardando eventos…</div></div>
    </div>
    <div class="card">
      <h2>Foco</h2>
      <div id="focus" class="focus-body">clique num agente no escritório para ver os detalhes.</div>
    </div>
    <div class="legend">
      <span><i style="background:#7dd3fc"></i>thinking/reading</span>
      <span><i style="background:#86efac"></i>writing/testing</span>
      <span><i style="background:#fde68a"></i>reviewing</span>
      <span><i style="background:#cbd5e1"></i>waiting</span>
      <span><i style="background:#bbf7d0"></i>done</span>
      <span><i style="background:#fda4af"></i>error</span>
    </div>
  </aside>
</div>
<!-- MON-012: three@0.170.0 servido LOCAL em /vendor/three/ (sem CDN) -->
<script type="importmap">
{
  "imports": {
    "three": "/vendor/three/build/three.module.min.js",
    "three/addons/": "/vendor/three/examples/jsm/"
  }
}
</script>
<script>
(function(){
  var SQUADS = ['spec','plan','code','qa','audit','chat','review','ship'];
  var PHASE_COLORS = { thinking:'#7dd3fc', reading:'#7dd3fc', writing:'#86efac', testing:'#86efac',
    reviewing:'#fde68a', reporting:'#fde68a', waiting:'#cbd5e1', done:'#bbf7d0', error:'#fda4af', idle:'#64748b' };
  var PHASES = ['thinking','reading','writing','testing','reviewing','waiting','done','error'];
  var eventos = 0, creditos = 0;
  var byId = {};
  // MON-004: fluxo da feature (por traceId) — passos de transição de etapa.
  var flowByTrace = {}, flowLastTrace = '';
  function flowStep(traceId, ev){
    var st = ev.stage;
    if (!st) return;
    var list = flowByTrace[traceId] || (flowByTrace[traceId] = []);
    var key = st.to;
    // O mesmo destino pode passar por start → done/approved/validated; atualiza
    // o passo existente em vez de duplicar (exceto 'blocked', que é visível).
    var existente = null;
    for (var i=0;i<list.length;i++) if (list[i].stage === key) existente = list[i];
    var novo = { stage: key, from: st.from, state: st.state, actor: ev.actor || 'agent', at: ev.at };
    if (existente && st.state !== 'blocked' && st.state !== 'start') existente.state = st.state;
    else if (existente && st.state === 'start') existente.state = 'start';
    else if (existente && st.state === 'blocked') existente.state = 'blocked';
    else list.push(novo);
    flowLastTrace = traceId;
    return novo;
  }
  function flowFor(traceId){ return flowByTrace[traceId] || []; }
  // ── MON-005: presença, sessão e filtros ────────────────────────────────────
  // Antes: byId acumulava TODO agentId do histórico para sempre (done ou não)
  // e o chat criava 1 persona por conversa. Agora:
  //  - flow@<trace>/stage@ são meta (não contam como agente ativo);
  //  - done/error é encerrado: some do palco (byId + 3D) depois de PRUNE_MS;
  //  - filtros: só ativos (default off) e janela de tempo (min).
  var PRUNE_MS = 120000;
  var closedAt = {};      // agentId → ts em que virou done/error
  var flowMeta = {};       // true quando agentId é meta (flow@/stage@)
  function isMetaAgent(id){ return !!flowMeta[id] || /^(flow|stage)@/.test(String(id||'')); }
  var filters = { onlyActive: false, windowMin: 60, includeSimulated: false }; // windowMin 0 = tudo
  // MON-008: a query que o servidor usa para decidir o que é visível (real por padrão).
  function viewQuery(extra){
    var q = [];
    if (projetoAtual) q.push('project=' + encodeURIComponent(projetoAtual));
    if (filters.includeSimulated) q.push('include=simulated');
    if (extra) q.push(extra);
    return q.length ? '?' + q.join('&') : '';
  }
  function isSim(e){ return !!e && !!e.source && e.source !== 'real'; }
  function simLabel(e){ return e && e.source === 'test' ? 'teste' : 'simulação'; }
  function isTerminal(ph){ return ph === 'done' || ph === 'error'; }
  function pruneExpired(now){
    now = now || Date.now();
    Object.keys(closedAt).forEach(function(id){
      if (now - closedAt[id] > PRUNE_MS) { delete byId[id]; delete closedAt[id]; emitOffice('prune', id); }
    });
  }
  function passFilter(e){
    if (!e) return false;
    if (filters.windowMin > 0 && e.at) {
      var t = Date.parse(e.at);
      if (isFinite(t) && Date.now() - t > filters.windowMin * 60000) return false;
    }
    if (filters.onlyActive) {
      if (isTerminal(e.phase)) return false;
      if (closedAt[e.agentId]) return false;
    }
    return true;
  }
  // MON-008: "ativo" tem a mesma regra do painel Agora (não terminal e com
  // evento nos últimos 15 min); sem isso o Pulso contava avatar parado há horas.
  var ACTIVE_MS = 15 * 60000;
  function activeAgents(){
    var n = 0;
    Object.keys(byId).forEach(function(id){
      var e = byId[id];
      if (!isMetaAgent(id) && !isTerminal(e.phase) && idadeMs(e) <= ACTIVE_MS && passFilter(e)) n++;
    });
    return n;
  }
  var roomsEl = document.getElementById('rooms');
  var officeHandlers = [];
  function emitOffice(kind, payload){ for (var i=0;i<officeHandlers.length;i++) officeHandlers[i](kind, payload); }
  window.__campus = {
    getById: function(){ return byId; },
    getSquads: function(){ return SQUADS; },
    onEvent: function(fn){ officeHandlers.push(fn); },
    focus: function(agentId){ openFocus(agentId); },
    getFlow: function(traceId){ return flowFor(traceId || flowLastTrace); },
    lastTrace: function(){ return flowLastTrace; },
    isMeta: function(id){ return isMetaAgent(id); },
    visible: function(e){ return passFilter(e); }
  };

  function el(tag, cls, txt){ var e=document.createElement(tag); if(cls) e.className=cls; if(txt!==undefined) e.textContent=txt; return e; }

  // Idade do último evento: o palco não deve mostrar estado velho como atual.
  // Sem isso o chat ficava "WAITING" eternamente (parecia travado) mesmo horas
  // depois da última interação.
  var STALE_MS = 120000;
  function idadeMs(e){
    if (!e || !e.at) return 0;
    var t = Date.parse(e.at);
    return isFinite(t) ? Math.max(0, Date.now() - t) : 0;
  }
  function estaStale(e){ return idadeMs(e) > STALE_MS; }
  function idadeTxt(e){
    var ms = idadeMs(e), s = Math.round(ms / 1000);
    if (s < 60) return s + 's';
    if (s < 3600) return Math.round(s / 60) + 'min';
    return Math.round(s / 3600) + 'h';
  }
  function render(){
    roomsEl.innerHTML = '';
    var squads = {};
    Object.keys(byId).forEach(function(id){
      var e = byId[id];
      if (isMetaAgent(id)) return;           // meta (flow@/stage@) não é agente/sala
      if (!passFilter(e)) return;            // filtros: só ativos / janela de tempo
      (squads[e.squad] = squads[e.squad]||[]).push(e);
    });
    var todas = SQUADS.concat(Object.keys(squads).filter(function(s){ return SQUADS.indexOf(s)<0; }));
    todas.forEach(function(squad){
      var room = el('div','room');
      room.appendChild(el('h3', null, squad));
      (squads[squad]||[]).forEach(function(e){
        var node = el('div','agent');
        if (estaStale(e)) node.className = 'agent stale';
        node.setAttribute('aria-label', (e.persona||'agente') + ' — ' + (e.phase||'') + ' — ' + (e.model||'') + (estaStale(e) ? ' — sem atividade há ' + idadeTxt(e) : ''));
        node.style.cursor = 'pointer';
        node.addEventListener('click', function(){ openFocus(e.agentId); });
        var nm = el('div','name', e.persona || e.agentId);
        if (isSim(e)) nm.appendChild(el('span','sim-badge', simLabel(e)));
        node.appendChild(nm);
        node.appendChild(el('div','meta', (e.model||'') + (e.agentId ? ' · ' + e.agentId : '')));
        if (e.sessionId) node.appendChild(el('div','meta','sessão: ' + e.sessionId));
        node.appendChild(el('span','phase ' + (e.phase||''), e.phase || ''));
        if (estaStale(e)) node.appendChild(el('div','stale-tag','⏱ sem atividade há ' + idadeTxt(e)));
        if (e.handoff && e.handoff.from) node.appendChild(el('div','handoff','↪ ' + e.handoff.from + ' → ' + e.handoff.to + (e.handoff.reason ? ' (' + e.handoff.reason + ')' : '')));
        if (e.error) node.appendChild(el('div','handoff','✗ ' + e.error));
        room.appendChild(node);
      });
      if ((squads[squad]||[]).length === 0) room.appendChild(el('div','empty','(ociosa)'));
      roomsEl.appendChild(room);
    });
    var visiveis = 0;
    Object.keys(squads).forEach(function(k){ visiveis += squads[k].length; });
    var vazio = document.getElementById('stage-empty');
    if (vazio) vazio.classList.toggle('on', visiveis === 0);
    document.getElementById('hud-agentes').textContent = activeAgents();
    document.getElementById('hud-squads').textContent = Object.keys(squads).length;
    document.getElementById('hud-creditos').textContent = creditos.toFixed(2);
    document.getElementById('hud-eventos').textContent = eventos;
    renderPhaseBars();
    renderFlow();
    if (focoId) openFocus(focoId, true);
  }

  // MON-004: timeline do fluxo da feature (último traceId com transição de etapa).
  function renderFlow(){
    var wrap = document.getElementById('flow-timeline');
    if (!wrap) return;
    var traceEl = document.getElementById('flow-trace');
    var lista = flowFor(flowLastTrace);
    if (traceEl) traceEl.textContent = flowLastTrace ? ('· ' + flowLastTrace) : '';
    if (!lista.length) { wrap.innerHTML = '<div class="empty">sem transições de etapa ainda</div>'; return; }
    wrap.innerHTML = '';
    lista.forEach(function(step, idx){
      var cls = 'flow-step ' + (step.state || '');
      if (idx === lista.length - 1) cls += ' cur';
      var chip = el('div', cls);
      var icone = step.state === 'blocked' ? '✗' : (step.state === 'done' || step.state === 'approved' || step.state === 'validated' ? '✓' : '•');
      if (step.actor === 'human') icone = '👤'; // aprovação humana
      chip.appendChild(el('span','st', icone));
      chip.appendChild(el('span', null, step.stage));
      chip.title = step.stage + ' — ' + step.state + ' (' + step.actor + ')';
      chip.addEventListener('click', function(){ emitOffice('room', step.stage); });
      wrap.appendChild(chip);
    });
  }

  function renderPhaseBars(){
    var wrap = document.getElementById('phase-bars');
    if (!wrap) return;
    var counts = {}, max = 1;
    PHASES.forEach(function(p){ counts[p] = 0; });
    Object.keys(byId).forEach(function(id){
      if (isMetaAgent(id) || !passFilter(byId[id])) return;
      var p = byId[id].phase || 'idle'; counts[p] = (counts[p]||0) + 1;
    });
    PHASES.forEach(function(p){ if (counts[p] > max) max = counts[p]; });
    wrap.innerHTML = '';
    PHASES.forEach(function(p){
      var row = el('div','bar-row');
      row.appendChild(el('span', null, p));
      var track = el('div','track'); var fill = el('div','fill');
      fill.style.background = PHASE_COLORS[p] || '#64748b';
      fill.style.width = Math.round((counts[p]/max)*100) + '%';
      track.appendChild(fill); row.appendChild(track);
      row.appendChild(el('b', null, String(counts[p])));
      wrap.appendChild(row);
    });
  }

  var focoId = null;
  function openFocus(agentId, silent){
    focoId = agentId;
    var box = document.getElementById('focus');
    var e = byId[agentId];
    if (!e) { box.textContent = 'agente ' + agentId + ' ainda sem eventos.'; return; }
    if (!silent) emitOffice('select', agentId);
    var r = [];
    r.push('<b>' + (e.persona || agentId) + '</b>');
    r.push('fase: <b>' + (e.phase || 'idle') + '</b> · squad: <b>' + (e.squad || '?') + '</b>');
    if (e.stageOrigin) r.push('origem da etapa: <b>' + esc(e.stageOrigin) + '</b>' + (e.stageWhy ? ' (' + esc(e.stageWhy) + ')' : ''));
    if (e.shellClass) r.push('comando shell: <b>' + esc(e.shellClass) + '</b>');
    r.push('modelo: <b>' + (e.model || '—') + '</b>' + (e.stageOrigin === 'inferida' ? ' <span class="origin">executado pelo chat, sem delegação</span>' : ''));
    if (e.at) r.push('última atividade: <b>há ' + idadeTxt(e) + '</b>' + (estaStale(e) ? ' <span class="err">(parado)</span>' : ''));
    if (e.traceId) r.push('demanda: <b>' + e.traceId + '</b>');
    r.push('id: <b>' + e.agentId + '</b>');
    if (e.handoff && e.handoff.from) r.push('handoff: <b>' + e.handoff.from + ' → ' + e.handoff.to + '</b>' + (e.handoff.reason ? ' (' + e.handoff.reason + ')' : ''));
    if (e.durationMs) r.push('duração: <b>' + e.durationMs + ' ms</b>');
    if (e.metrics) r.push('tokens: <b>' + (e.metrics.tokensIn||0) + ' in / ' + (e.metrics.tokensOut||0) + ' out</b>');
    if (e.error) r.push('<span class="err">✗ ' + esc(e.error) + '</span>');
    if (e.provider) r.push('provedor: <b>' + esc(e.provider) + '</b>');
    if (isSim(e)) r.push('<span class="sim-badge">' + simLabel(e) + '</span>');
    box.innerHTML = r.join('<br>') + '<div id="focus-timeline" class="empty">carregando a linha do tempo…</div>';
    if (e.traceId) carregarTimeline(e.traceId);
  }
  function esc(t){ return String(t == null ? '' : t).replace(/[&<>"]/g, function(c){ return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]; }); }
  // MON-008 CA-3: linha do tempo da demanda (etapas, gates com quem aprovou, eventos, custo medido).
  function carregarTimeline(traceId){
    fetch('/api/timeline' + viewQuery('trace=' + encodeURIComponent(traceId))).then(function(r){ return r.json(); }).then(function(t){
      var alvo = document.getElementById('focus-timeline');
      if (!alvo) return;
      var h = ['<h2 style="margin:12px 0 6px">Linha do tempo · ' + esc(traceId) + '</h2>'];
      if (!t.steps.length) h.push('<div class="tl-step">sem etapa registrada para esta demanda</div>');
      t.steps.forEach(function(st){
        var ic = st.state === 'blocked' ? '✗' : (st.state === 'start' ? '•' : '✓');
        var gate = st.approvedBy ? ' · aprovado por <b>' + esc(st.approvedBy) + '</b>' : (st.actor === 'human' ? ' · aprovação humana' : '');
        h.push('<div class="tl-step ' + esc(st.state) + '">' + ic + ' <b>' + esc(st.stage) + '</b> · ' + esc(st.state) + (st.model ? ' · ' + esc(st.model) : '') + gate + '</div>');
      });
      h.push('<div class="tl-step">custo: <b>' + (t.credits === null ? 'sem medição' : t.credits.toFixed(2) + ' crédito(s)') + '</b></div>');
      // MON-009 CA-8: próximo portão e provas por critério (lidos da spec no alvo).
      if (t.gate) {
        var g = t.gate;
        h.push('<div class="tl-step">spec <b>' + esc(g.specState) + '</b> · plano ' + (g.planHasRisk === null ? '—' : (g.planHasRisk ? 'com risco' : 'sem risco') + (g.planApproved ? ' (aprovado)' : ' (pendente)')) + '</div>');
        if (g.nextGate) h.push('<div class="tl-step">próximo portão: <b>' + esc(g.nextGate) + '</b></div>');
        if (g.criteria && g.criteria.length) {
          var ok = 0, tot = 0;
          g.criteria.forEach(function(c){ tot++; if (c.proofExists) ok++; });
          h.push('<div class="tl-step">critérios: <b>' + tot + '</b> · provas que existem: <b>' + ok + '/' + tot + '</b></div>');
          g.criteria.slice(0, 20).forEach(function(c){
            h.push('<div class="tl-ev">' + (c.proofExists ? '✓ ' : '• ') + esc(c.id) + (c.proof ? ' · ' + esc(c.proof) : ' · sem prova') + '</div>');
          });
        }
      }
      (t.events || []).slice(-10).reverse().forEach(function(ev){
        h.push('<div class="tl-ev">' + esc(String(ev.at).slice(11, 19)) + ' ' + esc(ev.persona) + ' · ' + esc(ev.stage) + ' · ' + esc(ev.phase) + (ev.tool ? ' · ' + esc(ev.tool) : '') + (ev.error ? ' · ✗ ' + esc(ev.error) : '') + '</div>');
      });
      alvo.className = '';
      alvo.innerHTML = h.join('');
    }).catch(function(){});
  }
  // MON-008 CA-2: painel "Agora" — sem clique, o que cada agente ativo está fazendo.
  function tempoTxt(ms){ var s = Math.round(ms/1000); if (s < 60) return s + 's'; if (s < 3600) return Math.floor(s/60) + 'min ' + (s%60) + 's'; return Math.floor(s/3600) + 'h ' + Math.floor((s%3600)/60) + 'min'; }
  function renderNow(){
    fetch('/api/now' + viewQuery()).then(function(r){ return r.json(); }).then(function(d){
      var box = document.getElementById('now-panel');
      var itens = d.items || [];
      document.getElementById('now-count').textContent = itens.length ? '(' + itens.length + ')' : '';
      if (!itens.length) {
        box.innerHTML = '<div class="empty">nenhum trabalho real em andamento. Abra uma sessão do chat num repositório com <code>.harness/</code> ou rode <code>ai build …</code>.</div>';
        return;
      }
      box.innerHTML = '';
      itens.forEach(function(it){
        var card = el('div', 'now-item' + (it.phase === 'error' ? ' error' : ''));
        card.setAttribute('role', 'button'); card.tabIndex = 0;
        card.innerHTML =
          '<div class="top"><b>' + esc(it.persona) + (it.source !== 'real' ? '<span class="sim-badge">' + (it.source === 'test' ? 'teste' : 'simulação') + '</span>' : '') + '</b>' +
          '<span class="phase ' + esc(it.phase) + '">' + esc(it.phase) + '</span></div>' +
          '<div class="row">projeto <b>' + esc(it.project || '—') + '</b> · provedor <b>' + esc(it.provider || '—') + '</b></div>' +
          '<div class="row">demanda <b>' + esc(it.traceId) + '</b> · etapa <b>' + esc(it.stage) + '</b>' +
            (it.stageOrigin ? ' <span class="origin">' + esc(it.stageOrigin) + (it.stageWhy ? ' · ' + esc(it.stageWhy) : '') + '</span>' : '') + '</div>' +
          '<div class="row">modelo <b>' + esc(it.model || '—') + '</b> · ferramenta <b>' + esc(it.tool || '—') + '</b>' +
            (it.shellClass ? ' <span class="origin">' + esc(it.shellClass) + '</span>' : '') + '</div>' +
          '<div class="row">há <b>' + tempoTxt(it.elapsedMs) + '</b> nesta tarefa</div>' +
          (it.semDelegacao ? '<div class="why">⚠ executado pelo chat, sem delegação a agente de etapa</div>' : '') +
          (it.error ? '<div class="why">✗ ' + esc(it.error) + '</div>' : '');
        var abrir = function(){ openFocus(it.agentId); };
        card.addEventListener('click', abrir);
        card.addEventListener('keydown', function(ev){ if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); abrir(); } });
        box.appendChild(card);
      });
    }).catch(function(){});
  }
  window.__focusAgent = openFocus;

  function push(e){
    if (!e || !e.agentId) return;
    // MON-005: agente meta (flow@/stage@) não entra como "agente" no palco.
    if (isMetaAgent(e.agentId)) flowMeta[e.agentId] = true;
    byId[e.agentId] = e;
    // Encerrado: done/error marca o instante para a poda; qualquer fase viva limpa.
    if (isTerminal(e.phase)) { if (!closedAt[e.agentId]) closedAt[e.agentId] = Date.now(); }
    else delete closedAt[e.agentId];
    eventos++;
    if (e.metrics && typeof e.metrics.credits === 'number') creditos += e.metrics.credits;
    // MON-004: transição de etapa alimenta a timeline da feature.
    if (e.stage) flowStep(e.traceId || 'chat', e);
    var feed = document.getElementById('feed');
    if (eventos === 1) feed.textContent = '';
    var item = el('div','ev');
    var dot = el('i'); dot.style.background = PHASE_COLORS[e.phase] || '#5eead4';
    var txt = el('span');
    txt.appendChild(el('b', null, e.persona || e.agentId));
    txt.appendChild(document.createTextNode(' · ' + (e.phase || '') + (e.error ? ' · ✗ ' + e.error : '')));
    item.appendChild(dot); item.appendChild(txt);
    feed.insertBefore(item, feed.firstChild);
    while (feed.children.length > 14) feed.removeChild(feed.lastChild);
    document.getElementById('feed-count').textContent = '(' + eventos + ')';
    render();
    if (passFilter(e)) emitOffice('event', e);
    agendarNow();
  }
  var nowTimer = null;
  function agendarNow(){ if (nowTimer) return; nowTimer = setTimeout(function(){ nowTimer = null; renderNow(); }, 400); }

  function setLive(txt, mode){ var p=document.getElementById('live'); var t=document.getElementById('live-txt');
    t.textContent = txt; p.className = 'pill' + (mode ? ' ' + mode : ''); }

  var btn3d = document.getElementById('view-3d');
  var btnTech = document.getElementById('view-technical');
  function setView(mode, persist){
    var is3d = mode !== 'technical';
    document.body.classList.toggle('view-3d', is3d);
    if (btn3d) btn3d.classList.toggle('active', is3d);
    if (btnTech) btnTech.classList.toggle('active', !is3d);
    if (persist) { try { localStorage.setItem('harness.view', is3d ? 'office' : 'technical'); } catch(e){} }
    if (is3d) emitOffice('resize', null);
  }
  window.__setCampusView = setView;
  if (btn3d) btn3d.addEventListener('click', function(){ setView('office', true); });
  if (btnTech) btnTech.addEventListener('click', function(){ setView('technical', true); });

  // ── demo: sessao simulada no cliente (0 credito) — o palco nunca fica vazio ──
  var demoRunning = false;
  function fltSimEl(){ return document.getElementById('flt-simulated'); }
  function runDemo(){
    if (demoRunning) return; demoRunning = true;
    document.getElementById('btn-demo').classList.add('active');
    setLive('demo', 'demo');
    var TRACE = 'DEMO-' + String(Date.now()).slice(-4);
    var prim = 'developer@' + TRACE + '.audit';
    function E(o){ return Object.assign({ v:1, traceId: TRACE, at: new Date().toISOString(), source: 'simulated' }, o); }
    if (!filters.includeSimulated && fltSimEl()) { fltSimEl().checked = true; filters.includeSimulated = true; }
    var rev = 'code-reviewer@'+TRACE+'.audit', sec = 'security-auditor@'+TRACE+'.audit',
        arc = 'architecture-reviewer@'+TRACE+'.audit', qa = 'test-engineer@'+TRACE+'.audit';
    var steps = [
      function(){ push(E({ agentId: prim, parentId:null, squad:'audit', persona:'developer', phase:'waiting', model:'demo' })); },
      function(){ push(E({ agentId: prim, parentId:null, squad:'audit', persona:'developer', phase:'thinking', model:'demo' })); },
      function(){ push(E({ agentId: rev, parentId:prim, squad:'audit', persona:'code-reviewer', phase:'reading', model:'demo-a', handoff:{from:prim,to:rev,reason:'fan-out'} })); },
      function(){ push(E({ agentId: sec, parentId:prim, squad:'audit', persona:'security-auditor', phase:'writing', model:'demo-b', handoff:{from:prim,to:sec,reason:'fan-out'} })); },
      function(){ push(E({ agentId: arc, parentId:prim, squad:'audit', persona:'architecture-reviewer', phase:'reviewing', model:'demo-c', handoff:{from:prim,to:arc,reason:'fan-out'} })); },
      function(){ push(E({ agentId: qa, parentId:prim, squad:'audit', persona:'test-engineer', phase:'testing', model:'demo-d', handoff:{from:prim,to:qa,reason:'fan-out'} })); },
      function(){ push(E({ agentId: rev, parentId:prim, squad:'audit', persona:'code-reviewer', phase:'done', model:'demo-a', ok:true, durationMs:1234 })); },
      function(){ push(E({ agentId: qa, parentId:prim, squad:'audit', persona:'test-engineer', phase:'error', model:'demo-d', ok:false, error:'falha simulada do especialista (demo)', durationMs:1234 })); },
      function(){ push(E({ agentId: sec, parentId:prim, squad:'audit', persona:'security-auditor', phase:'done', model:'demo-b', ok:true, durationMs:1500 })); },
      function(){ push(E({ agentId: arc, parentId:prim, squad:'audit', persona:'architecture-reviewer', phase:'done', model:'demo-c', ok:true, durationMs:1600 })); },
      function(){ push(E({ agentId: prim, parentId:null, squad:'audit', persona:'developer', phase:'done', model:'demo', ok:true, durationMs:4321, metrics:{credits:0,tokensIn:300,tokensOut:200,requests:1} })); }
    ];
    var i = 0;
    (function next(){
      if (i >= steps.length) { demoRunning = false; document.getElementById('btn-demo').classList.remove('active'); return; }
      steps[i++]();
      setTimeout(next, 650);
    })();
  }
  document.getElementById('btn-demo').addEventListener('click', runDemo);

  var es = null;
  var projetoAtual = ''; // MON-006: filtro por projeto ('' = todos)
  function conectarSSE(){
    try { es = new EventSource('/events' + viewQuery()); } catch(e){ return iniciarFallback(); }
    es.onopen = function(){ if (!demoRunning) setLive('ao vivo (SSE)'); };
    es.onmessage = function(ev){ try { push(JSON.parse(ev.data)); } catch(e){} };
    es.onerror = function(){ setLive('SSE caiu — polling', 'fallback'); try { es.close(); } catch(e){} iniciarFallback(); };
  }
  // MON-006: aplica o filtro de projeto — recarrega o replay e reconecta o SSE.
  function aplicarProjeto(p){
    projetoAtual = p || '';
    try { if (es) { es.close(); es = null; } } catch(e){}
    byId = {}; closedAt = {}; flowMeta = {}; flowByTrace = {}; flowLastTrace = '';
    emitOffice('clear', null);
    var url = '/api/events' + viewQuery();
    fetch(url).then(function(r){ return r.json(); }).then(function(d){
      (d.events||[]).forEach(function(e){ if (e && e.agentId) {
        if (isMetaAgent(e.agentId)) flowMeta[e.agentId] = true;
        byId[e.agentId] = e;
        if (isTerminal(e.phase)) { if (!closedAt[e.agentId]) closedAt[e.agentId] = Date.parse(e.at) || Date.now(); }
        else delete closedAt[e.agentId];
        if (e.stage) flowStep(e.traceId || 'chat', e);
        if (passFilter(e)) emitOffice('event', e);
      } });
      render(); renderNow(); recarregarProjetos();
    }).catch(function(){});
    conectarSSE();
  }
  var fallbackTimer = null;
  function iniciarFallback(){
    if (fallbackTimer) return;
    setLive('polling de /api/traces', 'fallback');
    var FALLBACK_DAYS = 7;
    var TERMINAL_TASK = { 'qa-passed': 1, 'qa-failed': 1, 'error': 1, 'coded': 1 };
    function squadDoTask(t){
      // Antes: squad = t.id → cada ticket antigo virava uma "sala" no palco.
      // Agora: usa o squad real (readiness/api → qa; o resto → code).
      return /^(readiness|api|e2e)/.test(t.id || '') ? 'qa' : 'code';
    }
    var fetchOnce = function(){
      fetch('/api/traces').then(function(r){ return r.json(); }).then(function(d){
        var agora = Date.now();
        (d.tasks||[]).forEach(function(t){
          // MON-005: ticket antigo/encerrado não polula o palco.
          if (TERMINAL_TASK[t.status]) return;
          var ult = Date.parse(t.updatedAt || t.createdAt || '');
          if (isFinite(ult) && agora - ult > FALLBACK_DAYS * 86400000) return;
          (t.executionTrace||[]).forEach(function(tr){
            push({ agentId: (tr.agentId||tr.activePersona||'task') + '@' + t.id, persona: tr.activePersona,
                   squad: squadDoTask(t), phase: tr.status === 'success' ? 'done' : (tr.status === 'error' ? 'error' : 'thinking'),
                   model: tr.model, at: tr.timestamp, traceId: t.id });
          });
        });
      }).catch(function(){});
    };
    fetchOnce(); fallbackTimer = setInterval(fetchOnce, 3000);
  }

  setInterval(function(){ document.getElementById('clock').textContent = new Date().toLocaleTimeString('pt-BR'); }, 1000);
  // Re-render periódico: a idade do último evento ("stale") muda com o tempo,
  // mesmo sem novos eventos chegando pelo SSE. Aproveita para podar done/error
  // expirados (MON-005) e atualizar os contadores de ativos/encerrados.
  function atualizarContadores(){
    var ativos = activeAgents();
    var enc = Object.keys(closedAt).length;
    var a = document.getElementById('hud-ativos-min'); if (a) a.textContent = 'ativos: ' + ativos;
    var e2 = document.getElementById('hud-encerrados'); if (e2) e2.textContent = 'encerrados: ' + enc;
  }
  setInterval(function(){
    pruneExpired(); render(); atualizarContadores();
    if (window.__officeSync) { try { window.__officeSync(); } catch(e){} }
  }, 5000);
  // MON-005: filtros do palco (só ativos / janela de tempo). Re-render imediato.
  var fltActive = document.getElementById('flt-only-active');
  if (fltActive) fltActive.addEventListener('change', function(){ filters.onlyActive = !!fltActive.checked; render(); });
  var fltWindow = document.getElementById('flt-window');
  if (fltWindow) fltWindow.addEventListener('change', function(){ filters.windowMin = Number(fltWindow.value) || 0; aplicarProjeto(projetoAtual); });
  var fltSim = document.getElementById('flt-simulated');
  if (fltSim) fltSim.addEventListener('change', function(){ filters.includeSimulated = !!fltSim.checked; aplicarProjeto(projetoAtual); });
  // MON-006: filtro por PROJETO (o log é central e mistura projetos).
  var fltProject = document.getElementById('flt-project');
  if (fltProject) fltProject.addEventListener('change', function(){ aplicarProjeto(fltProject.value); });
  // MON-008: só projetos com evento visível (pasta temporária some sem "Mostrar simulação").
  function recarregarProjetos(){
    if (!fltProject) return;
    fetch('/api/projects' + (filters.includeSimulated ? '?include=simulated' : '')).then(function(r){ return r.json(); }).then(function(d){
      var atual = fltProject.value;
      fltProject.innerHTML = '<option value="">todos</option>';
      (d.projects||[]).forEach(function(p){
        var o = document.createElement('option'); o.value = p; o.textContent = p; fltProject.appendChild(o);
      });
      fltProject.value = atual;
    }).catch(function(){});
  }

  document.getElementById('btn-tour').addEventListener('click', function(){ emitOffice('tour', null); });
  document.getElementById('btn-reset').addEventListener('click', function(){ emitOffice('reset', null); });

  var qs = new URLSearchParams(location.search);
  var saved = null; try { saved = localStorage.getItem('harness.view'); } catch(e){}
  setView(qs.get('view') === 'technical' ? 'technical' : (qs.get('view') === 'office' ? 'office' : (saved || 'office')), false);
  if (qs.get('demo') === '1') setTimeout(runDemo, 600);
  if (qs.get('sim') === '1' && fltSim) { fltSim.checked = true; filters.includeSimulated = true; }
  aplicarProjeto('');
  setInterval(renderNow, 5000);
})();
</script>
<script type="module">
// MON-003 — Harness HQ: escritorio 3D (Three.js puro via importmap; sem bundler/dependencia).
// Fallback: qualquer falha (CDN, WebGL, canvas) poe a classe no-webgl no body e a visao tecnica (#rooms) fica.
(function(){
  var canvas = document.getElementById('office');
  var tip = document.getElementById('office-tip');
  var campus = window.__campus;
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function fail(){ document.body.classList.add('no-webgl'); }
  if (!canvas || !campus || typeof WebGLRenderingContext === 'undefined') { fail(); return; }
  Promise.all([
    import('three'),
    import('three/addons/controls/OrbitControls.js'),
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/environments/RoomEnvironment.js')
  ]).then(function(mods){
    try { initOffice(mods[0], mods[1].OrbitControls, mods[2].GLTFLoader, mods[3].RoomEnvironment); } catch (e) { fail(); }
  }).catch(function(){ fail(); });

  function initOffice(THREE, OrbitControls, GLTFLoader, RoomEnvironment){
    // MON-013: cena detalhada — GLTF CC0, sombra, ambiente, piso com textura.
    var scene = new THREE.Scene();
    // MON-011: paleta clara low-poly e camera isometrica (o escritorio 'de jogo').
    scene.background = new THREE.Color(0xdcecff);
    scene.fog = new THREE.Fog(0xdcecff, 90, 190);
    var camSize = 34;
    var camera = new THREE.OrthographicCamera(-camSize, camSize, camSize, -camSize, 0.1, 400);
    var HOME = new THREE.Vector3(30, 34, 30); // isometrico: 45 graus, olhando o centro
    camera.position.copy(HOME); camera.lookAt(0, 0, 0);

    var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    // MON-013: oclusao de ambiente (SSAO) opcional — so sem reduced-motion e com WebGL2
    var composer = null;
    function ligarSSAO(){
      // MON-013: SSAO desligado por padrao (EffectComposer altera a exposicao clara);
      // o alvo liga opt-in com window.__officeSSAO = true (ver docs/hooks-de-sessao.md).
      if (reduced || !renderer.capabilities.isWebGL2 || !window.__officeSSAO) return;
      Promise.all([
        import('three/addons/postprocessing/EffectComposer.js'),
        import('three/addons/postprocessing/RenderPass.js'),
        import('three/addons/postprocessing/SSAOPass.js'),
        import('three/addons/postprocessing/OutputPass.js')
      ]).then(function(m){
        try {
          var comp = new m[0].EffectComposer(renderer);
          comp.addPass(new m[1].RenderPass(scene, camera));
          var ssao = new m[2].SSAOPass(scene, camera, 1024, 1024); ssao.kernelRadius = 8; ssao.minDistance = 0.002; ssao.maxDistance = 0.08;
          comp.addPass(ssao); comp.addPass(new m[3].OutputPass());
          composer = comp;
        } catch (e) { composer = null; }
      }).catch(function(){ composer = null; });
    }
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;

    var controls = new OrbitControls(camera, canvas);
    controls.target.set(0, 0, 0);
    controls.enableDamping = !reduced; controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2.2; controls.minDistance = 9; controls.maxDistance = 62;

    // MON-011: luz suave de dia (hemisferio ceu/piso + key quente + fill)
    scene.add(new THREE.HemisphereLight(0xffffff, 0xbfd4ee, 1.15));
    var key = new THREE.DirectionalLight(0xfff4e0, 1.6); key.position.set(24, 40, 18); key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024); key.shadow.camera.left = -40; key.shadow.camera.right = 40;
    key.shadow.camera.top = 40; key.shadow.camera.bottom = -40; key.shadow.bias = -0.0008;
    key.shadow.radius = 3; scene.add(key);
    var fill = new THREE.DirectionalLight(0xbfe6ff, 0.5); fill.position.set(-20, 16, -18); scene.add(fill);

    // MON-013: ambiente de imagem (RoomEnvironment) — reflexo/difusa realistas sem HDRI
    try {
      var pmrem = new THREE.PMREMGenerator(renderer);
      scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environmentIntensity = 0.55; pmrem.dispose();
    } catch (e) { /* ambiente opcional */ }

    // MON-013: piso com textura (madeira clara gerada em canvas) + plataforma com espessura
    function woodTexture(){
      var c = document.createElement('canvas'); c.width = 256; c.height = 256;
      var g = c.getContext('2d');
      g.fillStyle = '#e9dcc3'; g.fillRect(0, 0, 256, 256);
      for (var i = 0; i < 16; i++) {
        g.fillStyle = i % 2 ? 'rgba(160,130,90,.10)' : 'rgba(255,255,255,.08)';
        g.fillRect(0, i * 16, 256, 16);
      }
      for (var j = 0; j < 24; j++) {
        g.strokeStyle = 'rgba(120,95,60,.18)'; g.beginPath();
        var y = 8 + j * 11 + (j % 3) * 2; g.moveTo(0, y); g.lineTo(256, y + (j % 5 - 2)); g.stroke();
      }
      var t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(14, 14);
      t.anisotropy = 4; t.colorSpace = THREE.SRGBColorSpace; return t;
    }
    var floor = new THREE.Mesh(new THREE.PlaneGeometry(140, 140),
      new THREE.MeshStandardMaterial({ color: 0xf2eee6, roughness: 0.95, metalness: 0.0 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
    // laje do escritorio (plataforma com espessura) + piso de madeira clara
    var slabMat = new THREE.MeshStandardMaterial({ color: 0xcbbfa9, roughness: 0.9 });
    var slab = new THREE.Mesh(new THREE.BoxGeometry(62, 0.5, 62), slabMat); slab.position.y = -0.26; slab.receiveShadow = true; scene.add(slab);
    var grid = new THREE.Mesh(new THREE.PlaneGeometry(60, 60),
      new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.9 }));
    grid.rotation.x = -Math.PI / 2; grid.position.y = 0.005; grid.receiveShadow = true; scene.add(grid);

    // MON-013: modelos GLTF CC0 (vendor/models) — tabela por papel; fallback = primitiva
    var MODEL_FILES = {
      desk: 'metal_office_desk/metal_office_desk_1k.gltf',
      lamp: 'desk_lamp_arm_01/desk_lamp_arm_01_1k.gltf',
      laptop: 'classic_laptop/classic_laptop_1k.gltf',
      shelf: 'Shelf_01/Shelf_01_1k.gltf',
      sofa: 'Sofa_01/Sofa_01_1k.gltf',
      armchair: 'ArmChair_01/ArmChair_01_1k.gltf',
      officechair: 'modern_arm_chair_01/modern_arm_chair_01_1k.gltf',
      plant: 'potted_plant_02/potted_plant_02_1k.gltf',
      plant2: 'potted_plant_04/potted_plant_04_1k.gltf',
      notepads: 'office_notepads/office_notepads_1k.gltf',
      clock: 'wall_clock/wall_clock_1k.gltf',
      coffee: 'CoffeeCart_01/CoffeeCart_01_1k.gltf',
      table: 'WoodenTable_01/WoodenTable_01_1k.gltf',
      cabinet: 'drawer_cabinet/drawer_cabinet_1k.gltf'
    };
    var gltfLoader = new GLTFLoader();
    var models = {}; // papel → Promise<template Object3D>
    function loadModel(role){
      if (!models[role]) {
        models[role] = new Promise(function(resolve){
          gltfLoader.load('/vendor/models/' + MODEL_FILES[role], function(g){ resolve(g.scene); }, undefined, function(){ resolve(null); });
        });
      }
      return models[role];
    }
    // clone com sombra e escala para caber no slot
    function placeModel(role, parent, x, y, z, size, rotY){
      loadModel(role).then(function(src){
        if (!src) return;
        var c = THREE.SkeletonUtils ? THREE.SkeletonUtils.clone(src) : src.clone(true);
        c.traverse(function(o){ if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
        var box = new THREE.Box3().setFromObject(c); var sz = box.getSize(new THREE.Vector3());
        var maior = Math.max(sz.x, sz.y, sz.z) || 1;
        var k = size / maior; c.scale.setScalar(k);
        c.position.set(x, y, z); if (rotY) c.rotation.y = rotY;
        parent.add(c);
      });
    }

    // estrelas/particulas de fundo
    var starsGeo = new THREE.BufferGeometry();
    var starN = 420, starPos = new Float32Array(starN * 3);
    for (var si = 0; si < starN; si++) {
      starPos[si*3] = (Math.random() - 0.5) * 180;
      starPos[si*3+1] = 8 + Math.random() * 60;
      starPos[si*3+2] = (Math.random() - 0.5) * 180 - 20;
    }
    starsGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    // MON-011: sem estrelas (escritorio de dia); o fundo e o ceu claro.

    // ── salas tematicas (5 fixas + dinamicas) ──────────────────────────────
    var ROOM_COLS = 3, roomSize = 15;
    var ROOM_STYLE = {
      // MON-011: paleta clara low-poly (piso colorido suave, accent alegre)
      spec:   { accent: 0x9b7bff, floor: 0xe6e0ff, prop: 'board' },
      plan:   { accent: 0xf5b04a, floor: 0xfff0d8, prop: 'blueprint' },
      code:   { accent: 0x34d1c0, floor: 0xdff8f4, prop: 'monitors' },
      qa:     { accent: 0x5fd08a, floor: 0xe2f8e8, prop: 'bench' },
      audit:  { accent: 0xf47a8f, floor: 0xffe1e6, prop: 'laudo' },
      review: { accent: 0xf5d34a, floor: 0xfff7d8, prop: 'monitors' },
      ship:   { accent: 0x2fbf8e, floor: 0xdcf5ec, prop: 'board' },
      chat:   { accent: 0x4aa8f0, floor: 0xddeeff, prop: 'desk' },
    };
    var rooms = {};
    function styleFor(squad){ return ROOM_STYLE[squad] || { accent: 0x7dd3fc, floor: 0x101828, prop: 'desk' }; }

    function labelSprite(text, color, x, y, z, scale){
      var c = document.createElement('canvas'); c.width = 512; c.height = 96;
      var g = c.getContext('2d');
      g.font = '700 52px ui-sans-serif, system-ui, sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      var cc = typeof color === 'number' ? color : 0x1e293b;
      var r0 = (cc >> 16) & 255, g0 = (cc >> 8) & 255, b0 = cc & 255;
      r0 = Math.round(r0 * 0.45); g0 = Math.round(g0 * 0.45); b0 = Math.round(b0 * 0.45);
      g.fillStyle = 'rgb(' + r0 + ',' + g0 + ',' + b0 + ')';
      g.shadowColor = 'rgba(255,255,255,.85)'; g.shadowBlur = 8;
      g.fillText(String(text).toUpperCase(), 256, 50);
      var tex = new THREE.CanvasTexture(c); tex.anisotropy = 4;
      var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
      sp.scale.set(scale || 6.5, (scale || 6.5) * 0.1875, 1);
      sp.position.set(x, y, z);
      scene.add(sp);
      return sp;
    }

    function addWalls(g, x, z, accent){
      var wallMat = new THREE.MeshStandardMaterial({ color: 0xf3f6fb, roughness: 0.9, metalness: 0.0 });
      var back = new THREE.Mesh(new THREE.BoxGeometry(roomSize - 0.6, 1.9, 0.18), wallMat);
      back.position.set(x, 0.95, z - roomSize/2 + 0.35); g.add(back);
      var left = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.9, roomSize - 0.6), wallMat);
      left.position.set(x - roomSize/2 + 0.35, 0.95, z); g.add(left);
      var strip = new THREE.Mesh(new THREE.BoxGeometry(roomSize - 0.9, 0.07, 0.07), new THREE.MeshBasicMaterial({ color: accent }));
      strip.position.set(x, 1.82, z - roomSize/2 + 0.5); g.add(strip);
      var win = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.0), new THREE.MeshBasicMaterial({ color: 0xbfe3ff, transparent: true, opacity: 0.9 }));
      win.position.set(x + roomSize/2 - 3.2, 1.05, z - roomSize/2 + 0.46); g.add(win);
      var frame = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(3.2, 1.0, 0.02)), new THREE.LineBasicMaterial({ color: accent }));
      frame.position.copy(win.position); g.add(frame);
    }

    function addDesks(g, x, z, accent){
      var desks = [], metal = new THREE.MeshStandardMaterial({ color: 0x1a2540, roughness: 0.75, metalness: 0.2 });
      var top = new THREE.MeshStandardMaterial({ color: 0x233252, roughness: 0.7 });
      for (var i = 0; i < 5; i++) {
        var dx = x + (i - 2) * 2.0, dz = z + 3.0;
        var desk = new THREE.Group();
        var slab = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.12, 0.9), top); slab.position.y = 0.72; desk.add(slab);
        var legL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.72, 0.08), metal); legL.position.set(-0.62, 0.36, 0); desk.add(legL);
        var legR = legL.clone(); legR.position.x = 0.62; desk.add(legR);
        var mon = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.4, 0.06),
          new THREE.MeshStandardMaterial({ color: 0x0b1220, emissive: accent, emissiveIntensity: 0.5 }));
        mon.position.set(0, 1.0, -0.28); desk.add(mon);
        var kbd = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.03, 0.2),
          new THREE.MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: 0.4 }));
        kbd.position.set(0, 0.79, 0.18); desk.add(kbd);
        var chair = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 0.1, 12), metal); chair.position.set(0, 0.42, 0.85); desk.add(chair);
        var backRest = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.08), metal); backRest.position.set(0, 0.72, 1.15); desk.add(backRest);
        // MON-013: GLTF CC0 sobre a mesa (notebook, luminaria, papéis) e cadeira de escritorio;
        // a primitiva fica como fallback se o GLTF faltar.
        placeModel('laptop', desk, 0.05, 0.78, -0.05, 0.8, -0.2);
        if (i % 2 === 0) placeModel('lamp', desk, -0.5, 0.78, -0.2, 0.9, 0.3);
        if (i === 1) placeModel('notepads', desk, 0.35, 0.78, 0.2, 0.45, 0.4);
        placeModel('officechair', desk, 0, 0, 1.0, 1.2, Math.PI);
        desk.position.set(dx, 0, dz); g.add(desk);
        desks.push({ x: dx, z: dz + 0.9, monitor: mon, keyboard: kbd, lamp: mon });
      }
      return desks;
    }

    function addProp(g, x, z, prop, accent){
      // MON-013: moveria do GLTF CC0 no canto da sala (estante, sofa, mesa, copa, planta, relogio)
      var glif = { board: 'shelf', blueprint: 'table', monitors: 'shelf', bench: 'table', laudo: 'sofa', desk: 'coffee' }[prop] || 'shelf';
      placeModel(glif, g, x - roomSize/2 + 2.4, 0, z - roomSize/2 + 2.6, 4.2, 0.5);
      placeModel('plant', g, x + roomSize/2 - 1.2, 0, z + roomSize/2 - 1.2, 2.2, 0);
      if (prop === 'laudo') placeModel('armchair', g, x + 1.6, 0, z - roomSize/2 + 3.6, 2.0, 0.2);
      if (prop === 'desk') placeModel('clock', g, x + roomSize/2 - 2.4, 1.6, z - roomSize/2 + 0.6, 1.1, 0);
      var mat = new THREE.MeshStandardMaterial({ color: 0x18233c, roughness: 0.8 });
      var glow = new THREE.MeshBasicMaterial({ color: accent });
      if (prop === 'board') {
        var b = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.4, 0.08), mat); b.position.set(x, 1.25, z - roomSize/2 + 0.5); g.add(b);
        for (var i = 0; i < 6; i++) {
          var p = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.28), new THREE.MeshBasicMaterial({ color: [0xf0b35c,0xa78bfa,0x5eead4][i%3] }));
          p.position.set(x - 1.2 + i * 0.48, 1.3 + (i%2 ? 0.25 : -0.15), z - roomSize/2 + 0.56); g.add(p);
        }
      } else if (prop === 'blueprint') {
        var t = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.1, 1.3), mat); t.position.set(x, 0.75, z - 1.6); g.add(t);
        var sheet = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 0.9), new THREE.MeshBasicMaterial({ color: 0x1e3a5f, transparent: true, opacity: 0.8 }));
        sheet.rotation.x = -Math.PI/2; sheet.position.set(x, 0.81, z - 1.6); g.add(sheet);
        var lens = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.05, 8, 20), glow); lens.position.set(x + 0.6, 0.9, z - 1.6); g.add(lens);
      } else if (prop === 'monitors') {
        for (var m = 0; m < 3; m++) {
          var scr = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.66, 0.06),
            new THREE.MeshStandardMaterial({ color: 0x0b1220, emissive: accent, emissiveIntensity: 0.55 }));
          scr.position.set(x - 1.4 + m * 1.4, 1.45, z - roomSize/2 + 0.5); g.add(scr);
        }
      } else if (prop === 'bench') {
        var bench = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.1, 1.0), mat); bench.position.set(x, 0.8, z - 1.8); g.add(bench);
        for (var q = 0; q < 3; q++) {
          var d = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.45, 0.05), new THREE.MeshBasicMaterial({ color: q === 1 ? 0xfb7185 : 0x86efac }));
          d.position.set(x - 0.9 + q * 0.9, 1.1, z - 1.8); g.add(d);
        }
      } else if (prop === 'laudo') {
        var pan = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.6, 0.08), mat); pan.position.set(x, 1.5, z - roomSize/2 + 0.5); g.add(pan);
        for (var l = 0; l < 4; l++) {
          var line = new THREE.Mesh(new THREE.PlaneGeometry(2.0 - l * 0.25, 0.08), new THREE.MeshBasicMaterial({ color: accent }));
          line.position.set(x - l * 0.1, 1.95 - l * 0.33, z - roomSize/2 + 0.56); g.add(line);
        }
      } else {
        var d2 = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.1, 1.1), mat); d2.position.set(x, 0.75, z - 1.8); g.add(d2);
      }
      var pot = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.16, 0.4, 10), mat);
      pot.position.set(x + roomSize/2 - 1.2, 0.2, z + roomSize/2 - 1.2); g.add(pot);
      var leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 0), new THREE.MeshStandardMaterial({ color: 0x1f6f4a, roughness: 0.9 }));
      leaf.position.set(x + roomSize/2 - 1.2, 0.85, z + roomSize/2 - 1.2); g.add(leaf);
    }

    function addRoom(squad){
      var idx = Object.keys(rooms).length;
      var col = idx % ROOM_COLS, row = Math.floor(idx / ROOM_COLS);
      var x = (col - (ROOM_COLS - 1) / 2) * roomSize;
      var z = (row - 0.5) * roomSize;
      var st = styleFor(squad);
      var g = new THREE.Group();
      var pad = new THREE.Mesh(new THREE.PlaneGeometry(roomSize - 0.9, roomSize - 0.9),
        new THREE.MeshStandardMaterial({ color: st.floor, roughness: 0.95, transparent: true, opacity: 0.85 }));
      pad.rotation.x = -Math.PI / 2; pad.position.set(x, 0.012, z); g.add(pad);
      var edge = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(roomSize - 0.9, 0.02, roomSize - 0.9)),
        new THREE.LineBasicMaterial({ color: st.accent, transparent: true, opacity: 0.55 }));
      edge.position.set(x, 0.03, z); g.add(edge);
      addWalls(g, x, z, st.accent);
      var desks = addDesks(g, x, z, st.accent);
      addProp(g, x, z, st.prop, st.accent);
      scene.add(g);
      // MON-008 CA-6: o rótulo fica DENTRO da própria sala, entre o quadro e as
      // mesas (antes flutuava na parede do fundo e, em perspectiva, caía na sala
      // de trás; na borda da frente a parede da sala seguinte o encobria).
      var label = labelSprite(squad, st.accent, x, 2.7, z + 0.9, 7.5);
      rooms[squad] = { x: x, z: z, group: g, desks: desks, accent: st.accent, col: col, row: row, pad: pad, edge: edge, label: label, floor: st.floor };
      return rooms[squad];
    }
    campus.getSquads().forEach(addRoom);
    // MON-008 CA-6: destaque da sala sob o mouse (piso + borda + rótulo).
    var salaDestacada = null;
    function destacarSala(squad){
      if (salaDestacada === squad) return;
      if (salaDestacada && rooms[salaDestacada]) {
        var r0 = rooms[salaDestacada];
        r0.pad.material.color.setHex(r0.floor); r0.edge.material.opacity = 0.55; r0.label.scale.multiplyScalar(1 / 1.15);
      }
      salaDestacada = squad && rooms[squad] ? squad : null;
      if (salaDestacada) {
        var r1 = rooms[salaDestacada];
        r1.pad.material.color.setHex(r1.accent).multiplyScalar(0.28); r1.edge.material.opacity = 1; r1.label.scale.multiplyScalar(1.15);
      }
      if (reduced) renderOnce();
    }
    window.__office = { rooms: function(){ return Object.keys(rooms).map(function(k){ var r = rooms[k]; return { squad: k, x: r.x, z: r.z, size: roomSize, labelX: r.label.position.x, labelZ: r.label.position.z }; }); },
                        highlighted: function(){ return salaDestacada; }, highlight: destacarSala,
                        agents: function(){ return Object.keys(agents).map(function(k){ var a = agents[k]; return { id: k, phase: a.phase, x: a.group.position.x, y: a.group.position.y, z: a.group.position.z, vis: a.group.visible, scale: a.group.scale.x, children: a.group.children.length }; }); } };
    function ensureRoom(squad){ if (!rooms[squad]) addRoom(squad); return rooms[squad]; }

    // ── personagens: avatar low-poly com acessorio por persona ─────────────
    var agents = {}, deskUse = {}, MAX_ANIMATED = 60, agentsCreated = 0;
    var PHASE_COLOR = {
      thinking: 0x7dd3fc, reading: 0x7dd3fc, writing: 0x86efac, testing: 0x86efac,
      reviewing: 0xfde68a, reporting: 0xfde68a, waiting: 0xcbd5e1,
      done: 0xbbf7d0, error: 0xfda4af, idle: 0x475569
    };
    var PERSONA_COLOR = {
      developer: 0x5eead4, 'code-reviewer': 0xf0b35c, 'security-auditor': 0xfb7185,
      'test-engineer': 0x86efac, 'architecture-reviewer': 0xa78bfa, 'project-manager': 0x38bdf8,
      techlead: 0xfde68a, 'ui-ux-designer': 0xf472b6, 'estimation-analyst': 0x94a3b8,
      'risk-analyst': 0xfb923c, 'context-gatherer': 0x60a5fa, 'web-performance-auditor': 0x2dd4bf
    };
    function personaColor(persona){
      if (PERSONA_COLOR[persona] !== undefined) return new THREE.Color(PERSONA_COLOR[persona]);
      var h = 0; String(persona || 'agente').split('').forEach(function(c){ h = (h * 31 + c.charCodeAt(0)) >>> 0; });
      return new THREE.Color().setHSL((h % 360) / 360, 0.6, 0.58);
    }
    function agentColor(persona){ return personaColor(persona).getHex(); }

    function addAccessory(persona, group, accentMat){
      var dark = new THREE.MeshStandardMaterial({ color: 0x0b1220, roughness: 0.7 });
      if (persona === 'code-reviewer') {
        var ring = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.035, 8, 18), accentMat);
        ring.position.set(0.38, 1.15, 0.28); ring.rotation.z = -0.5; group.add(ring);
        var handle = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.26, 6), dark);
        handle.position.set(0.52, 0.98, 0.3); handle.rotation.z = -0.9; group.add(handle);
      } else if (persona === 'security-auditor') {
        var shield = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.05, 6), accentMat);
        shield.rotation.x = Math.PI/2; shield.position.set(-0.42, 1.0, 0.12); group.add(shield);
      } else if (persona === 'test-engineer') {
        var flask = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.3, 10), accentMat);
        flask.position.set(0.4, 1.0, 0.2); group.add(flask);
      } else if (persona === 'architecture-reviewer' || persona === 'project-manager') {
        var board = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.3, 0.04), accentMat);
        board.position.set(0.42, 1.1, 0.22); board.rotation.z = -0.25; group.add(board);
      } else if (persona === 'techlead') {
        var halo = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.03, 6, 20), accentMat);
        halo.rotation.x = Math.PI/2; halo.position.set(0, 1.72, 0); group.add(halo);
      } else if (persona === 'ui-ux-designer') {
        var pal = new THREE.Mesh(new THREE.CircleGeometry(0.18, 12), accentMat);
        pal.position.set(0.4, 1.08, 0.22); group.add(pal);
      } else {
        var badge = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, 0.03), accentMat);
        badge.position.set(0, 1.12, 0.3); group.add(badge);
      }
    }

    function textSprite(text, color, w, h){
      var c = document.createElement('canvas'); c.width = 512; c.height = 96;
      var g = c.getContext('2d');
      g.font = '600 44px ui-sans-serif, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = color || '#e8eefb';
      g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 8;
      g.fillText(String(text).slice(0, 26), 256, 50);
      var tex = new THREE.CanvasTexture(c);
      var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
      sp.scale.set(w || 2.6, h || 0.5, 1);
      return sp;
    }

    function makeAgent(e){
      var squad = e.squad || 'outros';
      var room = ensureRoom(squad);
      var used = deskUse[squad] || 0;
      var desk = room.desks[used % room.desks.length];
      deskUse[squad] = used + 1;
      var group = new THREE.Group();
      // MON-011: avatar visivel na isometrica — escala maior e cor viva.
      group.scale.set(1.7, 1.7, 1.7);
      var baseColor = personaColor(e.persona);
      var mat = new THREE.MeshStandardMaterial({ color: baseColor.getHex(), roughness: 0.5, metalness: 0.15 });
      var accentMat = new THREE.MeshStandardMaterial({ color: baseColor.getHex(), emissive: baseColor.getHex(), emissiveIntensity: 0.35, roughness: 0.4 });
      var torso = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 0.7, 12), mat); torso.position.y = 0.85; torso.castShadow = true; group.add(torso);
      var legs = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.45, 10), new THREE.MeshStandardMaterial({ color: 0x0b1220, roughness: 0.8 }));
      legs.position.y = 0.35; group.add(legs);
      var head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 12), mat); head.position.y = 1.4; head.castShadow = true; group.add(head);
      // MON-013: bracos para a animacao de digitar
      var armL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.34, 0.12), mat); armL.position.set(-0.3, 1.05, 0.18); armL.castShadow = true; group.add(armL);
      var armR = armL.clone(); armR.position.x = 0.3; group.add(armR);
      var visor = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.07, 0.04), accentMat); visor.position.set(0, 1.42, 0.22); group.add(visor);
      addAccessory(e.persona, group, accentMat);
      var ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.62, 28),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.75, side: THREE.DoubleSide }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.05; group.add(ring);
      var simulado = e.source && e.source !== 'real';
      var label = textSprite((e.persona || e.agentId) + (simulado ? (e.source === 'test' ? ' · teste' : ' · simulação') : ''), simulado ? '#b45309' : '#334155', 2.6, 0.5); label.position.set(0, 2.08, 0); label.visible = false; group.add(label); // MON-013: nome so ao focar
      var plabel = textSprite('', '#7dd3fc', 1.5, 0.42); plabel.position.set(0, 1.78, 0); group.add(plabel);

      var offX = (used % 5 - 2) * 0.28;
      var base = new THREE.Vector3(desk.x + offX, 0, desk.z + 0.1);
      group.position.copy(base);
      group.userData = { agentId: e.agentId };
      scene.add(group);
      agents[e.agentId] = {
        group: group, mat: mat, accentMat: accentMat, ring: ring, torso: torso, head: head, visor: visor,
        label: label, plabel: plabel, armL: armL, armR: armR, phase: 'idle', baseColor: baseColor,
        base: base, target: base.clone(), lamp: desk.lamp, monitor: desk.monitor, keyboard: desk.keyboard,
        animated: agentsCreated < MAX_ANIMATED, plus: null
      };
      agentsCreated++;
      applyPhase(e.agentId, e);
      return agents[e.agentId];
    }

    function applyPhase(agentId, e){
      var a = agents[agentId];
      if (!a) return;
      var ph = e.phase || 'idle';
      a.phase = ph;
      var col = PHASE_COLOR[ph] !== undefined ? PHASE_COLOR[ph] : 0x38bdf8;
      // corpo: cor da persona (destaque quando done/idle); fase muda emissiva/anel/visor
      if (ph === 'error') a.mat.color.setHex(0xfda4af);
      else if (ph === 'done' || ph === 'idle') a.mat.color.copy(a.baseColor);
      else a.mat.color.copy(a.baseColor);
      a.mat.emissive.setHex(ph === 'error' ? 0x4c0519 : (ph === 'done' ? 0x14532d : 0x000000));
      a.mat.emissiveIntensity = ph === 'error' ? 0.9 : 0.35;
      a.accentMat.emissive.setHex(col); a.accentMat.emissiveIntensity = ph === 'error' ? 1.0 : 0.55;
      a.ring.material.color.setHex(col); a.ring.material.opacity = ph === 'done' ? 0.35 : 0.8;
      a.lamp.material.emissive.setHex(col);
      a.lamp.material.emissiveIntensity = (ph === 'done' || ph === 'idle') ? 0.15 : (ph === 'error' ? 1.5 : 0.85);
      if (a.keyboard) a.keyboard.material.emissiveIntensity = ph === 'writing' ? 1.2 : 0.25;
      // etiqueta de fase (sprite) — texto + cor
      if (a.plabel && a.plabel.material && a.plabel.material.map && a.plabel.material.map.image) {
        var c = a.plabel.material.map.image; var g = c.getContext('2d');
        g.clearRect(0, 0, c.width, c.height);
        g.font = '600 38px ui-sans-serif, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillStyle = '#' + col.toString(16).padStart(6, '0');
        g.fillText(ph.toUpperCase(), 256, 50);
        a.plabel.material.map.needsUpdate = true;
        a.plabel.visible = ph !== 'idle';
      }
      // waypoint: waiting vai para o centro da sala; o resto volta a mesa
      var room = rooms[e.squad || 'outros'];
      if (room && ph === 'waiting') a.target.set(room.x, 0, room.z - 1.2);
      else a.target.copy(a.base);
      // particula orbital de "thinking/reviewing" (anel inclinado)
      if ((ph === 'thinking' || ph === 'reviewing' || ph === 'reporting') && !a.plus) {
        var orb = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.02, 6, 24),
          new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.85 }));
        orb.rotation.x = Math.PI / 2.4; orb.position.y = 1.55;
        a.group.add(orb); a.plus = orb;
      } else if (a.plus && !(ph === 'thinking' || ph === 'reviewing' || ph === 'reporting')) {
        a.group.remove(a.plus); a.plus.geometry.dispose(); a.plus.material.dispose(); a.plus = null;
      }
      if (a.plus) a.plus.material.color.setHex(col);
    }

    function syncOffice(){
      var byId = campus.getById();
      Object.keys(byId).forEach(function(id){
        // MON-008: meta do fluxo (flow@) e agente fora do filtro não viram avatar.
        if (campus.isMeta(id) || !campus.visible(byId[id])) { if (agents[id]) removeAgent(id); return; }
        if (!agents[id]) makeAgent(byId[id]);
        applyPhase(id, byId[id]);
      });
    }
    window.__officeSync = syncOffice;

    // ── handoff: feixe pai -> filho com pacote viajando ───────────────────
    var beams = [];
    function handoffLine(fromId, toId){
      var f = agents[fromId], t = agents[toId];
      if (!f || !t) return;
      var from = f.group.position.clone().add(new THREE.Vector3(0, 1.5, 0));
      var to = t.group.position.clone().add(new THREE.Vector3(0, 1.5, 0));
      var line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([from, to]),
        new THREE.LineBasicMaterial({ color: 0x5eead4, transparent: true, opacity: 0.95 })
      );
      scene.add(line);
      var dot = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), new THREE.MeshBasicMaterial({ color: 0x5eead4 }));
      dot.position.copy(from);
      scene.add(dot);
      beams.push({ line: line, dot: dot, from: from, to: to, t: 0, dur: 1.25 });
    }

    // ── MON-004: travessia de etapa — persona viaja de uma sala para outra ──
    // Ao receber stage {from,to,state:'start'}, um avatar viajante sai do
    // centro da sala from, caminha até a sala to (lerp + arco) e é
    // absorvido; a sala to acende (pulso) e recebe um selo ✓/👤/✗.
    var travellers = [];
    var roomState = {}; // squad → { state, actor, at }
    function roomCenter(squad){
      var r = rooms[squad] || ensureRoom(squad);
      return new THREE.Vector3(r.x, 0.2, r.z);
    }
    function spawnTraveller(fromSquad, toSquad, actor){
      var from = roomCenter(fromSquad), to = roomCenter(toSquad);
      if (from.distanceTo(to) < 0.01) return; // mesma sala: só acende
      var g = new THREE.Group();
      var cor = actor === 'human' ? 0x38bdf8 : (actor === 'harness' ? 0x34d399 : 0xfde68a);
      var body = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.26, 0.6, 10),
        new THREE.MeshStandardMaterial({ color: cor, emissive: cor, emissiveIntensity: 0.7, roughness: 0.4 }));
      body.position.y = 0.8; g.add(body);
      var head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10),
        new THREE.MeshStandardMaterial({ color: cor, emissive: cor, emissiveIntensity: 0.5 }));
      head.position.y = 1.3; g.add(head);
      var halo = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.03, 6, 22),
        new THREE.MeshBasicMaterial({ color: cor, transparent: true, opacity: 0.9 }));
      halo.rotation.x = Math.PI / 2; halo.position.y = 0.05; g.add(halo);
      g.position.copy(from);
      scene.add(g);
      // feixe from → to com pacote viajando (mesmo padrão do handoffLine).
      var a = from.clone().add(new THREE.Vector3(0, 1.4, 0));
      var b = to.clone().add(new THREE.Vector3(0, 1.4, 0));
      var line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]),
        new THREE.LineBasicMaterial({ color: cor, transparent: true, opacity: 0.9 }));
      scene.add(line);
      travellers.push({ group: g, line: line, from: from, to: to, t: 0, dur: reduced ? 0.01 : 1.6 });
    }
    function roomBeacon(squad, state, actor){
      roomState[squad] = { state: state, actor: actor || 'agent' };
      var r = rooms[squad] || ensureRoom(squad);
      // rótulo de estado acima da sala (✓/👤/✗/•)
      if (!r.beacon) {
        r.beacon = textSprite('', '#bbf7d0', 2.2, 0.55);
        r.beacon.position.set(r.x, 4.1, r.z - roomSize/2 + 0.5);
        scene.add(r.beacon);
      }
      var glifo = state === 'blocked' ? '✗' : (state === 'start' ? '•' : (actor === 'human' ? '👤 ✓' : '✓'));
      var cor = state === 'blocked' ? '#fda4af' : (state === 'start' ? '#7dd3fc' : (actor === 'human' ? '#7dd3fc' : '#bbf7d0'));
      var img = r.beacon.material.map.image, g2 = img.getContext('2d');
      g2.clearRect(0, 0, img.width, img.height);
      g2.font = '700 52px ui-sans-serif, system-ui, sans-serif'; g2.textAlign = 'center'; g2.textBaseline = 'middle';
      g2.fillStyle = cor; g2.fillText(glifo, 256, 50);
      r.beacon.material.map.needsUpdate = true;
    }

    function onStage(e){
      var st = e.stage;
      if (!st) return;
      var fromSquad = st.from || st.to, toSquad = st.to;
      if (st.state === 'start') {
        spawnTraveller(fromSquad, toSquad, e.actor);
        roomBeacon(toSquad, 'start', e.actor);
      } else {
        roomBeacon(toSquad, st.state, e.actor);
      }
    }

    // MON-011 CA-2/CA-3: o GERENTE (harness-orchestrator@*) fica na sala central; quando
    // delega a um agente de etapa, caminha até a mesa dele (handoff) e sinaliza;
    // quando faz o trabalho sem delegar, so fica na sala central com o aviso.
    function isGerente(id){ return /orchestrator@/.test(String(id || '')); }
    var gerenteAlvo = null; // { id, ate, fase }
    function gerenteCaminhaPara(agentId){
      var g = Object.keys(agents).filter(isGerente)[0];
      var alvo = agents[agentId];
      if (!g || !alvo || agentId === g.group.userData.agentId) return;
      gerenteAlvo = { id: agentId, ate: Date.now() + 2600 };
      g.target.copy(alvo.base).add(new THREE.Vector3(0, 0, 1.2)); // fica ao lado da mesa do agente
    }
    function gerenteSemDelegar(agentId){
      var a = agents[agentId]; if (!a) return;
      if (a.semDelegar) return;
      a.semDelegar = textSprite('fez sem delegar', '#c2410c', 3.0, 0.5);
      a.semDelegar.position.set(0, 2.5, 0); a.group.add(a.semDelegar);
    }
    function gerenteVolta(){
      var g = Object.keys(agents).filter(isGerente)[0];
      if (g && agents[g].target) agents[g].target.copy(agents[g].base);
      gerenteAlvo = null;
    }

    function onEvent(e){
      if (!e || !e.agentId) return;
      if (e.stage) { onStage(e); if (reduced) renderOnce(); return; }
      // MON-005: meta (flow@/stage@) não vira avatar — só alimenta a timeline.
      if (campus.isMeta && campus.isMeta(e.agentId)) return;
      if (!agents[e.agentId]) makeAgent(e);
      applyPhase(e.agentId, e);
      if (e.handoff && e.handoff.from && e.handoff.to) handoffLine(e.handoff.from, e.handoff.to);
      else if (e.parentId && agents[e.parentId]) handoffLine(e.parentId, e.agentId);
      // MON-011 CA-2: delegacao (handoff do gerente a um agente de etapa) -> ele caminha ate a mesa
      if (e.handoff && e.handoff.from && e.handoff.to && isGerente(e.handoff.from)) gerenteCaminhaPara(e.handoff.to);
      if (e.parentId && isGerente(e.parentId)) gerenteCaminhaPara(e.agentId);
      // MON-011 CA-3: o gerente agiu (escreveu/inferida) sem delegar -> aviso na sala central
      if (isGerente(e.agentId) && e.stageOrigin === 'inferida' && !e.handoff) gerenteSemDelegar(e.agentId);
      if (reduced) renderOnce();
    }
    // MON-005: poda — remove o avatar do agente encerrado há tempo.
    function removeAgent(id){
      var a = agents[id];
      if (!a) return;
      scene.remove(a.group);
      if (a.plus) { a.group.remove(a.plus); }
      try { a.group.traverse(function(o){ if (o.geometry) o.geometry.dispose(); }); } catch(e){}
      delete agents[id];
      if (reduced) renderOnce();
    }

    // ── loop + camera ─────────────────────────────────────────────────────
    var clock = new THREE.Clock(), tAcc = 0, hidden = false, loopOn = false;
    document.addEventListener('visibilitychange', function(){ hidden = document.hidden; });
    var camTarget = HOME.clone(), camLook = new THREE.Vector3(0, 0, 0), camMove = null; // {to, look, t, dur}
    var tourTimer = null, tourIdx = 0;

    function resize(){
      var w = canvas.clientWidth || canvas.parentElement.clientWidth || 800;
      var h = canvas.clientHeight || canvas.parentElement.clientHeight || 520;
      renderer.setSize(w, h, false);
      // MON-011: camera ortografica — frustum mantem a proporcao da tela
      var aspect = w / Math.max(1, h);
      if (camera.isOrthographicCamera) {
        camera.left = -camSize * aspect; camera.right = camSize * aspect;
        camera.top = camSize; camera.bottom = -camSize; camera.updateProjectionMatrix();
      }
      renderOnce();
    }
    window.addEventListener('resize', resize);
    resize(); ligarSSAO();

    function step(){
      var dt = Math.min(clock.getDelta(), 0.05);
      tAcc += dt;
      // MON-011 CA-2: passado o tempo do handoff, o gerente volta a sala central.
      if (gerenteAlvo && Date.now() > gerenteAlvo.ate) gerenteVolta();
      Object.keys(agents).forEach(function(id){
        var a = agents[id];
        if (reduced || !a.animated) { a.group.position.lerp(a.target, 1); a.group.position.y = 0; return; }
        a.group.position.lerp(a.target, Math.min(1, dt * 3.0));
        if (a.phase === 'thinking' || a.phase === 'reviewing') a.group.position.y = Math.abs(Math.sin(tAcc * 2.2 + id.length)) * 0.05;
        else if (a.phase === 'done') a.group.position.y = Math.max(0, Math.sin(tAcc * 4 + id.length)) * 0.08;
        else a.group.position.y = 0;
        if (a.phase === 'error') a.mat.emissiveIntensity = 0.45 + Math.abs(Math.sin(tAcc * 5)) * 0.6;
        if (a.plus) { a.plus.rotation.z += dt * 2.4; }
        // MON-013: bracos digitando quando o agente esta writing/testing
        if (a.armL && a.armR) {
          var typing = a.phase === 'writing' || a.phase === 'testing';
          a.armL.rotation.x = typing ? Math.sin(tAcc * 12) * 0.45 : 0;
          a.armR.rotation.x = typing ? Math.sin(tAcc * 12 + 1.6) * 0.45 : 0;
        }
        if (a.ring) { var s = 1 + Math.sin(tAcc * 2 + id.length) * 0.05; a.ring.scale.set(s, s, s); }
        // olha para a mesa (virado para -Z) quando sentado
        if (a.group.rotation.y !== 0 && a.phase !== 'waiting') a.group.rotation.y = 0;
        if (a.phase === 'waiting') a.group.rotation.y = Math.atan2(-a.group.position.x, -a.group.position.z);
      });
      for (var i = beams.length - 1; i >= 0; i--) {
        var b = beams[i];
        b.t += dt;
        var k = Math.min(1, b.t / b.dur);
        b.dot.position.lerpVectors(b.from, b.to, k);
        b.line.material.opacity = 0.95 * (1 - k);
        if (k >= 1) {
          scene.remove(b.line); scene.remove(b.dot);
          b.line.geometry.dispose(); b.line.material.dispose();
          beams.splice(i, 1);
        }
      }
      // MON-004: avatar viajante entre salas (lerp com arco) + feixe que some.
      for (var ti = travellers.length - 1; ti >= 0; ti--) {
        var tr = travellers[ti];
        tr.t += dt;
        var kt = Math.min(1, tr.t / tr.dur);
        tr.group.position.lerpVectors(tr.from, tr.to, kt);
        tr.group.position.y = 0.2 + Math.sin(kt * Math.PI) * 1.4; // arco
        tr.line.material.opacity = 0.9 * (1 - kt);
        if (kt >= 1) {
          scene.remove(tr.group); scene.remove(tr.line);
          tr.line.geometry.dispose(); tr.line.material.dispose();
          travellers.splice(ti, 1);
        }
      }
      if (camMove) {
        camMove.t += dt;
        var kc = Math.min(1, camMove.t / camMove.dur);
        var e = kc < 0.5 ? 2*kc*kc : 1 - Math.pow(-2*kc + 2, 2) / 2; // easeInOutQuad
        camera.position.lerpVectors(camMove.fromPos, camMove.to, e);
        controls.target.lerpVectors(camMove.fromLook, camMove.look, e);
        if (kc >= 1) camMove = null;
      }
      controls.update();
      if (composer) composer.render(); else renderer.render(scene, camera);
    }
    function startLoop(){ if (!loopOn) { loopOn = true; renderer.setAnimationLoop(function(){ if (!hidden) step(); }); } }
    function renderOnce(){ if (composer) composer.render(); else renderer.render(scene, camera); }
    if (reduced) renderOnce(); else startLoop();

    function moveCam(toPos, toLook, dur){
      camMove = { fromPos: camera.position.clone(), fromLook: controls.target.clone(), to: toPos, look: toLook, t: 0, dur: dur || 0.9 };
      if (reduced) { camera.position.copy(toPos); controls.target.copy(toLook); camMove = null; renderOnce(); }
    }
    function focusRoom(squad){
      var r = rooms[squad]; if (!r) return;
      moveCam(new THREE.Vector3(r.x, 12, r.z + 13), new THREE.Vector3(r.x, 0.5, r.z), 0.9);
    }
    function resetCam(){ moveCam(HOME.clone(), new THREE.Vector3(0, 0, 0), 0.9); }
    function toggleTour(){
      if (tourTimer) { clearInterval(tourTimer); tourTimer = null; document.getElementById('btn-tour').classList.remove('active'); return; }
      document.getElementById('btn-tour').classList.add('active');
      var list = Object.keys(rooms);
      tourIdx = 0;
      tourTimer = setInterval(function(){
        if (tourIdx >= list.length) { clearInterval(tourTimer); tourTimer = null; document.getElementById('btn-tour').classList.remove('active'); resetCam(); return; }
        focusRoom(list[tourIdx++]);
      }, 3200);
      focusRoom(list[tourIdx++]);
    }

    // ── tooltip + selecao (clique) ────────────────────────────────────────
    var raycaster = new THREE.Raycaster(), mouse = new THREE.Vector2();
    function pick(ev){
      var r = canvas.getBoundingClientRect();
      mouse.x = ((ev.clientX - r.left) / r.width) * 2 - 1;
      mouse.y = -((ev.clientY - r.top) / r.height) * 2 + 1;
      raycaster.setFromCamera(mouse, camera);
      var meshes = [];
      Object.keys(agents).forEach(function(id){
        var a = agents[id];
        a.group.traverse(function(o){ if (o.isMesh) { o.userData.__agentId = id; meshes.push(o); } });
      });
      return raycaster.intersectObjects(meshes, false)[0];
    }
    function mostrarLabel(id){ Object.keys(agents).forEach(function(k){ var a = agents[k]; if (a && a.label) a.label.visible = (k === id); }); }
    var lastHit = null;
    canvas.addEventListener('pointermove', function(ev){
      var r = canvas.getBoundingClientRect();
      var hit = pick(ev);
      if (hit) {
        var id = hit.object.userData.__agentId || hit.object.parent.userData.agentId;
        lastHit = id;
        // MON-013: nome so no foco (hover/clique)
        mostrarLabel(id);
        var e = campus.getById()[id] || {};
        var idade = '';
        if (e.at) {
          var mins = Math.round(Math.max(0, Date.now() - Date.parse(e.at)) / 60000);
          if (isFinite(mins)) idade = mins >= 1 ? ' · há ' + mins + 'min' : ' · agora';
        }
        tip.textContent = (e.persona || id) + ' — ' + (e.phase || '') + (e.model ? ' · ' + e.model : '') + (e.tool ? ' · ' + e.tool : '') + idade + (e.source && e.source !== 'real' ? ' · ' + (e.source === 'test' ? 'teste' : 'simulação') : '') + (e.error ? ' · ✗ ' + e.error : '');
        tip.style.display = 'block';
        tip.style.left = (ev.clientX - r.left + 14) + 'px';
        tip.style.top = (ev.clientY - r.top + 14) + 'px';
        destacarSala((campus.getById()[id] || {}).squad);
      } else {
        lastHit = null; tip.style.display = 'none'; mostrarLabel(null);
        destacarSala(salaNoPonto(ev));
      }
    });
    canvas.addEventListener('pointerleave', function(){ tip.style.display = 'none'; destacarSala(null); mostrarLabel(null); });
    // Sala sob o ponteiro: o piso de cada sala é um quadrado de lado roomSize.
    function salaNoPonto(ev){
      var r = canvas.getBoundingClientRect();
      mouse.x = ((ev.clientX - r.left) / r.width) * 2 - 1;
      mouse.y = -((ev.clientY - r.top) / r.height) * 2 + 1;
      raycaster.setFromCamera(mouse, camera);
      var pads = Object.keys(rooms).map(function(k){ rooms[k].pad.userData.squad = k; return rooms[k].pad; });
      var hit = raycaster.intersectObjects(pads, false)[0];
      return hit ? hit.object.userData.squad : null;
    }

    canvas.addEventListener('click', function(ev){
      var hit = pick(ev);
      if (hit) {
        var id = hit.object.userData.__agentId || hit.object.parent.userData.agentId;
        if (campus.focus) campus.focus(id);
        var a = agents[id];
        if (a) {
          mostrarLabel(id);
          var p = a.group.position;
          moveCam(new THREE.Vector3(p.x + 3, 6.5, p.z + 7), new THREE.Vector3(p.x, 1.0, p.z), 0.7);
        }
      } else {
        var sala = salaNoPonto(ev);
        if (sala) { destacarSala(sala); focusRoom(sala); }
      }
    });

    // clique no chao perto de uma sala -> foca a sala
    canvas.addEventListener('dblclick', function(ev){
      var r = canvas.getBoundingClientRect();
      mouse.x = ((ev.clientX - r.left) / r.width) * 2 - 1;
      mouse.y = -((ev.clientY - r.top) / r.height) * 2 + 1;
      raycaster.setFromCamera(mouse, camera);
      var hit = raycaster.intersectObject(floor, false)[0];
      if (!hit) return;
      var px = hit.point.x, pz = hit.point.z, best = null, bd = 1e9;
      Object.keys(rooms).forEach(function(s){ var rr = rooms[s]; var d = Math.hypot(px - rr.x, pz - rr.z); if (d < bd) { bd = d; best = s; } });
      if (best) focusRoom(best);
    });

    campus.onEvent(function(kind, payload){
      if (kind === 'resize') resize();
      else if (kind === 'event') onEvent(payload);
      else if (kind === 'prune') removeAgent(payload);
      else if (kind === 'clear') { Object.keys(agents).forEach(removeAgent); deskUse = {}; }
      else if (kind === 'select') { var a = agents[payload]; if (a) { var p = a.group.position; moveCam(new THREE.Vector3(p.x + 3, 6.5, p.z + 7), new THREE.Vector3(p.x, 1.0, p.z), 0.7); } }
      else if (kind === 'reset') resetCam();
      else if (kind === 'tour') toggleTour();
      else if (kind === 'room') focusRoom(payload);
    });
    resize();
    syncOffice();
  }
})();
</script>
</body>
</html>`;
