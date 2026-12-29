import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

import { GuardConfigSchema } from './CommandGuard.js';

/**
 * FlowPolicy — o harness avisa (ou recusa) quando o chat sai do combinado (MON-009).
 *
 * POR QUE existe: medido em 23/12/2026 — 563 eventos do orquestrador em `chat`/`auto`,
 * nenhuma delegação, e a spec 73737 aprovada e implementada no mesmo chat sem
 * uma única etapa declarada. A regra de delegar vivia só em prosa (prompt).
 *
 * A POLÍTICA é do alvo (`flow` no `.harness/context.json`); o ALGORITMO é daqui.
 * `mode: off` (default) equivale a desligado; `warn` só registra o alerta e
 * permite a ação; `block` recusa antes da ação (exit 2 no `preToolUse`). O
 * default é `off`: o primeiro uso é `warn`, e `block` é decisão humana depois
 * de medir falso positivo.
 *
 * Regras cobradas:
 *   - `demanda-pequena` não é violação (RN-8 do MON-009): só cobra spec aprovada
 *     quando existe um plano/ spec no alvo para a escrita;
 *   - `code-risco-sem-delegacao`: plano com risco (G2) e `code` executado pelo
 *     chat (sem subagente `harness-*` na sessão) → alerta;
 *   - `revisao-propria`: `review` tocando arquivo que o próprio chat escreveu → alerta;
 *   - `escrita-sem-observacao`: arquivo de produto alterado no turno sem escrita observada
 *     (edição por script/caminho fora do hook) → alerta (CA-7).
 */

export const FlowConfigSchema = z
  .object({
    /** `off` (default) | `warn` | `block`. Policy do alvo. */
    mode: z.enum(['off', 'warn', 'block']).default('off'),
    /** Globs do que é "produto" (escrita que exige spec aprovada). */
    productPaths: z.array(z.string().min(1)).default(['**/*', '!**/*.spec.*', '!**/*.test.*', '!**/*.md']),
    /** Globs do dos testes: revisão e escrita em teste não contam como produto. */
    testPaths: z.array(z.string().min(1)).default(['**/*.spec.*', '**/*.test.*', '**/__tests__/**']),
    /** Guard de comandos/ferramentas/caminhos (`CommandGuard`): política do alvo, modo próprio. */
    guard: GuardConfigSchema.optional(),
  })
  .optional();

export type FlowConfig = z.infer<typeof FlowConfigSchema>;

export interface FlowViolation {
  rule: 'escrita-sem-spec' | 'code-risco-sem-delegacao' | 'revisao-propria' | 'escrita-sem-observacao';
  detail: string;
  fix: string;
}

/** Resultado da avaliação: o que o hook faz com a violação. */
export interface FlowVerdict {
  /** `ok` = nada; `warn` = registra e segue; `block` = recusa (exit 2). */
  action: 'ok' | 'warn' | 'block';
  violations: FlowViolation[];
  /** texto curto para o stderr/aviso do usuario (quando há violação). */
  message: string;
}

/**
 * Avalia as violações contra o modo da política. `off` não avalia (ação ok).
 * A mensagem diz o que aconteceu e como corrigir — não só o erro.
 */
export function evaluateFlowPolicy(mode: 'off' | 'warn' | 'block', violations: FlowViolation[]): FlowVerdict {
  if (mode === 'off' || violations.length === 0) return { action: 'ok', violations, message: '' };
  const linhas = violations.map((v) => `- ${v.rule}: ${v.detail} → ${v.fix}`);
  const cab = mode === 'block' ? 'BLOQUEADO pelo fluxo do harness' : 'AVISO do fluxo do harness';
  return { action: mode === 'block' ? 'block' : 'warn', violations, message: `${cab}:\n${linhas.join('\n')}` };
}

/** Estado da sessão que a política consulta (porta de entrada pura, testável). */
export interface FlowFacts {
  /** id da demanda vinculada à sessão (null = nenhuma). */
  demand: string | null;
  /** há spec aprovada no alvo para essa demanda? */
  specApproved: boolean;
  /** o plano tem risco (G2 exigido)? */
  planHasRisk: boolean;
  /** a sessão já delegou a um agente de etapa (`harness-*`)? */
  delegatedStage: boolean;
  /** a sessão escreveu (ferramenta de escrita ou shell `writing`) em arquivo de produto? */
  wroteProduct: boolean;
  /** a sessão já executou `review`? */
  ranReview: boolean;
  /** arquivos de produto alterados no diff sem escrita observada na sessão (CA-7). */
  unobservedProductChanges: string[];
}

/**
 * As violações da sessão contra as regras do MON-009 (RN-8: demanda pequena passa
 * no chat; só cobra o que tem evidência de demanda no alvo).
 */
export function flowViolations(facts: FlowFacts): FlowViolation[] {
  const v: FlowViolation[] = [];
  if (facts.demand && !facts.specApproved && facts.wroteProduct) {
    v.push({
      rule: 'escrita-sem-spec',
      detail: `escrita em produto na demanda ${facts.demand} sem spec aprovada`,
      fix: 'aprove a spec (`ai spec approve <ID>`) ou faça a demanda pelo `ai build` com `--spec`',
    });
  }
  if (facts.demand && facts.planHasRisk && facts.wroteProduct && !facts.delegatedStage) {
    v.push({
      rule: 'code-risco-sem-delegacao',
      detail: '`code` de demanda com risco (G2) executado pelo chat, sem delegação a agente de etapa',
      fix: 'delegue ao agente `harness-code` (subagent) ou use `ai build code <taskId> --spec <ID>`',
    });
  }
  if (facts.wroteProduct && facts.ranReview) {
    v.push({
      rule: 'revisao-propria',
      detail: 'revisão feita pelo próprio agente que escreveu o código',
      fix: 'delegue a `harness-review` (ou rode `ai build review`), que é outro agente',
    });
  }
  if (facts.unobservedProductChanges.length > 0) {
    v.push({
      rule: 'escrita-sem-observacao',
      detail: `arquivo(s) de produto alterado(s) no turno sem escrita observada: ${facts.unobservedProductChanges.slice(0, 5).join(', ')}`,
      fix: 'use a ferramenta de edição/`ai build` para o turno ser rastreado (edição por script escapa do hook)',
    });
  }
  return v;
}

/** Caminho do estado da política por sessão (contadores observados). */
function flowStatePath(cwd: string, session: string): string {
  return path.join(cwd, '.harness', 'state', 'flow', `${session.replace(/[^\w.-]/g, '_')}.json`);
}

/** Contadores observados da sessão (gravados pelo hook). */
export interface FlowSessionState {
  demand: string | null;
  wroteProduct: boolean;
  delegatedStage: boolean;
  ranReview: boolean;
  /** caminhos tocados como produto por ferramenta observada. */
  written: string[];
  /** snapshot do diff no começo do turno (`git diff --name-only`). */
  turnBaseline: string[] | null;
  /** MON-010 CA-5: alertas já emitidos neste turno (chave `regra|etapa`). */
  emitted?: Record<string, boolean>;
}

/** MON-010 CA-5: a chave do alerta (regra+etapa): um alerta por ocorrência no turno. */
export function alertKey(rule: string, stage: string): string {
  return `${rule}|${stage}`;
}

export function readFlowState(cwd: string, session: string): FlowSessionState | null {
  try {
    return JSON.parse(fs.readFileSync(flowStatePath(cwd, session), 'utf8')) as FlowSessionState;
  } catch {
    return null;
  }
}

export function writeFlowState(cwd: string, session: string, st: FlowSessionState): void {
  try {
    const p = flowStatePath(cwd, session);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, `${JSON.stringify(st, null, 2)}\n`, 'utf8');
  } catch {
    // observabilidade: nunca derruba a sessão
  }
}

/**
 * Arquivos de produto alterados agora no git (staged, unstaged e não rastreados).
 * Um alvo multi-repo (a raiz não é git, os repos são subpasta — ex.: `sin.frontend`)
 * devolve caminhos prefixados pelo repo (`sin.frontend/src/x.ts`). [] quando não
 * há git ou git falha; nunca escreve no stderr (o hook é silencioso).
 */
export function productChanges(cwd: string, productPaths: string[]): string[] {
  const incluem = productPaths.filter((g) => !g.startsWith('!')).map(globRegex);
  const excluem = productPaths.filter((g) => g.startsWith('!')).map((g) => globRegex(g.slice(1)));
  const ehProduto = (f: string): boolean => !f.startsWith('.harness/') && !f.startsWith('/tmp/') && incluem.some((r) => r.test(f)) && !excluem.some((r) => r.test(f));

  const status = (dir: string): string[] | null => {
    try {
      const out = execFileSync('git', ['-C', dir, 'status', '--porcelain=v1', '--untracked-files=all'], {
        encoding: 'utf8',
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      return out
        .split('\n')
        .filter(Boolean)
        .map((l) => l.slice(3).trim())
        .filter(Boolean);
    } catch {
      return null;
    }
  };

  const raiz = status(cwd);
  if (raiz !== null) return raiz.filter(ehProduto);

  // raiz não é repo: cada subpasta git imediata é um repo (multi-repo)
  const out: string[] = [];
  let filhos: string[] = [];
  try {
    filhos = fs.readdirSync(cwd, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
  for (const nome of filhos) {
    if (nome === 'node_modules' || nome.startsWith('.')) continue;
    const dir = path.join(cwd, nome);
    if (!fs.existsSync(path.join(dir, '.git'))) continue;
    const arquivos = status(dir) ?? [];
    for (const f of arquivos) {
      const comRepo = `${nome}/${f}`;
      if (ehProduto(comRepo)) out.push(comRepo);
    }
  }
  return out;
}

/** glob → regex (o mesmo conceito do DiffSource, sem importar o módulo de verify). */
export function globRegex(glob: string): RegExp {
  const g = glob.startsWith('!') ? glob.slice(1) : glob;
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i]!;
    if (c === '*') {
      if (g[i + 1] === '*') {
        re += '.*';
        i++;
        if (g[i + 1] === '/') i++;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`(^|/)${re}$`);
}
