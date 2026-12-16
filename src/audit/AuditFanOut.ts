import fs from 'node:fs';
import path from 'node:path';
import type { SpecialistSpec, RunResult } from '../engine/Orchestrator.js';

/**
 * AuditFanOut — o julgamento multi-perspectiva da auditoria, orquestrado.
 *
 * DEFEITO QUE ORIGINOU (US 70691, 16/12/2026): os 4 especialistas
 * (`code-reviewer`, `security-auditor`, `architecture-reviewer`,
 * `test-engineer`) rodavam por `kiro-cli chat --agent ...` em `shell`, em loop
 * `&`. O custo deles não entra em `metering_usage` e o veredito fica sem
 * modelo próprio por perspectiva.
 *
 * Aqui eles viram **fan-out do harness**: cada persona recebe o seu prompt e o
 * seu modelo (`agents.byStage.audit.specialists[]`), rodam em paralelo
 * (`Orchestrator.runFanOut`) e cada saída vira um `<persona>.md` em
 * `qa-harness/laudos/<ID>-agentes-<data>/`.
 *
 * Falha de um especialista NÃO derruba os outros: vira `<persona>.md` com
 * `status: erro` e o motivo; o laudo determinístico não muda.
 */

export interface AuditAgentOutcome {
  persona: string;
  model?: string;
  status: 'ok' | 'erro';
  /** Texto devolvido pelo especialista (quando ok) ou o motivo da falha. */
  texto: string;
  duracaoMs?: number;
}

/** Caminho da pasta de relatórios (`qa-harness/laudos/<ID>-agentes-<YYYY-MM-DD>/`). */
export function agentReportsDir(root: string, id: string, data = new Date()): string {
  const dia = data.toISOString().slice(0, 10);
  return path.join(root, 'qa-harness', 'laudos', `${id}-agentes-${dia}`);
}

/** Monta o `SpecialistSpec` de cada especialista do estágio `audit`. */
export function buildAuditSpecialists(
  agentPaths: string[],
  allocSpecialists: { agent?: string; model?: string; enableTools?: boolean }[],
  buildPrompt: (agentPath: string) => string,
  corePrompt: string,
): SpecialistSpec[] {
  return agentPaths.map((agentPath) => {
    const persona = agentPath.split('/').pop()?.replace('.json', '') ?? agentPath;
    const aloc = allocSpecialists.find((a) => a.agent === persona);
    return {
      persona,
      systemPrompt: `${corePrompt}\n\n${buildPrompt(agentPath)}`,
      ...(aloc?.model ? { model: aloc.model } : {}),
      ...(aloc?.enableTools === true ? { enableTools: true } : {}),
    };
  });
}

/**
 * Roda o fan-out capturando o resultado OU o erro de cada especialista.
 *
 * `runOne` é injetado para o teste usar um provider fake (zero crédito).
 * Em produção é `Orchestrator.runFanOut` (paralelo, teto `HARNESS_FANOUT_MAX`).
 */
export async function runAuditFanOut(
  specialists: SpecialistSpec[],
  runOne: (spec: SpecialistSpec) => Promise<Pick<RunResult, 'finalText'>>,
): Promise<AuditAgentOutcome[]> {
  const iniciado = Date.now();

  const resultados = await Promise.all(
    specialists.map(async (spec): Promise<AuditAgentOutcome> => {
      const t0 = Date.now();
      try {
        const r = await runOne(spec);
        return {
          persona: spec.persona,
          model: spec.model,
          status: 'ok',
          texto: r.finalText ?? '',
          duracaoMs: Date.now() - t0,
        };
      } catch (err) {
        return {
          persona: spec.persona,
          model: spec.model,
          status: 'erro',
          texto: `Erro no especialista: ${(err as Error).message}`,
          duracaoMs: Date.now() - t0,
        };
      }
    }),
  );

  // Só para manter a referência de tempo total no campo de duração do último
  // (o `Promise.all` não aborta os outros quando um falha).
  void iniciado;
  return resultados;
}

/** Render do relatório de um especialista (`<persona>.md`). */
export function renderAgentReport(outcome: AuditAgentOutcome, id: string): string {
  const cabecalho = [
    `# ${outcome.persona} — auditoria ${id}`,
    '',
    `- status: ${outcome.status}`,
    `- modelo: ${outcome.model ?? '(herda o primário)'}`,
    ...(outcome.duracaoMs !== undefined ? [`- duração: ${(outcome.duracaoMs / 1000).toFixed(1)}s`] : []),
    '',
    '---',
    '',
  ].join('\n');
  return `${cabecalho}${outcome.texto ?? ''}\n`;
}

/** Grava um `<persona>.md` por especialista e devolve os arquivos escritos. */
export function writeAgentReports(dir: string, id: string, outcomes: AuditAgentOutcome[]): string[] {
  fs.mkdirSync(dir, { recursive: true });
  const escritos: string[] = [];
  for (const o of outcomes) {
    const arquivo = path.join(dir, `${o.persona}.md`);
    fs.writeFileSync(arquivo, renderAgentReport(o, id), 'utf8');
    escritos.push(arquivo);
  }
  return escritos;
}

/** Janela de execução — o que o `KiroUsage.atribuirEtapa` lê para atribuir o custo. */
export interface AuditWindow {
  /** MON-001: qualquer etapa ('spec','plan','code','qa','audit'...) — antes só 'audit'. */
  etapa: string;
  persona: string;
  inicio: string;
  fim: string;
}

/** Lê/grava as janelas em `.harness/audit/windows.json`. */
export function windowsPath(root: string): string {
  return path.join(root, '.harness', 'audit', 'windows.json');
}

export function readAuditWindows(root: string): AuditWindow[] {
  const arquivo = windowsPath(root);
  if (!fs.existsSync(arquivo)) return [];
  try {
    const bruto = JSON.parse(fs.readFileSync(arquivo, 'utf8')) as unknown;
    return Array.isArray(bruto) ? (bruto as AuditWindow[]) : [];
  } catch {
    return [];
  }
}

export function appendAuditWindow(root: string, janela: AuditWindow): void {
  const arquivo = windowsPath(root);
  fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  const atuais = readAuditWindows(root);
  atuais.push(janela);
  fs.writeFileSync(arquivo, JSON.stringify(atuais, null, 2), 'utf8');
}

/**
 * MON-001: grava a janela de QUALQUER etapa (não só a auditoria) em
 * `.harness/audit/windows.json`. É o que faz `ai ops cost --kiro` atribuir o
 * crédito à etapa/persona em vez de cair em `nao-atribuido`.
 *
 * Tolerante: erro de I/O não derruba a etapa.
 */
export function appendStageWindow(root: string, janela: AuditWindow): void {
  try {
    appendAuditWindow(root, janela);
  } catch {
    // observabilidade nunca derruba a execução
  }
}
