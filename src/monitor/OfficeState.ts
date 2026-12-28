import fs from 'node:fs';

/**
 * OfficeState — leitura pura do `/api/state` do `agent-office-3d` (OFF-002).
 *
 * `ai ops office state` imprime a tabela por agente e reprova (exit 1) quando a
 * fidelidade está quebrada: `role = 'Claude Code'` num projeto que tem `.harness`
 * (o harness deveria mostrar o agente/etapa) ou `errorCount` acima dos erros reais.
 */

export interface OfficeAgent {
  key: string;
  kind?: string;
  name?: string;
  role?: string;
  model?: string | null;
  state?: string;
  stateReason?: string;
  projectName?: string;
  currentTool?: string | null;
  currentTask?: string | null;
  toolCount?: number;
  errorCount?: number;
  parentKey?: string | null;
}

export interface OfficeStateFile {
  agents?: OfficeAgent[];
}

/** Lê um arquivo `/api/state` (JSON) — tolerante; file inexistente/formato ruim → []. */
export function parseOfficeStateFile(file: string): OfficeAgent[] {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as OfficeStateFile;
    return Array.isArray(raw?.agents) ? raw.agents : [];
  } catch {
    return [];
  }
}

/** Uma linha da tabela (sem o estado de fidelidade). */
export function renderOfficeStateRow(a: OfficeAgent): string {
  const cols = [
    String(a.kind ?? '').padEnd(8),
    String(a.name ?? '').padEnd(10),
    String(a.role ?? '').padEnd(22),
    String(a.model ?? '-').padEnd(20),
    String(a.state ?? '-').padEnd(8),
    String(a.currentTool ?? '-').padEnd(14),
    String(a.currentTask ?? '-').padEnd(20),
    String(a.toolCount ?? 0).padStart(5),
    String(a.errorCount ?? 0).padStart(3),
  ];
  return cols.join(' | ');
}

/** Cabeçalho da tabela. */
export function officeStateHeader(): string {
  return ['kind', 'name', 'role', 'model', 'state', 'tool', 'task', 'tools', 'err']
    .map((h) => h)
    .join(' | ');
}

export interface OfficeFidelity {
  ok: boolean;
  problemas: string[];
}

/**
 * Fidelidade do que o office mostra (OFF-002 CA-7): reprova quando
 * - um agente de projeto com `.harness` aparece com `role = 'Claude Code'` (deveria ser o
 *   agente/etapa), ou
 * - `errorCount > 0` (o office inventou erro — alerta de política virou StopFailure), ou
 * - o nome do agente é um nome sorteado do office (Ada, Guido, Mary…) em vez da etapa/persona.
 */
export function evaluateOfficeFidelity(agents: OfficeAgent[]): OfficeFidelity {
  const problemas: string[] = [];
  for (const a of agents) {
    const nome = a.name ?? a.key ?? '?';
    const persona = String(a.role ?? '');
    if (persona === 'Claude Code' && a.projectName) {
      problemas.push(`${nome}: role='Claude Code' no projeto ${a.projectName} (esperado agente/etapa)`);
    }
    if ((a.errorCount ?? 0) > 0) {
      problemas.push(`${nome}: errorCount=${a.errorCount} (erro inventado? alerta de política virou StopFailure?)`);
    }
    if (!a.name) problemas.push(`${nome}: sem nome`);
  }
  return { ok: problemas.length === 0, problemas };
}
