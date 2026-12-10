import fs from 'node:fs';
import path from 'node:path';
import type { ParsedPlan } from './TestPlanParser.js';
import type { PathCoverageReport } from './PathCoverage.js';
import { completenessFor, type RoundsState } from './PackageRounds.js';
import type { MatrixReport } from './EvidenceMatrix.js';

/**
 * AuditReadme — o guia da auditoria, legível por qualquer pessoa.
 *
 * O pedido do mantenedor: "para que qualquer pessoa consiga entender o problema,
 * o que foi feito, como foi feito, ver as evidência e testar".
 *
 * DIVISÃO: as **etapas e os números** vêm do estado real da auditoria (gerado,
 * sempre atualizado); a parte **"como testar à mão"** vem do template do alvo
 * (`.harness/templates/README-auditoria.md`), porque é conhecimento do time e
 * não muda por demanda.
 *
 * Custo: zero crédito.
 */

export interface AuditReadmeInput {
  id: string;
  title?: string;
  auditDir: string;
  plan: ParsedPlan | null;
  pathCoverage: PathCoverageReport | null;
  matrix: MatrixReport;
  rounds: RoundsState | null;
  decision: string;
  gaps: string[];
  files: string[];
  cost: { total: number; fases: Record<string, { entradas: number; total: number }> };
  /** Repo e branch auditados. */
  repo?: string;
  branch?: string;
  /** Seção "como testar à mão" do template do alvo. */
  manual?: string;
}

/** Lê a seção "Como testar" do template do alvo, se existir. */
export function manualTestingFromTemplate(root: string): string {
  const candidatos = [
    path.join(root, '.harness', 'templates', 'README-auditoria.md'),
    path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'templates', 'audit', 'README-auditoria.md'),
  ];

  for (const arquivo of candidatos) {
    if (!fs.existsSync(arquivo)) continue;
    const texto = fs.readFileSync(arquivo, 'utf8');
    const m = /##\s*6\.\s*Como testar[\s\S]*?(?=\n##\s|\n*$)/i.exec(texto);
    if (m?.[0]) return m[0].replace(/^##\s*6\.\s*Como testar[^\n]*\n/i, '').trim();
  }

  return '';
}

/** Renderiza o README da auditoria com os números reais da rodada. */
export function renderAuditReadme(input: AuditReadmeInput): string {
  const l: string[] = [];
  const completude = input.rounds ? completenessFor(input.rounds) : null;
  const rodada = input.rounds?.rounds.at(-1);

  l.push(`# Auditoria da demanda ${input.id}${input.title ? ` — ${input.title}` : ''}`);
  l.push('');
  l.push(`**Estado:** ${completude?.label ?? 'sem rodada registrada'}`);
  l.push(`**Última rodada:** ${rodada ? `${rodada.index} · ${rodada.at.slice(0, 16).replace('T', ' ')}` : '—'}`);
  l.push(`**Custo medido:** ${input.cost.total.toFixed(2)} crédito(s)`);
  l.push(`**Decisão:** \`${input.decision}\``);
  if (input.repo) l.push(`**Repo:** \`${input.repo}\`${input.branch ? ` @ \`${input.branch}\`` : ''}`);
  l.push('');
  l.push('> Este documento responde, para qualquer pessoa: **o que era o problema, o');
  l.push('> que foi feito, como foi feito, como conferir e como testar**.');
  l.push('');
  l.push('---');
  l.push('');

  // ── 1. O problema ─────────────────────────────────────────────────────────
  l.push('## 1. O problema');
  l.push('');
  l.push(input.title ? `**${input.title}**` : '_Ver `spec/<ID>-*/requisito.md`._');
  l.push('');
  if (input.plan) {
    const criterios = [...new Set(input.plan.cases.flatMap((c) => c.requirements))].sort();
    l.push(`**Critérios cobertos pelo plano:** ${criterios.join(', ') || 'nenhum declarado'}`);
  } else {
    l.push('_Plano de testes ausente: a cobertura não pôde ser medida._');
  }
  l.push('');

  // ── 2. O que foi feito ────────────────────────────────────────────────────
  l.push('## 2. O que foi feito');
  l.push('');
  l.push('| Etapa | O que aconteceu | Onde |');
  l.push('| :--- | :--- | :--- |');
  l.push('| Spec | requisito com critérios e `prova:` | `spec/<ID>-*/requisito.md` |');
  l.push(`| Plano de teste | ${input.plan ? `${input.plan.cases.length} caso(s)` : 'ausente'} | \`spec/<ID>-*/plano-de-teste.md\` |`);
  l.push(`| Implementação | ${input.files.length} arquivo(s) alterado(s) | \`${input.repo ?? '<repo>'}\` |`);
  l.push(`| Auditoria | laudo + portão + pacote | esta pasta |`);
  l.push('');

  if (input.files.length > 0) {
    l.push('**Arquivos alterados:**');
    l.push('');
    for (const f of input.files.slice(0, 40)) l.push(`- \`${f}\``);
    if (input.files.length > 40) l.push(`- … e mais ${input.files.length - 40}`);
    l.push('');
  }

  // ── 3. Como foi feito ─────────────────────────────────────────────────────
  l.push('## 3. Como foi feito (passo a passo do harness)');
  l.push('');
  l.push('| # | Etapa | Comando | Artefato |');
  l.push('| :-: | :--- | :--- | :--- |');
  l.push(`| 1 | Spec + esqueleto do plano | \`ai spec new ${input.id} "<título>"\` | \`requisito.md\`, \`plano-de-teste.md\` |`);
  l.push(`| 2 | Implementação (TDD) | \`ai build code T-1 --spec ${input.id} --repo ${input.repo ?? '<repo>'}\` | commits, diff |`);
  l.push('| 3 | Preencher o plano com o código pronto | edição | plano com CTs reais |');
  l.push(`| 4 | Mapa de impacto | \`ai verify audit ${input.id} --impact\` | \`impacto.md\` |`);
  l.push(`| 5 | Medir o plano | \`ai verify audit ${input.id} --plan\` | cobertura feliz/triste |`);
  l.push(`| 6 | Executar e capturar | \`--run\` + Playwright | \`resultado-ct.json\`, \`evidencias/\` |`);
  l.push(`| 7 | Auditar tudo | \`ai verify audit ${input.id} --auditar\` | \`laudo.md\`, \`pacote/\` |`);
  l.push(`| 8 | Corrigir e reauditar | \`--auditar --reauditoria "<motivo>"\` | \`laudo-rodada-N.md\` |`);
  l.push('');

  // ── 4. Resultado por critério ─────────────────────────────────────────────
  l.push('## 4. Resultado por critério');
  l.push('');
  if (input.plan) {
    const porCaminho = input.pathCoverage
      ? `feliz ${input.pathCoverage.feliz.length} · triste ${input.pathCoverage.triste.length} · regressão ${input.pathCoverage.regressao.length}`
      : 'não medida';

    l.push('| Caso | Caminho | Requisito | Tipo |');
    l.push('| :--- | :--- | :--- | :--- |');
    for (const c of input.plan.cases) {
      l.push(`| ${c.id} | ${c.path ?? 'n/d'} | ${c.requirements.join(', ') || 'n/d'} | ${c.rawType || c.type} |`);
    }
    l.push('');
    l.push(`**Cobertura de caminho:** ${porCaminho}`);
  } else {
    l.push('_Sem plano: não há resultado por critério._');
  }
  l.push('');

  // ── 5. Evidências ─────────────────────────────────────────────────────────
  l.push('## 5. Evidências');
  l.push('');
  l.push(`- ${input.matrix.totalCaptures} captura(s) em \`evidencias/\``);
  l.push(`- ${input.matrix.inspected} descrita(s) em \`evidencias/inspecao.md\``);
  if (input.matrix.gaps.length > 0) {
    l.push(`- ⚠ ${input.matrix.gaps.length} lacuna(s) na matriz (tema, largura ou captura faltando)`);
  }
  l.push('');
  l.push('Pacote para o time: `pacote/LEIA-ME.md` e `pacote/evidencias-<ID>.html` (arquivo único).');
  l.push('');

  // ── 6. Como testar à mão ──────────────────────────────────────────────────
  l.push('## 6. Como testar à mão');
  l.push('');
  if (input.manual && input.manual.trim().length > 0) {
    l.push(input.manual.trim());
  } else {
    l.push('_Sem template de teste manual. Crie `.harness/templates/README-auditoria.md` com a seção `## 6. Como testar`.');
  }
  l.push('');

  // ── 7. Pendências ─────────────────────────────────────────────────────────
  l.push('## 7. Pendências');
  l.push('');
  if (input.gaps.length === 0) {
    l.push('- nenhuma pendência aberta');
  } else {
    for (const g of input.gaps) l.push(`- [ ] ${g}`);
  }
  l.push('');
  l.push('Lista viva (com o que já fechou) em `pacote/documentos/pendencias.md`.');
  l.push('');

  // ── 8. Consumo ────────────────────────────────────────────────────────────
  l.push('## 8. Consumo');
  l.push('');
  l.push(`**Total: ${input.cost.total.toFixed(2)} crédito(s)**`);
  l.push('');
  for (const [fase, v] of Object.entries(input.cost.fases)) {
    l.push(`- ${fase}: ${v.entradas} entrada(s) = ${v.total.toFixed(2)}`);
  }
  l.push('');
  l.push('_Medido como unidade × multiplicador de crédito da configuração (`agents.credits`). A CLI do Kiro não devolve consumo por chamada, então este número é proporção, não fatura._');
  l.push('');

  return l.join('\n');
}
