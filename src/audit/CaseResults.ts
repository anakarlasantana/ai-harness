import fs from 'node:fs';
import path from 'node:path';

/**
 * CaseResults — o resultado REAL de cada caso de teste.
 *
 * PROBLEMA QUE CORRIGE (defeito medido na revisão do próprio harness): o laudo
 * decidia `pass` quando o id do CT **aparecia** no markdown do laudo. Ou seja:
 * bastava citar "CT-001" para ganhar ✅. Isso é o oposto da tese do projeto —
 * um PASS tem de vir de **execução registrada**, com evidência.
 *
 * CONTRATO: o runner do alvo (ou o `ai verify audit --run`) escreve um JSON por
 * demanda em `audit.run.resultsFile`:
 *
 *   [
 *     { "ct": "CT-001", "status": "pass", "evidence": "e2e-execucao-1.log:42" },
 *     { "ct": "CT-002", "status": "fail", "evidence": "AssertionError…" }
 *   ]
 *
 * Status aceitos: `pass` | `fail` | `inconclusivo` | `bloqueado-por-dado`.
 * Regras duras:
 *   - CT **sem** entrada no arquivo = `inconclusivo` (nunca presumido pass);
 *   - `pass` **sem** `evidence` = rebaixado para `inconclusivo` com nota
 *     (prova que não aponta para nada não é prova);
 *   - CT no arquivo que **não existe** no plano = aviso (resultado órfão).
 */

export type CaseStatus = 'pass' | 'fail' | 'inconclusivo' | 'bloqueado-por-dado';

export interface CaseResultEntry {
  /** Id do caso (`CT-001`). */
  ct: string;
  status: CaseStatus;
  /** Onde está a prova: `arquivo:linha`, resposta HTTP, trecho de saída. */
  evidence?: string;
  /** Nota livre do executor. */
  note?: string;
  durationMs?: number;
  /** Aceite explícito da usuária de uma prova com ressalva (ver `aceiteValido`). */
  acceptance?: { by?: string; date?: string; quote?: string };
}

export interface ResultsRead {
  /** Resultado por CT (só o que foi executado). */
  byCase: Map<string, CaseResultEntry>;
  /** Avisos de leitura (arquivo ausente, JSON inválido, resultado órfão). */
  warnings: string[];
  /** Houve arquivo de resultado? */
  found: boolean;
}

const STATUS_VALIDOS: CaseStatus[] = ['pass', 'fail', 'inconclusivo', 'bloqueado-por-dado'];

/** Lê o arquivo de resultados da demanda. Tolerante: ausência é aviso, não erro. */
export function readCaseResults(auditDir: string, fileName = 'resultado-ct.json'): ResultsRead {
  const arquivo = path.join(auditDir, fileName);
  const byCase = new Map<string, CaseResultEntry>();
  const warnings: string[] = [];

  if (!fs.existsSync(arquivo)) {
    return { byCase, warnings: [`sem ${fileName}: nenhum caso tem resultado de execução`], found: false };
  }

  let bruto: unknown;
  try {
    bruto = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  } catch (err) {
    return {
      byCase,
      warnings: [`${fileName} inválido (${(err as Error).message}); nenhum resultado aplicado`],
      found: false,
    };
  }

  // Aceita array puro ou `{ results: [...] }` (o formato que as sondas já usam).
  const lista = Array.isArray(bruto)
    ? bruto
    : (bruto as { results?: unknown[]; casos?: unknown[] }).results ??
      (bruto as { casos?: unknown[] }).casos ??
      [];

  if (!Array.isArray(lista)) {
    return { byCase, warnings: [`${fileName}: esperava array de casos`], found: false };
  }

  for (const item of lista) {
    const e = item as Partial<CaseResultEntry>;
    if (typeof e.ct !== 'string' || !e.ct.trim()) {
      warnings.push(`${fileName}: entrada sem "ct" ignorada`);
      continue;
    }
    const ct = e.ct.trim();
    const status = (e.status ?? 'inconclusivo') as CaseStatus;

    if (!STATUS_VALIDOS.includes(status)) {
      warnings.push(`${ct}: status "${status}" desconhecido; tratado como inconclusivo`);
      byCase.set(ct, { ct, status: 'inconclusivo', evidence: e.evidence, note: 'status inválido no arquivo' });
      continue;
    }

    // `pass` com RESSALVA não é pass (missão §6: "ressalva não substitui
    // execução"). O laudo da HU 70154 marcou 5 CTs como `pass` com a nota
    // "⚠️ comprovado-com-instrumentação" — e o veredito virou "aprovado com
    // ressalvas". Aqui esse `pass` desce para `inconclusivo` declarado.
    // Exceção única: a usuária aceitou a prova com ressalva por escrito. Vale só com quem, data ISO e a frase
    // literal; o caso continua `pass` e o aceite fica na nota e nos avisos, para o laudo mostrar (Improvement 73700).
    const aceite = aceiteValido(e.acceptance);
    if (status === 'pass' && ressalvaNaNota(e.note) && aceite && e.evidence && e.evidence.trim().length >= 3) {
      warnings.push(`${ct}: "pass" com ressalva aceito por ${aceite.by} em ${aceite.date} ("${aceite.quote.slice(0, 40)}")`);
      byCase.set(ct, { ct, status: 'pass', evidence: e.evidence, note: `${e.note ?? ''} — aceito por ${aceite.by} em ${aceite.date}: "${aceite.quote}"`.trim(), durationMs: e.durationMs, acceptance: aceite });
      continue;
    }

    if (status === 'pass' && ressalvaNaNota(e.note)) {
      warnings.push(`${ct}: "pass" com ressalva (${String(e.note).slice(0, 40)}) — rebaixado para inconclusivo`);
      byCase.set(ct, { ct, status: 'inconclusivo', note: `ressalva: ${e.note ?? ''}`.trim(), evidence: e.evidence });
      continue;
    }

    // `pass` sem evidência não é pass: rebaixa e registra o motivo.
    if (status === 'pass' && (!e.evidence || e.evidence.trim().length < 3)) {
      warnings.push(`${ct}: "pass" sem evidência — rebaixado para inconclusivo`);
      byCase.set(ct, { ct, status: 'inconclusivo', note: 'pass declarado sem evidência', evidence: e.evidence });
      continue;
    }

    byCase.set(ct, { ct, status, evidence: e.evidence, note: e.note, durationMs: e.durationMs });
  }

  return { byCase, warnings, found: true };
}

/** Resultado de um CT: do arquivo ou `inconclusivo` (nunca presumido). */
export function resultFor(ct: string, results: ResultsRead): CaseResultEntry {
  return results.byCase.get(ct) ?? { ct, status: 'inconclusivo', note: 'sem resultado de execução registrado' };
}

/** Avisos de resultado órfão: CT executado que o plano não conhece. */
export function orphanResults(planCaseIds: string[], results: ResultsRead): string[] {
  return [...results.byCase.keys()].filter((ct) => !planCaseIds.includes(ct));
}

/** Escreve o arquivo (usado pelo `--run` quando o alvo não gera sozinho). */
export function writeCaseResults(auditDir: string, entries: CaseResultEntry[], fileName = 'resultado-ct.json'): string {
  fs.mkdirSync(auditDir, { recursive: true });
  const arquivo = path.join(auditDir, fileName);
  fs.writeFileSync(arquivo, `${JSON.stringify(entries, null, 2)}\n`, 'utf8');
  return arquivo;
}

/** Resumo para o CLI/laudo. */
export function summarizeResults(results: ResultsRead): string {
  if (!results.found) return 'sem resultado de execução';
  const contagem = [...results.byCase.values()].reduce<Record<string, number>>((acc, e) => {
    acc[e.status] = (acc[e.status] ?? 0) + 1;
    return acc;
  }, {});
  return Object.entries(contagem)
    .map(([s, n]) => `${s} ${n}`)
    .join(' · ');
}
/** Aceite da usuária: `{ by, date: AAAA-MM-DD, quote }`, os três preenchidos. */
export interface CaseAcceptance { by: string; date: string; quote: string }
export function aceiteValido(a: unknown): CaseAcceptance | null {
  const x = a as Partial<CaseAcceptance> | undefined;
  if (!x || typeof x.by !== 'string' || typeof x.date !== 'string' || typeof x.quote !== 'string') return null;
  if (!x.by.trim() || !x.quote.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(x.date)) return null;
  return { by: x.by.trim(), date: x.date, quote: x.quote.trim() };
}

/** `pass` com nota de ressalva (instrumentação, mock, "não verificado"). */
export function ressalvaNaNota(note: unknown): boolean {
  if (typeof note !== 'string' || note.trim().length === 0) return false;
  // Negação declarada não é ressalva: "sem instrumentação", "sem mock" é justamente a prova limpa.
  // Antes, a palavra bastava e o reteste limpo do CT-038 (HU 70691) era rebaixado para inconclusivo.
  const semNegacao = note.replace(/\b(sem|nenhum[a]?|n[ãa]o usou|n[ãa]o usa|retirad[ao])\s+(a\s+|o\s+)?(instrumenta[çc][ãa]o|mock\w*|stub\w*|simula[çc][ãa]o)/gi, '');
  return /(^|[^a-z])(⚠|⚠️)|comprovado-com-instrumenta|instrumenta[çc][ãa]o|mockad|simulad|n[ãa]o verificado|ressalva/i.test(semNegacao);
}
