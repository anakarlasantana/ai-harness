import type { KiroDemandType } from '../spec/KiroSpec.js';

/**
 * Demanda — o tipo de solicitação e as exigências que ele impõe ao gate.
 *
 * O que muda entre um **Improvement** (59151) e uma **User Story** (69142) não é
 * o formato da spec: é o **que o fechamento exige**. O harness não embute
 * nenhuma dessas regras; ele lê de `.harness/context.json → demands.types` e
 * aplica. Isso mantém o código genérico e o alvo dono da política.
 */

export interface DemandTypeRule {
  /** Etapas obrigatórias: `analise`, `auditoria`, `repro`. */
  requires?: string[];
  /** Onde o laudo de auditoria é gravado. */
  auditDir?: string;
  /** Exige prova de não-regressão (fluxo compartilhado). */
  regressionProof?: boolean;
  /** Exige teste que falha antes da correção. */
  reproProof?: boolean;
  /** Exige tags de prioridade no card (ex.: `P0`). */
  requiredTags?: boolean;
}

export interface DemandConfig {
  ado?: {
    organization?: string;
    project?: string;
    /** Prefixo do título da task filha → repo. */
    defaultRepoByPrefix?: Record<string, string | null>;
  };
  types?: Record<string, DemandTypeRule>;
  specDir?: string;
  naming?: string;
}

export interface DemandContext {
  /** Tipo normalizado (`Improvement`, `User Story`, `Ticket`, `Incident`). */
  type: KiroDemandType;
  /** Regra declarada para esse tipo (vazia quando o alvo não declarou). */
  rule: DemandTypeRule;
  /** Work item de origem, quando conhecido. */
  workItemId?: string;
  title?: string;
  tags: string[];
  areaPath?: string;
  iterationPath?: string;
  /** Cards filhos e o repo que cada um implica. */
  children: { id: string; role: string; repo: string | null }[];
}

/** Normaliza o `System.WorkItemType` do Azure DevOps para o vocabulário daqui. */
export function normalizeDemandType(bruto: string | undefined): KiroDemandType {
  const t = (bruto ?? '').toLowerCase().trim();

  if (t === 'improvement') return 'Improvement';
  if (t === 'user story' || t === 'product backlog item' || t === 'hu') return 'User Story';
  if (t === 'bug' || t === 'ticket') return 'Ticket';
  if (t === 'incident' || t === 'incidente') return 'Incident';

  return 'Desconhecido';
}

/**
 * Extrai o papel da task filha a partir do título (`[DBA]`, `[Backend]`,
 * `[Frontend]`, `[Auditoria]`, `[Análise]`) e resolve o repo pelo mapa do alvo.
 */
export function resolveChildRepo(
  title: string,
  defaultRepoByPrefix: Record<string, string | null> = {},
): { role: string; repo: string | null } {
  const papel = /^\s*\[([^\]]+)\]/.exec(title)?.[1]?.trim();

  if (!papel) return { role: 'indefinido', repo: null };

  // Casa sem diferenciar acento/caixa (o ADO escreve `Análise` e `Analise`).
  const chave = Object.keys(defaultRepoByPrefix).find(
    (k) => normalize(k) === normalize(papel),
  );

  return { role: papel, repo: chave ? (defaultRepoByPrefix[chave] ?? null) : null };
}

/** Monta o contexto de demanda a partir dos dados do card e das filhas. */
export function buildDemandContext(input: {
  workItemType?: string;
  workItemId?: string;
  title?: string;
  tags?: string[];
  areaPath?: string;
  iterationPath?: string;
  children?: { id: string; title: string }[];
  config?: DemandConfig;
}): DemandContext {
  const type = normalizeDemandType(input.workItemType);
  const mapa = input.config?.ado?.defaultRepoByPrefix ?? {};

  return {
    type,
    rule: input.config?.types?.[type] ?? {},
    workItemId: input.workItemId,
    title: input.title,
    tags: input.tags ?? [],
    areaPath: input.areaPath,
    iterationPath: input.iterationPath,
    children: (input.children ?? []).map((c) => {
      const { role, repo } = resolveChildRepo(c.title, mapa);
      return { id: c.id, role, repo };
    }),
  };
}

/** Verifica o que ainda falta para o tipo de demanda permitir o fechamento. */
export function missingDemandRequirements(ctx: DemandContext): string[] {
  const faltando: string[] = [];

  if (ctx.rule.requiredTags && ctx.tags.length === 0) {
    faltando.push(`${ctx.type}: exige tags de prioridade (nenhuma tag no card)`);
  }

  if (ctx.rule.requires?.includes('analise') && !ctx.children.some((c) => c.role.toLowerCase().startsWith('an'))) {
    faltando.push(`${ctx.type}: exige task de [Análise] entre as filhas`);
  }

  if (ctx.rule.requires?.includes('auditoria') && !ctx.children.some((c) => c.role.toLowerCase().startsWith('aud'))) {
    faltando.push(`${ctx.type}: exige task de [Auditoria] entre as filhas`);
  }

  const semRepo = ctx.children.filter((c) => c.role !== 'indefinido' && c.repo === null);
  if (semRepo.length > 0 && ctx.children.length > 0) {
    // Filhas de análise/auditoria não têm repo por natureza: só avisa das outras.
    const produtivas = semRepo.filter((c) => !/^(an|aud)/i.test(c.role));
    for (const c of produtivas) {
      faltando.push(`${ctx.type}: a filha #${c.id} ([${c.role}]) não tem repo mapeado`);
    }
  }

  return faltando;
}

function normalize(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}
