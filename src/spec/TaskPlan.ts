import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SpecCriterion } from './SpecDocument.js';

/**
 * TaskPlanModel de execução: `tarefas.md` da spec.
 *
 * Gramática de uma linha (o que `ai plan create` escreve e o que `plan verify`
 * confere):
 *
 *   - **T-1** · escopo: `backend/x/**` · fronteira: produto · cobre: CA-1, CA-2 · wave: 1
 *   - **T-3** · escopo: `e2e/**` · fronteira: teste · cobre: CA-2 · wave: 2 (depende T-1)
 */
export interface PlanTask {
  id: string;
  escopo: string[];
  fronteira: 'produto' | 'teste' | '?';
  cobre: string[];
  wave: number;
  depende: string[];
  /**
   * Repo da tarefa quando o `tasks.md` separa por seção com repo no cabeçalho
   * (`## Backend — task 72182 · repo \`sin.backend\`` — formato do IN).
   * Sem isso, tarefa de multi-repo perdia o repo e caía em "todos os declarados".
   */
  repo?: string;
}

export interface TaskPlanModel {
  arquivo: string;
  tarefas: PlanTask[];
  /** Hash do arquivo — é o que a aprovação do plano assina. */
  sha: string;
  existe: boolean;
}

const ARQUIVOS_DA_SPEC = new Set(['requisito.md', 'requirements.md', 'design.md', 'desenho.md', 'tasks.md', 'tarefas.md', 'plano-de-teste.md']);

const PADRAO_TESTE = /(^e2e\/)|(\/__tests__\/)|(\.spec\.[jt]sx?$)|(\.test\.[jt]sx?$)/;

/**
 * Arquivos de plano aceitos, em ordem: o do harness (`tarefas.md`, gramática de
 * uma linha) e o do Kiro (`tasks.md`, checklist `- [ ] **T-n — …**`). Ler só o
 * primeiro fazia todo plano escrito no Kiro "não existir" para `plan verify`.
 */
export const PLAN_FILES = ['tarefas.md', 'tasks.md'] as const;

export function parseTaskPlan(pasta: string): TaskPlanModel {
  const arquivo =
    PLAN_FILES.map((f) => path.join(pasta, f)).find((f) => fs.existsSync(f)) ?? path.join(pasta, PLAN_FILES[0]);

  if (!fs.existsSync(arquivo)) {
    return { arquivo, tarefas: [], sha: '', existe: false };
  }

  const texto = fs.readFileSync(arquivo, 'utf8');
  const tarefas: PlanTask[] = [];

  for (const linha of texto.split('\n')) {
    const tarefa = lerLinha(linha);
    if (tarefa) tarefas.push(tarefa);
  }
  if (tarefas.length === 0) tarefas.push(...lerChecklist(texto));

  // Repo por tarefa (cabeçalho `## … repo `X`` — formato do tasks.md do IN).
  const porTarefa = reposPorTarefa(texto);
  for (const t of tarefas) {
    const repo = porTarefa.get(t.id);
    if (repo) t.repo = repo;
  }

  return {
    arquivo,
    tarefas,
    sha: createHash('sha256').update(texto).digest('hex'),
    existe: true,
  };
}

/**
 * `repo` por tarefa quando o `tasks.md` separa por seção e o repo está no
 * cabeçalho (`## Backend — task 72182 · repo `sin.backend`` — formato do IN).
 * Vale para as tarefas seguintes até o próximo cabeçalho com repo.
 */
function reposPorTarefa(texto: string): Map<string, string> {
  const mapa = new Map<string, string>();
  let atual: string | undefined;
  for (const linha of texto.split('\n')) {
    const cab = /^#{1,6}[^\n]*?repo\s+`([A-Za-z0-9_.-]+)`/i.exec(linha);
    if (cab?.[1]) {
      atual = cab[1];
      continue;
    }
    const id =
      /^\s*- \[[ xX]\]\s+\*\*(T-\d+)/.exec(linha)?.[1] ??
      /^\s*- \*\*(T-\d+)\*\*\s*·/.exec(linha)?.[1];
    if (id && atual) mapa.set(id, atual);
  }
  return mapa;
}

/**
 * Checklist do Kiro: `- [ ] **T-n — título.** texto…` com continuação indentada.
 * Infere o que dá para inferir sem inventar: `cobre` = CA-n citados no item;
 * `escopo` = caminhos entre crases; `fronteira` = teste se todo o escopo é
 * teste, produto se nenhum é, `?` se mistura; `wave` = ordem no arquivo (o
 * checklist é sequencial), salvo `wave: n` explícito.
 */
function lerChecklist(texto: string): PlanTask[] {
  const blocos: string[] = [];
  for (const linha of texto.split('\n')) {
    if (/^\s*- \[[ xX]\]\s+\*\*T-\d+/.test(linha)) blocos.push(linha);
    else if (blocos.length && /^\s{2,}\S/.test(linha)) blocos[blocos.length - 1] += ` ${linha.trim()}`;
    else if (blocos.length && linha.trim() === '') blocos.push('');
  }
  return blocos
    .filter(Boolean)
    // Tarefa declarada "(sem código)" (spike, documentação) não entra no plano de execução.
    .filter((bloco) => !/\(sem c[óo]digo\)/i.test(bloco))
    .map((bloco, i) => {
      const id = /\*\*(T-\d+)/.exec(bloco)?.[1] ?? '';
      // Os próprios arquivos da spec (citados como referência) não são escopo.
      const caminhos = [...bloco.matchAll(/`([^`\s]+)`/g)]
        .map((m) => m[1] ?? '')
        .filter((c) => /\//.test(c) || /\.[a-z]{2,4}$/i.test(c))
        .filter((c) => !ARQUIVOS_DA_SPEC.has(path.basename(c)));
      const testes = caminhos.filter((c) => PADRAO_TESTE.test(c));
      const explicita = /wave:\s*(\d+)/i.exec(bloco);
      return {
        id,
        escopo: [...new Set(caminhos)],
        fronteira: caminhos.length === 0 ? '?' : testes.length === caminhos.length ? 'teste' : testes.length === 0 ? 'produto' : '?',
        cobre: [...new Set([...bloco.matchAll(/\bCA-\d+(?:\.\d+)?\b/g)].map((m) => m[0]))],
        wave: explicita ? Number(explicita[1]) : i + 1,
        depende: [],
      } satisfies PlanTask;
    })
    .filter((t) => t.id);
}

function lerLinha(linha: string): PlanTask | null {
  const m = /^- \*\*(T-\d+)\*\*\s*·\s*(.+)$/.exec(linha.trim());
  if (!m?.[1] || !m[2]) return null;

  const tarefa: PlanTask = { id: m[1], escopo: [], fronteira: '?', cobre: [], wave: 0, depende: [] };

  for (const parte of m[2].split('·')) {
    const campo = /^\s*([a-zà-ú]+):\s*(.+)$/i.exec(parte);
    if (!campo?.[1] || !campo[2]) continue;

    const chave = campo[1].toLowerCase();
    const valor = campo[2].trim();

    if (chave === 'escopo') {
      tarefa.escopo = valor
        .split(',')
        .map((p) => p.trim().replace(/`/g, ''))
        .filter(Boolean);
    } else if (chave === 'fronteira') {
      const f = valor.toLowerCase();
      tarefa.fronteira = f.startsWith('produto') ? 'produto' : f.startsWith('teste') ? 'teste' : '?';
    } else if (chave === 'cobre') {
      tarefa.cobre = valor
        .split(',')
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean);
    } else if (chave === 'wave') {
      const n = /\d+/.exec(valor);
      tarefa.wave = n ? Number(n[0]) : 0;
      tarefa.depende = [...valor.matchAll(/T-\d+/g)].map((d) => d[0]);
    }
  }

  return tarefa;
}

/** DoR do plano: o que precisa estar certo antes de o humano decidir. */
export function validateTaskPlan(
  plano: TaskPlanModel,
  criterios: SpecCriterion[],
): { bloqueios: string[]; avisos: string[] } {
  const bloqueios: string[] = [];
  const avisos: string[] = [];

  if (!plano.existe) return { bloqueios: [`nenhum plano (${PLAN_FILES.join(' ou ')}) na spec`], avisos };
  if (plano.tarefas.length === 0) bloqueios.push('nenhuma tarefa (T-n) declarada');

  const ids = new Set(plano.tarefas.map((t) => t.id));
  const cas = new Set(criterios.map((c) => c.id));
  const cobertos = new Set<string>();

  for (const t of plano.tarefas) {
    if (t.escopo.length === 0) bloqueios.push(`${t.id}: sem \`escopo:\``);
    if (t.fronteira === '?') {
      bloqueios.push(
        t.escopo.length
          ? `${t.id}: mistura produto e teste no mesmo escopo — separe (o teste que falha antes vem numa tarefa própria)`
          : `${t.id}: \`fronteira:\` deve ser produto ou teste`,
      );
    }
    if (t.cobre.length === 0) bloqueios.push(`${t.id}: sem \`cobre:\` (critério nenhum)`);
    if (t.wave < 1) bloqueios.push(`${t.id}: \`wave:\` ausente ou inválida`);

    for (const ca of t.cobre) {
      cobertos.add(ca);
      if (!cas.has(ca)) bloqueios.push(`${t.id}: cobre ${ca}, que não existe na spec`);
    }

    const testPaths = t.escopo.filter((p) => PADRAO_TESTE.test(p));

    if (t.fronteira === 'produto' && testPaths.length > 0) {
      bloqueios.push(`${t.id}: fronteira produto não pode tocar ${testPaths.join(', ')}`);
    }

    if (t.fronteira === 'teste' && testPaths.length !== t.escopo.length) {
      bloqueios.push(`${t.id}: fronteira teste só pode tocar e2e/, __tests__ ou *.spec/*.test`);
    }

    for (const dep of t.depende) {
      if (!ids.has(dep)) {
        bloqueios.push(`${t.id}: depende de ${dep}, que não existe`);
        continue;
      }

      const anterior = plano.tarefas.find((x) => x.id === dep);
      if (anterior && anterior.wave >= t.wave) {
        bloqueios.push(`${t.id}: depende de ${dep} (wave ${anterior.wave}) mas está na wave ${t.wave}`);
      }
    }
  }

  for (const ca of criterios) {
    if (!cobertos.has(ca.id)) bloqueios.push(`${ca.id}: nenhuma tarefa cobre (critério órfão)`);
  }

  const waves = new Set(plano.tarefas.map((t) => t.wave));
  if (waves.size === 1 && plano.tarefas.length > 1) {
    avisos.push('todas as tarefas na mesma wave — verifique se há dependência real');
  }

  if (plano.tarefas.length > 10) avisos.push(`${plano.tarefas.length} tarefas — considere dividir a feature`);

  return { bloqueios, avisos };
}

/** G2 (aprovação do plano) só é exigido quando há risco objetivo. */
export function evaluatePlanRisk(plano: TaskPlanModel): { exige: boolean; motivos: string[] } {
  const motivos: string[] = [];

  if (plano.tarefas.length > 3) motivos.push(`${plano.tarefas.length} tarefas (limite 3 sem G2)`);

  for (const t of plano.tarefas) {
    if (t.escopo.some((p) => p.startsWith('packages/contrato'))) {
      motivos.push(`${t.id} toca packages/contrato (contrato de conteúdo)`);
    }

    if (t.escopo.some((p) => /migrations?\/|migracao|migração/i.test(p))) {
      motivos.push(`${t.id} toca migration`);
    }
  }

  return { exige: motivos.length > 0, motivos };
}
