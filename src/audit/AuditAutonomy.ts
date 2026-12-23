/**
 * AuditAutonomy — o motor que decide a PRÓXIMA ação da auditoria.
 *
 * PROBLEMA MEDIDO (HU 70154): o ciclo do harness era uma sequência de flags
 * que alguém tinha de lembrar de digitar (`--impact → --plan → --run → ...`).
 * Sem ninguém digitando, a auditoria parava e o usuário pedia "continue" a
 * cada etapa (missão §1 itens 6, 7, 8). Não havia quem respondesse "o que
 * falta agora?".
 *
 * SOLUÇÃO: uma função PURA que, a partir do estado dos artefatos, devolve a
 * próxima ação. O loop (`ai verify audit <ID> --autonomous`) só executa o que
 * ela manda e para quando não há mais o que fazer sem intervenção humana.
 *
 * REGRA (missão §4.1): o orquestrador NUNCA considera concluído porque um
 * agente terminou — só avança quando o ARTEFATO muda. E há limites: tentativas,
 * rodadas e orçamento, para não virar ciclo infinito em agente (missão §7).
 */

export type AutonomyAction =
  | 'impact'      // mapa de impacto (diff → rota → tela) ainda não gerado
  | 'plan'        // plano de testes ausente/ inválido
  | 'run'         // há CT obrigatório sem execução
  | 'retest'      // há bug aguardando reteste
  | 'laudo'       // execução existe mas o laudo está velho/ausente
  | 'package'     // o alvo exige o pacote de QA e ele falta ou está velho
  | 'gate'        // portão precisa reavaliar
  | 'publish'     // APROVADA e ainda não publicado no card
  | 'done';       // nada a fazer

export type AutonomyStop = 'none' | 'max-rounds' | 'max-attempts' | 'budget' | 'blocked';

export interface AutonomyState {
  /** Id da demanda. */
  id: string;
  /** Rodada corrente da autonomia. */
  round: number;
  /** Ações já executadas (append-only, para auditoria). */
  history: { round: number; action: AutonomyAction; at: string }[];
  /** Motivo do último stop, se houver. */
  stop?: { where: AutonomyStop; reason: string };
  updatedAt: string;
}

export interface AutonomyInput {
  /** Existe `impacto.md` na pasta da demanda? */
  impactGenerated: boolean;
  /** Plano de testes existe e foi lido (`planned` > 0)? */
  planReady: boolean;
  /** Total de CTs no plano. */
  planned: number;
  /** CTs com resultado registrado. */
  executed: number;
  /** Bugs aguardando reteste (`aguardando-reteste` / `reteste-falhou`). */
  awaitingRetest: number;
  /** Existe `laudo.md` e ele está mais novo que o último resultado? */
  laudoFresh: boolean;
  /** O alvo exige o pacote de QA (`audit.package.required`)? */
  packageRequired?: boolean;
  /** O pacote existe e está em dia com as evidências? */
  packageFresh?: boolean;
  /** Portão já avaliado e ok (sem pendência)? */
  gateOk: boolean;
  /** Já publicado no card? */
  published: boolean;
  /** Veredito atual (só para decidir se publica). */
  state: 'APROVADA' | 'REPROVADA' | 'PENDENTE';
  /** Rodadas já feitas e teto. */
  round: number;
  maxRounds: number;
  /** Tentativas de reteste por bug e teto. */
  maxAttempts: number;
  /** Orçamento de execução esgotado? */
  budgetExhausted: boolean;
  /** Bloqueio externo declarado (ex.: credencial de IA indisponível). */
  blocked?: string;
}

export interface AutonomyDecision {
  action: AutonomyAction;
  /** Por que esta ação agora (vai para o log/histórico). */
  why: string;
  /** Quando a parada não é `done`, o motivo. */
  stop?: { where: AutonomyStop; reason: string };
}

export function nextAction(input: AutonomyInput): AutonomyDecision {
  if (input.blocked) {
    return { action: 'done', why: `bloqueio externo: ${input.blocked}`, stop: { where: 'blocked', reason: input.blocked } };
  }
  if (!input.impactGenerated) {
    return { action: 'impact', why: 'mapa de impacto ainda não gerado' };
  }
  if (!input.planReady || input.planned === 0) {
    return { action: 'plan', why: 'plano de testes ausente ou sem cenários' };
  }
  if (input.executed < input.planned) {
    if (input.round >= input.maxRounds) {
      return {
        action: 'done',
        why: `${input.planned - input.executed} CT(s) sem execução e o teto de ${input.maxRounds} rodada(s) foi atingido`,
        stop: { where: 'max-rounds', reason: 'max-rounds' },
      };
    }
    if (input.budgetExhausted) {
      return {
        action: 'done',
        why: 'orçamento de execução esgotado com CT obrigatório pendente',
        stop: { where: 'budget', reason: 'budget' },
      };
    }
    return { action: 'run', why: `${input.planned - input.executed} CT(s) obrigatório(s) ainda sem execução` };
  }
  if (input.awaitingRetest > 0) {
    if (input.round >= input.maxRounds) {
      return {
        action: 'done',
        why: `${input.awaitingRetest} bug(s) aguardando reteste — teto de rodadas atingido`,
        stop: { where: 'max-attempts', reason: 'max-attempts' },
      };
    }
    return { action: 'retest', why: `${input.awaitingRetest} bug(s) aguardando reteste` };
  }
  if (!input.laudoFresh) {
    return { action: 'laudo', why: 'laudo ausente ou anterior à última execução' };
  }
  if (input.packageRequired && !input.packageFresh) {
    return { action: 'package', why: 'pacote de QA ausente ou anterior às evidências' };
  }
  if (!input.gateOk) {
    return { action: 'gate', why: 'portão ainda com pendência' };
  }
  if (input.state === 'APROVADA' && !input.published) {
    return { action: 'publish', why: 'APROVADA e ainda não publicada no card' };
  }
  if (input.state !== 'APROVADA') {
    return {
      action: 'done',
      why: `nada mais é executável automaticamente: veredito ${input.state} (pendência real — ver bloqueios)`,
      stop: { where: 'blocked', reason: `veredito ${input.state}` },
    };
  }
  return { action: 'done', why: 'ciclo concluído' };
}

export function stateFile(auditDir: string): string {
  return `${auditDir}/autonomy.json`;
}
