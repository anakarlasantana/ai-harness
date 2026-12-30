import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { ExecutionMemory } from '../memory/ExecutionMemory.js';
import { log } from '../core/logger.js';
import { centralEventLogPath, defaultEventLogPath, readEventLines, type AgentEvent } from '../core/AgentEvent.js';
import { nowPanel, timelineOf, visibleEvents, visibleProjects, type ViewFilter } from '../monitor/MonitorView.js';
import { demandGateOf } from '../monitor/DemandGate.js';
import { officeHealthy, officeUrl, sendOfficeEvent } from '../monitor/OfficeBridge.js';
import { idleSessionEnds } from '../monitor/OfficeWatchdog.js';

/**
 * Local monitoring dashboard — API/SSE do harness + redirecionamento para o
 * `agent-office-3d` (escritório 3D, a UI de monitoramento).
 *
 * Serves:
 *   GET /                -> 302 para o `agent-office-3d` quando ele está no ar;
 *                           senão uma página mínima dizendo que o office está fora
 *   GET /events          -> SSE (`text/event-stream`) dos eventos em tempo real
 *   GET /api/events      -> replay dos eventos visíveis: ?since=<n>&project=&include=simulated
 *   GET /api/projects    -> projetos presentes no log central
 *   GET /api/now         -> painel "Agora" (MON-008): agentes ativos e falhas recentes
 *   GET /api/timeline    -> linha do tempo de uma demanda: ?trace=<id>
 *   GET /api/traces      -> all task JSONs under <cwd>/.harness/tasks
 *
 * Bound to 127.0.0.1 by default; read-only over local task memory.
 */
export interface DashboardOptions {
  cwd: string;
  port?: number;
  host?: string;
  /** Não redirecionar a home para o office (mantém a página mínima de "office fora do ar"). */
  noOfficeRedirect?: boolean;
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

    // Opção A: a home do dashboard redireciona para o `agent-office-3d` (escritório
    // 3D) quando o serviço está no ar. Fora do ar → cai no campus embutido (fallback),
    // então a tela de monitoramento funciona sem o office.
    if (url === '/' || url.startsWith('/?')) {
      const officeUp = !opts.noOfficeRedirect && (await officeHealthy());
      if (officeUp) {
        const destino = `${officeUrl()}/#/office`;
        res.writeHead(302, { Location: destino, 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      // Office fora do ar: página mínima (o monitor 3D é o `agent-office-3d`).
      // A API/SSE do harness continua nestas rotas (`/events`, `/api/*`).
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(OFFICE_DOWN_HTML);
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

    // PHASE-01B U7 (D7): fila de pendências SOMENTE LEITURA. Apenas GET/HEAD;
    // qualquer outro método → 405 (ação de aprovação é só na CLI/TTY).
    if (url === '/api/pending' || url.startsWith('/api/pending?')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8', Allow: 'GET, HEAD' });
        res.end(JSON.stringify({ error: 'pendências são somente leitura (GET)' }));
        return;
      }
      const pendentes: Array<{ id: string; estado: string }> = [];
      try {
        const { listSpecs } = await import('../spec/SpecDocument.js');
        for (const s of listSpecs(opts.cwd)) {
          if (s.estado !== 'aprovado') pendentes.push({ id: s.id, estado: s.estado });
        }
      } catch {
        // sem specs: fila vazia
      }
      const bloqueios: string[] = [];
      try {
        const gl = path.join(opts.cwd, '.harness', 'logs', 'command-guard.log');
        if (fs.existsSync(gl)) {
          bloqueios.push(...fs.readFileSync(gl, 'utf8').split('\n').filter((l) => l.trim()).slice(-20));
        }
      } catch {
        // sem guard log
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ at: new Date().toISOString(), aprovacoesPendentes: pendentes, bloqueiosRecentes: bloqueios }));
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
      // OFF-001: watchdog do office — sessão sem eventos além do TTL ganha
      // `session_end` (o avatar sai do escritório em minutos, não em 3h).
      if (process.env.HARNESS_OFFICE_DISABLED !== '1') {
        const sent = new Set<string>();
        const ttl = Number(process.env.HARNESS_OFFICE_IDLE_SESSION_MS ?? 30 * 60_000);
        const timer = setInterval(() => {
          try {
            const ends = idleSessionEnds(readEventLines(eventsLog), Date.now(), ttl, sent);
            for (const ev of ends) {
              try { sendOfficeEvent(ev); } catch { /* best-effort */ }
            }
          } catch { /* nunca derruba o dashboard */ }
        }, 60_000);
        timer.unref?.();
        server.on('close', () => clearInterval(timer));
      }
      resolve(server);
    });
  });
}

/** Pagina minima quando o `agent-office-3d` (escritorio 3D) esta fora do ar. */
const OFFICE_DOWN_HTML = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8" /><title>AI Harness — monitor</title>
<style>body{font-family:system-ui,sans-serif;background:#0b1020;color:#e8eefb;margin:40px;line-height:1.5}code{background:#1a2338;padding:2px 6px;border-radius:6px}a{color:#5eead4}</style></head>
<body><h1>Monitor 3D fora do ar</h1>
<p>O escritorio 3D (<code>agent-office-3d</code>) nao esta respondendo em <code>127.0.0.1:4317</code>.</p>
<p>Suba com <code>npm run office:start</code> (ou <code>ai ops dashboard</code>, que sobe os dois juntos).</p>
<p>A API do harness continua aqui: <a href="/api/now">/api/now</a> · <a href="/api/events">/api/events</a> · <a href="/events">/events</a> (SSE).</p>
</body></html>`;
