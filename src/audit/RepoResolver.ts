import fs from 'node:fs';
import path from 'node:path';
import { resolveChildRepo } from '../spec/DemandContext.js';

/**
 * RepoResolver — de qual repositório a demanda fala.
 *
 * PROBLEMA REAL (71354): a auditoria escolhia o repo pelo **primeiro
 * diretório git em ordem alfabética** (`kiro-squad-sin`) porque a spec não era
 * encontrada. O resultado foi "a feature ainda não está no código" com o código
 * implementado em `sin.frontend` — e nenhum pacote gerado.
 *
 * SOLUÇÃO: a demanda **declara** seus repos, e o harness lê essa declaração em
 * ordem de confiança:
 *
 *   1. `--repo` explícito (decisão humana, vence tudo);
 *   2. prefixo da task filha (`[Frontend]`, `[Backend]`, `[DBA]`) pelo mapa
 *      `demands.ado.defaultRepoByPrefix` do alvo;
 *   3. `Repo: <nome>` declarado no `tasks.md`/`design.md` da spec;
 *   4. repo único que é git **e** pertence ao mapa declarado;
 *   5. nada — erro com o motivo (nunca um repo qualquer).
 *
 * `sin.sql` só entra com `[DBA]`: a regra é do alvo, não do harness.
 *
 * Custo: zero crédito. Lê arquivo e casa string.
 */

export interface RepoDecision {
  /** Repo escolhido, ou `null` quando não foi possível inferir. */
  repo: string | null;
  /** De onde veio a decisão — sempre impressa, nunca silenciosa. */
  source: 'flag' | 'child-card' | 'spec-text' | 'single-repo' | 'none';
  /** Explicação legível (`filha [Frontend]`, `--repo`, `tasks.md`). */
  detail: string;
  /** Repos citados pela demanda (todas as filhas produtivas). */
  candidates: string[];
  /** Avisos: repo descartado, ambiguidade, prefixo sem mapa. */
  warnings: string[];
}

export interface RepoResolveInput {
  root: string;
  /** Repo explícito (`--repo`). */
  flag?: string;
  /** Mapa do alvo: `{ Frontend: 'sin.frontend', DBA: 'sin.sql', … }`. */
  defaultRepoByPrefix?: Record<string, string | null>;
  /** Repos que o alvo declarou auditáveis (`audit.repos`). */
  declaredRepos?: string[];
  /** Papéis das tasks filhas (`Frontend`, `Backend`, `DBA`, `Auditoria`…). */
  childRoles?: string[];
  /** Pasta da spec, para ler `tasks.md`/`design.md`. */
  specDir?: string | null;
}

/** Repos que nunca são alvo de auditoria de produto (o squad não é produto). */
const NEVER_INFRA = [/^kiro-/, /^\./, /^qa-harness$/];

/**
 * Lê `Repo: sin.frontend` / `Repos: a, b` do texto da spec.
 * É o último recurso antes de desistir — o `tasks.md` escrito pelo humano diz.
 */
export function reposFromSpecText(specDir: string): string[] {
  const arquivos = ['tasks.md', 'design.md', 'requisito.md', 'requirements.md'];
  const achados: string[] = [];

  for (const nome of arquivos) {
    const arquivo = path.join(specDir, nome);
    if (!fs.existsSync(arquivo)) continue;

    let texto = '';
    try {
      texto = fs.readFileSync(arquivo, 'utf8');
    } catch {
      continue;
    }

    // `Repo: sin.frontend` · `Repos: a, b` · `repo \`sin.frontend\``
    for (const m of texto.matchAll(/\bRepos?:?\s*`?([a-z0-9._-]+(?:`?\s*[,/·e]\s*`?[a-z0-9._-]+)*)/gi)) {
      for (const bruto of (m[1] ?? '').split(/[,/·]|\s+e\s+/)) {
        const nome = bruto.replace(/[`\s]/g, '').trim();
        if (nome && /^[a-z][a-z0-9._-]*$/i.test(nome) && !achados.includes(nome)) achados.push(nome);
      }
    }
  }

  return achados;
}

/** Repos citados no cabeçalho de uma spec do Kiro (`repos:`). */
export function reposFromSpecHeader(header: { repos?: string[] } | null): string[] {
  return header?.repos?.filter((r) => typeof r === 'string' && r.trim() !== '') ?? [];
}

/**
 * Resolve o repo da demanda. Não escolhe "algum": quando não sabe, devolve
 * `repo: null` com o motivo — e quem chamou decide se para ou avisa.
 */
export function resolveDemandRepo(input: RepoResolveInput): RepoDecision {
  const warnings: string[] = [];
  const mapa = input.defaultRepoByPrefix ?? {};

  const existeNoWorkspace = (nome: string): boolean => fs.existsSync(path.join(input.root, nome, '.git'));
  const valido = (nome: string): boolean => !NEVER_INFRA.some((re) => re.test(nome));

  // ── 1. flag explícita ──────────────────────────────────────────────────────
  if (input.flag) {
    if (!valido(input.flag)) {
      warnings.push(`--repo ${input.flag} não é repo de produto — use o repo da demanda`);
    }
    return { repo: input.flag, source: 'flag', detail: '--repo', candidates: [input.flag], warnings };
  }

  // ── 2. filhas: `[Frontend]`, `[Backend]`, `[DBA]` ─────────────────────────
  const candidatos: string[] = [];
  const origemFilha: string[] = [];

  for (const papel of input.childRoles ?? []) {
    const { role, repo } = resolveChildRepo(`[${papel}]`, mapa);
    if (repo && valido(repo) && !candidatos.includes(repo)) {
      candidatos.push(repo);
      origemFilha.push(`[${role}]`);
    } else if (papel && !repo && !/^(an|aud)/i.test(papel.trim())) {
      warnings.push(`filha [${papel}] não tem repo no mapa demands.ado.defaultRepoByPrefix`);
    }
  }

  if (candidatos.length > 0) {
    const escolhido = candidatos[0] as string;

    // `[DBA]` exige auditoria separada no repo de banco **sempre**, inclusive
    // quando é a única filha: script de banco não roda no ambiente da
    // aplicação. O nome do repo vem do mapa do alvo, nunca do código.
    const temDba = origemFilha.some((o) => /dba/i.test(o));
    if (temDba) {
      const repoDba = mapa['DBA'] ?? 'o repo de DBA';
      warnings.push(`a demanda tem [DBA]: audite ${repoDba} separadamente antes de fechar`);
    }

    if (candidatos.length > 1) {
      warnings.push(
        `demanda toca ${candidatos.length} repos (${candidatos.join(', ')}) — auditando ${escolhido}; use --repo para trocar`,
      );
    }

    return {
      repo: escolhido,
      source: 'child-card',
      detail: `filha ${origemFilha.join(', ')}`,
      candidates: candidatos,
      warnings,
    };
  }

  // ── 3. texto da spec (`Repo: sin.frontend`) ───────────────────────────────
  if (input.specDir) {
    const doTexto = reposFromSpecText(input.specDir).filter(
      (r) => valido(r) && (existeNoWorkspace(r) || (input.declaredRepos ?? []).includes(r)),
    );
    if (doTexto.length > 0) {
      const escolhido = doTexto[0] as string;
      if (doTexto.length > 1) {
        warnings.push(`spec cita ${doTexto.length} repos (${doTexto.join(', ')}) — auditando ${escolhido}`);
      }
      return {
        repo: escolhido,
        source: 'spec-text',
        detail: `spec declara ${doTexto.join(', ')}`,
        candidates: doTexto,
        warnings,
      };
    }
  }

  // ── 4. repo único declarado e presente ────────────────────────────────────
  const declarados = (input.declaredRepos ?? []).filter((r) => valido(r) && existeNoWorkspace(r));
  if (declarados.length === 1 && declarados[0]) {
    warnings.push(`repo inferido por ser o único auditável: ${declarados[0]}`);
    return {
      repo: declarados[0],
      source: 'single-repo',
      detail: 'único repo auditável do workspace',
      candidates: declarados,
      warnings,
    };
  }

  return {
    repo: null,
    source: 'none',
    detail: 'sem --repo, sem filha com prefixo mapeado e sem repo declarado na spec',
    candidates: [],
    warnings,
  };
}

/** Linha para imprimir ao usuário: sempre diz o repo e o porquê. */
export function formatRepoDecision(d: RepoDecision): string {
  if (!d.repo) return `repo: NÃO RESOLVIDO (${d.detail})`;
  return `repo: ${d.repo} (fonte: ${d.detail})`;
}
