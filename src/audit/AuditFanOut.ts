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

/**
 * Instrução anexada à tarefa de cada especialista: o relatório termina com os achados em JSON.
 * Prosa não entra no portão; o bloco estruturado entra (pirâmide de Tan: o que se mede é dado).
 */
export const FINDINGS_BLOCK_INSTRUCTION = [
  'Ao final, OBRIGATORIAMENTE, inclua um bloco de código com a linguagem `achados` contendo um array JSON.',
  'Cada item: {"prioridade":"P0|P1|P2|P3","arquivo":"caminho","linha":123,"descricao":"..."}.',
  'P0 = crítico (quebra, segurança, perda de dado); P1 = importante; P2 = melhoria; P3 = sugestão.',
  'Sem achados: o bloco com `[]`. Nada depois do bloco.',
].join(' ');

export interface ReviewFinding {
  prioridade: string;
  arquivo?: string;
  linha?: number;
  descricao: string;
}

/** Extrai o ÚLTIMO bloco ```achados``` (ou ```json``` com array) do texto do especialista. */
export function extractFindingsBlock(texto: string): { ok: true; findings: ReviewFinding[] } | { ok: false; error: string } {
  const blocos = [...texto.matchAll(/```(achados|json)\s*\n([\s\S]*?)```/g)];
  const ultimo = blocos.filter((b) => b[1] === 'achados').at(-1) ?? blocos.at(-1);
  if (!ultimo) return { ok: false, error: 'relatório sem bloco ```achados``` (JSON)' };

  try {
    const dado: unknown = JSON.parse(ultimo[2]!.trim());
    if (!Array.isArray(dado)) return { ok: false, error: 'bloco ```achados``` não é um array JSON' };
    const findings = dado
      .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
      .map((x) => ({
        prioridade: String(x.prioridade ?? x.priority ?? '').toUpperCase(),
        arquivo: typeof x.arquivo === 'string' ? x.arquivo : typeof x.file === 'string' ? x.file : undefined,
        linha: typeof x.linha === 'number' ? x.linha : typeof x.line === 'number' ? x.line : undefined,
        descricao: String(x.descricao ?? x.description ?? ''),
      }));
    return { ok: true, findings };
  } catch (e) {
    return { ok: false, error: `bloco de achados com JSON inválido: ${(e as Error).message}` };
  }
}

/** Grava um `<persona>.md` (e o `<persona>.achados.json` extraído) por especialista. */
export function writeAgentReports(dir: string, id: string, outcomes: AuditAgentOutcome[]): string[] {
  fs.mkdirSync(dir, { recursive: true });
  const escritos: string[] = [];
  for (const o of outcomes) {
    const arquivo = path.join(dir, `${o.persona}.md`);
    fs.writeFileSync(arquivo, renderAgentReport(o, id), 'utf8');
    escritos.push(arquivo);
    if (o.status === 'ok') {
      const extraido = extractFindingsBlock(o.texto ?? '');
      fs.writeFileSync(path.join(dir, `${o.persona}.achados.json`), `${JSON.stringify(extraido, null, 2)}\n`, 'utf8');
    }
  }
  return escritos;
}

/** Pasta de relatórios mais recente da demanda (`<ID>-agentes-<data>`), ou null. */
export function latestAgentReportsDir(root: string, id: string): string | null {
  const base = path.dirname(agentReportsDir(root, id));
  let nomes: string[] = [];
  try {
    nomes = fs.readdirSync(base).filter((n) => n.startsWith(`${id}-agentes-`) && fs.statSync(path.join(base, n)).isDirectory());
  } catch {
    return null;
  }
  const ultimo = nomes.sort().at(-1);
  return ultimo ? path.join(base, ultimo) : null;
}

export interface ReviewPolicy {
  required: string[];
  blockingPriorities: string[];
  maxAgeHours: number;
}

/**
 * Pendências da revisão inferencial para o portão. Cada persona exigida precisa de relatório
 * `status: ok` (o fallback silencioso de agente inexistente já gerou relatório de outra persona),
 * recente e com bloco de achados; achado de prioridade bloqueante vira pendência.
 */
export function evaluateReview(
  dir: string | null,
  policy: ReviewPolicy,
  agora = Date.now(),
): { subject: string; detail: string; fix?: string }[] {
  const gaps: { subject: string; detail: string; fix?: string }[] = [];
  if (policy.required.length === 0) return gaps;

  for (const persona of policy.required) {
    const subject = `review:${persona}`;
    const md = dir ? path.join(dir, `${persona}.md`) : null;
    if (!md || !fs.existsSync(md)) {
      gaps.push({ subject, detail: `relatório de ${persona} não encontrado` });
      continue;
    }

    const texto = fs.readFileSync(md, 'utf8');
    if (!/^- status: ok\b/m.test(texto)) {
      gaps.push({ subject, detail: `relatório de ${persona} sem \`status: ok\` (erro ou agente substituído)` });
      continue;
    }

    const idadeH = (agora - fs.statSync(md).mtimeMs) / 3_600_000;
    if (policy.maxAgeHours > 0 && idadeH > policy.maxAgeHours) {
      gaps.push({ subject, detail: `relatório de ${persona} com ${Math.round(idadeH)}h (máximo ${policy.maxAgeHours}h)` });
      continue;
    }

    const jsonPath = path.join(dir!, `${persona}.achados.json`);
    const extraido = fs.existsSync(jsonPath)
      ? (JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as ReturnType<typeof extractFindingsBlock>)
      : extractFindingsBlock(texto);
    if (!extraido.ok) {
      gaps.push({ subject, detail: `${persona}: ${extraido.error}`, fix: 'rode `ai verify audit <ID> --agentes` de novo (o relatório precisa do bloco de achados)' });
      continue;
    }

    for (const f of extraido.findings.filter((x) => policy.blockingPriorities.includes(x.prioridade))) {
      const onde = f.arquivo ? ` (${f.arquivo}${f.linha ? `:${f.linha}` : ''})` : '';
      gaps.push({
        subject,
        detail: `${persona} ${f.prioridade}${onde}: ${f.descricao.slice(0, 160)}`,
        fix: 'corrija e rode `ai verify audit <ID> --agentes` de novo, ou `n/a review:<persona>: <motivo>` se o achado não procede',
      });
    }
  }
  return gaps;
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
