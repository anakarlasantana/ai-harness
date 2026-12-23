import fs from 'node:fs';
import path from 'node:path';
import type { DemandContext } from '../spec/DemandContext.js';
import type { KiroCriterion } from '../spec/KiroSpec.js';
import { harnessSpecDirRel, KIRO_SPEC_DIR } from './SpecPaths.js';

/**
 * DemandBriefing — o que o agente precisa saber ANTES de validar uma demanda.
 *
 * PROBLEMA: "valide se o 61317 está finalizado" sem briefing vira leitura
 * superficial. O agente precisa saber o tipo, as tasks filhas e o repo de cada
 * uma, os critérios verificáveis e os comandos que provam cada um.
 *
 * SOLUÇÃO: um documento de ~60 linhas montado a partir do card + da spec, no
 * formato do dossiê do rework. É o "contexto mínimo" aplicado à validação.
 *
 * Fundamento — Lauren Tan, "All Code Is Slop" (pitfall #13):
 *   "Compiling only proves it compiles. Demand real command output, an
 *    interaction video, a read-back of the stored value, or a before-and-after
 *    profile as evidence."
 */

export interface VerificationCommand {
  /** O que este comando prova. */
  prova: string;
  /** Comando executável. */
  command: string;
  /** Repo onde rodar. */
  repo: string;
}

export interface DemandBriefingInput {
  demand: DemandContext;
  criterios: KiroCriterion[];
  /** Spec encontrada (caminho relativo). */
  specPath?: string;
  /** Branch de cada repo, quando conhecida. */
  branches?: Record<string, string>;
  /**
   * Comandos de verificação declarados pelo alvo
   * (`.harness/context.json` → `audit.repos`). Sem isto, o briefing usa o
   * fallback neutro — o harness não conhece repo de produto.
   */
  verificacaoDeclarada?: Record<string, { test?: string; typecheck?: string; lintJson?: string }>;
}

export interface DemandBriefing {
  /** Texto do briefing (≤ 70 linhas). */
  texto: string;
  comandos: VerificationCommand[];
  /** Critérios que ainda não têm prova declarada. */
  semProva: string[];
}

/**
 * Comandos de verificação por repo.
 *
 * HISTÓRICO: esta tabela começou com nomes de repo de um workspace específico
 * embutidos no código — o que viola a regra de genericidade (existia porque o
 * alvo não declarava). Agora a fonte é o `.harness/context.json` do alvo
 * (`audit.repos.<repo>`), e o mapa abaixo é só um fallback neutro por tipo de
 * script, sem nome de produto.
 */
const VERIFICACAO_POR_REPO: Record<string, VerificationCommand[]> = {};

/** Fallback neutro: o que costuma provar "não quebrou" quando o alvo não declara. */
const VERIFICACAO_PADRAO: VerificationCommand[] = [
  { prova: 'compila e tipa', command: 'npm run build', repo: '<repo>' },
  { prova: 'testes unitários', command: 'npm run test', repo: '<repo>' },
];

/** Resolve os comandos de verificação de um repo: contrato do alvo > fallback neutro. */
export function verificacaoDoRepo(
  repo: string,
  declarado?: Record<string, { test?: string; typecheck?: string; lintJson?: string }>,
): VerificationCommand[] {
  const especifico = VERIFICACAO_POR_REPO[repo];
  if (especifico) return especifico;

  const doAlvo = declarado?.[repo];
  if (doAlvo) {
    const cmds: VerificationCommand[] = [];
    if (doAlvo.typecheck) cmds.push({ prova: 'compila e tipa', command: doAlvo.typecheck, repo });
    if (doAlvo.test) cmds.push({ prova: 'testes unitários', command: doAlvo.test, repo });
    if (doAlvo.lintJson) cmds.push({ prova: 'lint', command: doAlvo.lintJson, repo });
    if (cmds.length > 0) return cmds;
  }

  return VERIFICACAO_PADRAO.map((c) => ({ ...c, repo }));
}

export function buildDemandBriefing(input: DemandBriefingInput): DemandBriefing {
  const { demand, criterios } = input;
  const linhas: string[] = [];

  linhas.push(`# Briefing — ${demand.type} ${demand.workItemId ?? ''}`.trim());
  if (demand.title) linhas.push(demand.title);
  linhas.push('');

  linhas.push('## Demanda');
  linhas.push(`tipo: **${demand.type}** · área: ${demand.areaPath ?? '-'} · sprint: ${demand.iterationPath ?? '-'}`);
  if (demand.tags.length > 0) linhas.push(`tags: ${demand.tags.join(', ')}`);
  const exige = demand.rule.requires ?? [];
  if (exige.length > 0) linhas.push(`exige: ${exige.join(', ')}`);
  if (demand.rule.auditDir) linhas.push(`laudo vai em: \`${demand.rule.auditDir}\``);
  linhas.push('');

  if (demand.children.length > 0) {
    linhas.push('## Tasks filhas → repo');
    for (const c of demand.children) {
      linhas.push(`- #${c.id} [${c.role}] → ${c.repo ?? 'sem repo (análise/auditoria)'}`);
    }
    linhas.push('');
  }

  if (input.specPath) {
    linhas.push(`## Spec\n\`${input.specPath}\``);
    linhas.push('');
  }

  linhas.push(`## Critérios (${criterios.length})`);
  const semProva: string[] = [];
  for (const c of criterios.slice(0, 12)) {
    const marca = c.prova ? `→ ${c.prova}` : '→ SEM PROVA';
    if (!c.prova) semProva.push(c.id);
    linhas.push(`- ${c.id} ${marca}`);
    linhas.push(`  ${c.texto.slice(0, 150)}`);
  }
  if (criterios.length > 12) linhas.push(`- … mais ${criterios.length - 12}`);
  linhas.push('');

  const comandos: VerificationCommand[] = [];
  const repos = new Set(demand.children.map((c) => c.repo).filter((r): r is string => Boolean(r)));
  for (const repo of repos) comandos.push(...verificacaoDoRepo(repo, input.verificacaoDeclarada));

  linhas.push('## Prova exigida (pirâmide: código > runtime > prosa)');
  linhas.push('1. `git diff <base>...<branch> --stat` — o que mudou');
  for (const cmd of comandos) linhas.push(`2. \`${cmd.command}\` — ${cmd.prova}`);
  linhas.push('3. trecho literal de código por critério (arquivo:linha)');
  linhas.push('4. screenshot do fluxo quando há UI');
  linhas.push('5. laudo em `' + (demand.rule.auditDir ?? 'qa-harness/laudos') + '`');
  linhas.push('');

  if (input.branches && Object.keys(input.branches).length > 0) {
    linhas.push('## Branches');
    for (const [repo, branch] of Object.entries(input.branches)) {
      linhas.push(`- ${repo}: \`${branch}\``);
    }
    linhas.push('');
  }

  linhas.push('## Regra');
  linhas.push('“Compilou” não prova nada. Sem artefato (saída real, screenshot, valor lido), o critério fica **não verificado**.');

  return { texto: linhas.join('\n'), comandos, semProva };
}

/**
 * Procura a spec da demanda na pasta do Kiro (`.kiro/specs`) e na do harness (`demands.specDir`, padrão `spec/`).
 *
 * DOIS FORMATOS, de propósito: o Kiro escreve `requirements.md`; o
 * `ai spec new` do harness escreve `requisito.md`. Aceitar só o primeiro fazia
 * toda spec criada pelo harness "não existir" — e o efeito era grave: sem spec,
 * o repo da task filha nunca era resolvido e a auditoria caía num repositório
 * alfabético qualquer (`kiro-squad-sin`).
 */
export function findSpecPath(root: string, workItemId: string): string | null {
  const arquivos = ['requirements.md', 'requisito.md'];

  for (const base of [KIRO_SPEC_DIR, harnessSpecDirRel(root)]) {
    const dir = path.join(root, base);
    if (!fs.existsSync(dir)) continue;

    for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entrada.isDirectory() || !entrada.name.includes(workItemId)) continue;
      for (const arquivo of arquivos) {
        const candidato = path.join(dir, entrada.name, arquivo);
        if (fs.existsSync(candidato)) return path.relative(root, candidato);
      }
    }
  }
  return null;
}
