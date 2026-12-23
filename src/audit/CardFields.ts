import fs from 'node:fs';
import path from 'node:path';
import type { ParsedPlan } from './TestPlanParser.js';
import type { PathCoverageReport } from './PathCoverage.js';

/**
 * CardFields — o conteúdo dos 3 campos de QA do card, no formato do IN.
 *
 * FONTE DO FORMATO: `.kiro/steering/preencher-subtask-qa.md` (regra do time).
 *
 *   Custom.PreRequisitos                       → links de dependência + dados necessários
 *   Microsoft.VSTS.TCM.Steps                    → <ol> com ação → resultado esperado
 *   Custom.2f4ff029-8d8a-46f6-bced-3f977f43fae2 → evidências/observações
 *
 * Tudo em HTML (`<ul>`, `<ol>`, `<li>`, `<b>`, `<code>`, `<pre>`, `<a href>`).
 *
 * REGRAS DE ECONOMIA DO GUIA, aplicadas aqui:
 *   - não lê código: usa o plano, o resultado e o diff já coletado;
 *   - UM payload com os 3 campos, para uma única chamada de update;
 *   - campo já preenchido NÃO é sobrescrito (vira `comentario`, não `update`).
 *
 * O harness **não publica**: gera `payload-update.json` e quem chama
 * `update_work_item` é o humano/agente com autorização explícita.
 *
 * Custo: zero crédito.
 */

export interface CardInput {
  id: string;
  title?: string;
  plan: ParsedPlan | null;
  pathCoverage: PathCoverageReport | null;
  /** Resultado por caso (`CT-001: pass`). */
  results: { id: string; result: string; evidence?: string }[];
  /** Arquivos alterados (do diff). */
  files: string[];
  /** Repos e branches auditados. */
  repos: { repo: string; branch?: string; commits?: string[] }[];
  /** Capturas disponíveis (nome do arquivo). */
  captures: string[];
  /** Ambiente (URL, banco). */
  environment?: string;
  /** Perfis necessários (`Super Admin 907`, `Leitor 4`…). */
  profiles: string[];
  /** Pendências abertas do portão. */
  gaps: string[];
  /** Dados necessários para testar (seed, rollback). */
  dataNeeds?: string[];
  /** Links de dependência (tasks/HUs predecessoras). */
  dependencies?: { id: string; title: string }[];
  /**
   * PR(s) criados da branch da demanda. O QA chega ao código pelo card: card sem o link do PR
   * obriga a procurar a branch à mão (regra do time, 22/12/2026). Lido de `pull-request.json`.
   */
  pullRequests?: { repo: string; id: number | string; url: string; target?: string }[];
}

/** Link web de PR do Azure DevOps, GitHub ou GitLab (`/pullrequest/N`, `/pull/N`, `/merge_requests/N`). */
export const PR_LINK_PATTERN = /https?:\/\/\S+\/(pullrequest|pull|merge_requests)\/\d+/i;

/** O campo de evidências traz o link do PR? (sensor da regra "card sempre com o PR da branch"). */
export function hasPullRequestLink(html: unknown): boolean {
  return typeof html === 'string' && PR_LINK_PATTERN.test(html);
}

/** Escapa texto para HTML — o conteúdo vem de arquivos, nunca é confiável. */
function esc(t: string): string {
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** `Custom.PreRequisitos` — o que precisa existir antes de testar. */
export function renderPrerequisitos(input: CardInput): string {
  const l: string[] = ['<ul>'];

  if (input.dependencies && input.dependencies.length > 0) {
    l.push('<li><b>Dependências:</b><ul>');
    for (const d of input.dependencies) {
      l.push(`<li>#${esc(d.id)} — ${esc(d.title)}</li>`);
    }
    l.push('</ul></li>');
  }

  if (input.repos.length > 0) {
    l.push('<li><b>Código a testar:</b><ul>');
    for (const r of input.repos) {
      const commits = r.commits && r.commits.length > 0 ? ` (commits: ${esc(r.commits.join(', '))})` : '';
      l.push(`<li><code>${esc(r.repo)}</code>${r.branch ? ` branch <code>${esc(r.branch)}</code>` : ''}${commits}</li>`);
    }
    l.push('</ul></li>');
  }

  if (input.environment) {
    l.push(`<li><b>Ambiente:</b> <code>${esc(input.environment)}</code></li>`);
  }

  if (input.profiles.length > 0) {
    l.push(`<li><b>Perfis para o teste:</b> ${esc(input.profiles.join(' · '))}</li>`);
  }

  if (input.dataNeeds && input.dataNeeds.length > 0) {
    l.push('<li><b>Dados necessários:</b><ul>');
    for (const d of input.dataNeeds) l.push(`<li>${esc(d)}</li>`);
    l.push('</ul></li>');
  }

  l.push('</ul>');
  return l.join('\n');
}

/** `Microsoft.VSTS.TCM.Steps` — passos imperativos, com resultado esperado. */
export function renderSteps(input: CardInput): string {
  if (!input.plan || input.plan.cases.length === 0) {
    return '<p><i>Sem plano de testes: passos não gerados.</i></p>';
  }

  const l: string[] = ['<ol>'];

  for (const c of input.plan.cases) {
    const caminho = c.path === 'triste' ? 'caminho triste' : c.path === 'feliz' ? 'caminho feliz' : 'regressão';
    const perfil = c.profile ? ` (${esc(c.profile)})` : '';
    l.push(
      `<li><b>${esc(c.id)}</b> — ${esc(c.title || 'caso do plano')} <i>${esc(caminho)}</i>${perfil}: ` +
        `${esc(c.requirements.join(', ') || 'requisito n/d')}` +
        (c.type === 'api' ? ' · conferir status HTTP e corpo da resposta' : '') +
        '</li>',
    );
  }

  l.push('</ol>');
  l.push('<p><b>Resultado esperado:</b> todos os passos acima sem erro, com a evidência correspondente em anexo.</p>');
  return l.join('\n');
}

/** `Custom.2f4ff029-…` — evidências e observações. */
export function renderEvidencias(input: CardInput): string {
  const l: string[] = ['<ul>'];

  // Primeiro item: o PR da branch. Sem ele, o card sai com o aviso e o publish recusa.
  const prs = input.pullRequests ?? [];
  if (prs.length > 0) {
    for (const pr of prs) {
      const alvo = pr.target ? ` → <code>${esc(pr.target)}</code>` : '';
      l.push(`<li><b>Pull Request (${esc(pr.repo)}):</b> <a href="${esc(pr.url)}">#${esc(String(pr.id))}</a>${alvo}</li>`);
    }
  } else {
    l.push('<li><b>Pull Request:</b> ⚠️ não informado — crie o PR da branch e registre em <code>pull-request.json</code></li>');
  }

  const pass = input.results.filter((r) => r.result === 'pass').length;
  l.push(`<li><b>Testes:</b> ${pass}/${input.results.length} caso(s) com resultado registrado</li>`);

  if (input.results.length > 0) {
    l.push('<li><b>Resultado por caso:</b><ul>');
    for (const r of input.results) {
      const icone = r.result === 'pass' ? '✅' : r.result === 'fail' ? '❌' : '⏭️';
      const ev = r.evidence ? ` — <code>${esc(r.evidence)}</code>` : '';
      l.push(`<li>${icone} <code>${esc(r.id)}</code>${ev}</li>`);
    }
    l.push('</ul></li>');
  }

  if (input.files.length > 0) {
    l.push('<li><b>Arquivos alterados:</b><ul>');
    for (const f of input.files.slice(0, 30)) l.push(`<li><code>${esc(f)}</code></li>`);
    if (input.files.length > 30) l.push(`<li>… e mais ${input.files.length - 30}</li>`);
    l.push('</ul></li>');
  }

  if (input.captures.length > 0) {
    l.push('<li><b>Capturas (anexos desta task):</b><ul>');
    for (const c of input.captures) l.push(`<li><a href="${esc(c)}">${esc(c)}</a></li>`);
    l.push('</ul></li>');
  }

  if (input.gaps.length > 0) {
    l.push('<li><b>Pendências conhecidas:</b><ul>');
    for (const g of input.gaps) l.push(`<li>${esc(g)}</li>`);
    l.push('</ul></li>');
  }

  l.push('</ul>');
  return l.join('\n');
}

/** Nomes dos campos do card (do guia do time). */
export const CARD_FIELDS = {
  prerequisitos: 'Custom.PreRequisitos',
  steps: 'Microsoft.VSTS.TCM.Steps',
  evidencias: 'Custom.2f4ff029-8d8a-46f6-bced-3f977f43fae2',
} as const;

/** Payload completo para UMA chamada de `update_work_item`. */
export function renderCardPayload(input: CardInput): Record<string, unknown> {
  return {
    id: Number(input.id),
    fields: {
      [CARD_FIELDS.prerequisitos]: renderPrerequisitos(input),
      [CARD_FIELDS.steps]: renderSteps(input),
      [CARD_FIELDS.evidencias]: renderEvidencias(input),
    },
    _meta: {
      geradoPor: 'ai verify audit --auditar',
      regra: '.kiro/steering/preencher-subtask-qa.md',
      anexos: input.captures,
      publicado: false,
      aviso: 'o harness nao publica: rode update_work_item com autorizacao explicita',
    },
  };
}

/**
 * Versao humana (`comentario-card.md`) — para colar no card ou revisar antes.
 * Nao substitui os 3 campos: e o resumo que qualquer pessoa le.
 */
export function renderCardComment(input: CardInput): string {
  const l: string[] = [];
  const pass = input.results.filter((r) => r.result === 'pass').length;

  l.push(`## QA — ${input.id}${input.title ? ` (${input.title})` : ''}`);
  l.push('');
  l.push(`**Problema:** ${input.title ?? 'ver descricao do card'}`);
  l.push('');
  l.push('**O que foi feito:**');
  for (const r of input.repos) {
    l.push(`- \`${r.repo}\`${r.branch ? ` @ \`${r.branch}\`` : ''}${r.commits?.length ? ` — ${r.commits.join(', ')}` : ''}`);
  }
  if (input.files.length > 0) l.push(`- ${input.files.length} arquivo(s) alterado(s)`);
  l.push('');
  l.push(`**Resultado:** ${pass}/${input.results.length} caso(s) com resultado`);
  if (input.captures.length > 0) l.push(`**Evidencias:** ${input.captures.length} captura(s) anexada(s)`);
  if (input.gaps.length > 0) {
    l.push('');
    l.push('**Pendencias:**');
    for (const g of input.gaps) l.push(`- ${g}`);
  }
  l.push('');
  l.push('**Como testar:** passos em `Microsoft.VSTS.TCM.Steps` (preenchido) e guia completo em `README.md` da auditoria.');
  l.push('');

  return l.join('\n');
}
