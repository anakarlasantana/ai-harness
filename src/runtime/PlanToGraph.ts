/**
 * PHASE-03 U3 — `PlanToGraph`: plano aprovado (`tarefas.md`/`tasks.md`) → grafo.
 *
 * Usa o `parseTaskPlan` (mesma gramática do `plan verify`), que já lê `escopo`,
 * `fronteira`, `cobre`, `wave` e `depende` — inclusive do checklist do Kiro
 * (sem `wave` explícito; vira a ordem do arquivo). Não inventa campo.
 */
import fs from 'node:fs';
import type { PlanTask, TaskPlanModel } from '../spec/TaskPlan.js';
import { TaskGraph, type TaskNode, type VerifierSpec } from './TaskGraph.js';

export interface PlanToGraphOptions {
  /** `repos` tocados (multi-repo); default: derivado do escopo (`<repo>/...`). */
  repos?: string[];
  /** Verificador por tarefa; default: sem comandos, exige diff dentro do escopo. */
  verifier?: (t: PlanTask) => VerifierSpec;
  maxAttempts?: number;
}

/** Deriva os repositórios do escopo: o primeiro segmento quando é `repo/...`.
 * Quando o alvo declara `declaredRepos`, só marca o segmento que é repo
 * declarado (o tasks.md do IN usa caminho relativo `src/...`, sem prefixo) — e
 * nesse caso os repos da tarefa são os declarados. */
function reposFromEscopo(escopo: string[], declaredRepos?: string[]): string[] {
  const declarados = new Set(declaredRepos ?? []);
  const out = new Set<string>();
  for (const e of escopo) {
    const seg = e.split('/')[0];
    if (seg && seg !== '**' && !seg.includes('*') && (declarados.size === 0 || declarados.has(seg))) out.add(seg);
  }
  if (out.size === 0 && declarados.size > 0) for (const d of declarados) out.add(d);
  return [...out];
}

/** Lê o repo declarado no cabeçalho do plano (`Repo: sin.frontend` — formato do IN). */
function repoFromPlan(plano: TaskPlanModel): string[] {
  try {
    const texto = fs.readFileSync(plano.arquivo, 'utf8');
    const m = /(?:^|[^A-Za-z])Repo:\s*`?([A-Za-z0-9_.-]+)`?/i.exec(texto);
    return m?.[1] ? [m[1]] : [];
  } catch {
    return [];
  }
}

export function planToGraph(plano: TaskPlanModel, trace: string, opts: PlanToGraphOptions = {}): TaskGraph {
  const nodes: TaskNode[] = plano.tarefas.map((t) => ({
    id: t.id,
    goal: t.id,
    dependsOn: [...t.depende],
    scope: [...t.escopo],
    boundary: t.fronteira,
    covers: [...t.cobre],
    // `t.repo` (cabeçalho de seção do tasks.md) vence: é o repo da TAREFA.
    // Sem ele, `Repo:` do plano (global) e, por fim, o escopo/declarados.
    repos: opts.repos ?? (t.repo ? [t.repo] : repoFromPlan(plano).length > 0 ? repoFromPlan(plano) : reposFromEscopo(t.escopo, (opts as { declaredRepos?: string[] }).declaredRepos)),
    verifier: opts.verifier?.(t) ?? { commands: [], requireDiffInScope: true },
    maxAttempts: opts.maxAttempts ?? 2,
    state: 'pending',
    attempts: 0,
    evidence: [],
    updatedAt: new Date().toISOString(),
  }));
  return new TaskGraph(trace, nodes);
}
