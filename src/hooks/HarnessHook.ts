import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

import {
  defaultEventLogPath,
  type AgentEvent,
  type AgentPhase,
  writeEventLine,
} from '../core/AgentEvent.js';

/**
 * HarnessHook — o que os hooks de sessão FAZEM quando o chat chama `ai ops hook`.
 *
 * POR QUE existe: cada provedor de chat tem o seu formato de hook (Cline, Kiro,
 * Claude). Todos chamam o mesmo adaptador (`.harness/hook.mjs` → `ai ops hook
 * <evento>`), que normaliza o evento e age. Aqui é o cérebro, sem dependência
 * de provedor: é função de (evento, payload) → ações.
 *
 * REGRA DE OURO (0 crédito): nunca chama LLM. Só garante o dashboard, grava um
 * evento no monitor (`.harness/logs/events.jsonl`) e imprime contexto curto.
 *
 * SÓ AGE ONDE HÁ HARNESS: sem `.harness/` no cwd, devolve `{ skipped: true }` —
 * um repo sem harness não paga custo nem sujeira.
 */

export type EventoNormalizado = 'session_start' | 'user_prompt_submit' | 'agent_end' | 'outro';

/** Nomes que cada provedor usa → o vocabulário normalizado do harness. */
const MAPA_EVENTOS: Record<string, EventoNormalizado> = {
  // normalizados (o adaptador passa como argumento)
  session_start: 'session_start',
  user_prompt_submit: 'user_prompt_submit',
  agent_end: 'agent_end',
  // Cline CLI (HOOK_CONFIG_FILE_EVENT_MAP)
  taskstart: 'session_start',
  agent_start: 'session_start',
  agent_resume: 'session_start',
  taskresume: 'session_start',
  userpromptsubmit: 'user_prompt_submit',
  prompt_submit: 'user_prompt_submit',
  taskcomplete: 'agent_end',
  // Kiro (trigger)
  sessionstart: 'session_start',
  stop: 'agent_end',
};

/**
 * Normaliza o nome do evento a partir do argumento do adaptador e/ou do
 * payload (que traz o nome do provedor). Sempre devolve um dos 4 valores.
 */
export function normalizarEvento(
  evento: string,
  payload: Record<string, unknown> = {},
): EventoNormalizado {
  const doArg = String(evento || '')
    .replace(/[-\s]/g, '_')
    .toLowerCase();
  const doPayload = String(
    (payload.hookName ?? payload.hook_event_name ?? payload.trigger ?? payload.evento ?? '') as string,
  )
    .replace(/[-\s]/g, '_')
    .toLowerCase();

  for (const candidato of [doArg, doPayload]) {
    if (!candidato) continue;
    const mapa = MAPA_EVENTOS[candidato];
    if (mapa) return mapa;
  }
  return 'outro';
}

/** Provedor de chat que disparou (para o evento do monitor). */
export function detectarProvedor(payload: Record<string, unknown> = {}, evento: string): string {
  const p = payload;
  if (typeof p.hook_event_name === 'string') return 'claude';
  if (typeof p.hookName === 'string') return 'cline';
  if (typeof p.trigger === 'string') return 'kiro';
  if (typeof p.provider === 'string') return p.provider;
  return evento ? 'provedor' : 'provedor';
}

export interface ExecutarHookEntrada {
  evento: string;
  payload?: Record<string, unknown>;
  cwd: string;
  /** injeção para teste: grava o evento (default: writeEventLine). */
  gravarEvento?: (caminho: string, ev: AgentEvent) => void;
  /** injeção para teste: garante o dashboard (default: ensureDashboard). */
  garantirDashboard?: (cwd: string) => boolean;
  /** injeção para teste: contexto curto (default: contextoCurto). */
  contexto?: (cwd: string) => string;
}

export interface ExecutarHookSaida {
  skipped?: boolean;
  evento: EventoNormalizado;
  provedor: string;
  /** linhas impressas no stdout (contexto para o chat). */
  stdout: string;
  /** caminho do arquivo de eventos, quando gravou. */
  eventoGravado?: string;
  dashboard?: boolean;
}

/** existe `.harness/` neste cwd? (gate: só age onde há harness) */
export function temHarness(cwd: string): boolean {
  try {
    return fs.statSync(path.join(cwd, '.harness')).isDirectory();
  } catch {
    return false;
  }
}

/** Garante o dashboard rodando em background (porta 3000 livre → sobe). */
export function ensureDashboard(cwd: string): boolean {
  // Em teste (check-hooks) o dashboard não deve ser disparado: seria um
  // processo órfão com cwd num tmpdir apagado. A flag é o único controle.
  if (process.env.HARNESS_HOOK_NO_DASHBOARD === '1') return false;
  const porta = Number(process.env.DASHBOARD_PORT ?? 3000);
  // Já está no ar? (alguém escuta 127.0.0.1:porta) → não sobe outro.
  // Síncrono e barato: connect em loopback com timeout curto (o hook é rápido).
  try {
    const r = spawnSync(process.execPath, [
      '-e',
      `const s=require('net').connect(${porta},'127.0.0.1',()=>{process.exit(0)});` +
        `s.on('error',()=>process.exit(1));setTimeout(()=>process.exit(1),800);`,
    ], { stdio: 'ignore', timeout: 1500 });
    if (r.status === 0) return false;
  } catch {
    // se o probe falhar, tenta subir (o pior caso é o spawn abaixo).
  }
  try {
    const cli = path.join(
      path.dirname(new URL(import.meta.url).pathname),
      '..',
      '..',
      'dist',
      'index.js',
    );
    const filho = spawn(process.execPath, [cli, 'ops', 'dashboard'], {
      cwd,
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, DASHBOARD_PORT: String(porta) },
    });
    filho.unref();
    try {
      fs.writeFileSync(
        path.join(cwd, '.harness', 'logs', 'dashboard.pid'),
        String(filho.pid ?? ''),
        'utf8',
      );
    } catch {
      // gravar pid é só operacional; não impede nada.
    }
    return true;
  } catch {
    return false;
  }
}

/** Contexto enxuto (0 crédito): mapa direcional/lições, se existirem. */
export function contextoCurto(cwd: string): string {
  const linhas: string[] = [];
  const kb = path.join(cwd, '.harness', 'context', 'repo-map.md');
  if (fs.existsSync(kb)) {
    linhas.push(
      '[harness] mapa direcional disponível: .harness/context/repo-map.md (ai ops knowledge show "<termo>")',
    );
  }
  const licoes = path.join(cwd, '.harness', 'memory', 'LESSONS.md');
  if (fs.existsSync(licoes)) {
    linhas.push('[harness] lições: .harness/memory/LESSONS.md (ler antes de implementar)');
  }
  linhas.push('[harness] todo pedido roda pelo harness: executar `ai …` e responder com a saída real.');
  return linhas.join('\n');
}

/**
 * Executa o hook. NUNCA lança: qualquer falha vira log e segue (best-effort).
 */
export function executarHook({
  evento,
  payload = {},
  cwd,
  gravarEvento = writeEventLine,
  garantirDashboard = ensureDashboard,
  contexto = contextoCurto,
}: ExecutarHookEntrada): ExecutarHookSaida {
  const normalizado = normalizarEvento(evento, payload);
  const provedor = detectarProvedor(payload, evento);

  if (!temHarness(cwd)) {
    return { skipped: true, evento: normalizado, provedor, stdout: '' };
  }

  let gravado: string | undefined;
  let dashboard: boolean | undefined;
  try {
    const logPath = defaultEventLogPath(cwd);
    const fase: AgentPhase = normalizado === 'user_prompt_submit' ? 'thinking' : 'waiting';
    const ev: AgentEvent = {
      v: 1,
      traceId: 'chat',
      agentId: `chat@${provedor}.chat`,
      parentId: null,
      squad: 'chat',
      persona: 'chat',
      phase: fase,
      at: new Date().toISOString(),
      model: 'chat',
    };
    gravarEvento(logPath, ev);
    gravado = logPath;
  } catch {
    // observabilidade nunca derruba a sessão
  }

  if (normalizado === 'session_start') {
    try {
      dashboard = garantirDashboard(cwd);
    } catch {
      dashboard = false;
    }
  }

  let stdout = '';
  if (normalizado === 'session_start' || normalizado === 'user_prompt_submit') {
    try {
      stdout = contexto(cwd);
    } catch {
      stdout = '';
    }
  }

  return {
    evento: normalizado,
    provedor,
    stdout,
    ...(gravado ? { eventoGravado: gravado } : {}),
    ...(dashboard !== undefined ? { dashboard } : {}),
  };
}
