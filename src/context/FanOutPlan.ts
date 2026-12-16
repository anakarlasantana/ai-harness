import { STAGE_CONFIG, type StageName } from './stages.js';
import type { Allocation } from './AgentAllocator.js';

/**
 * FanOutPlan — o plano de fan-out (paralelismo multi-agente) de uma etapa.
 *
 * É o *guide* (Böckeler): mostra ANTES de gastar quais agentes rodam, em que
 * modo (paralelo/sequencial) e com qual modelo. Fonte única para o `--dry-run`,
 * o `ai ops alloc` e os checks — duas fontes divergiriam em silêncio.
 *
 * O fan-out nasce de `STAGE_CONFIG[stage].specialists` (lista de caminhos de
 * agente). O modelo de cada especialista vem da alocação declarada em
 * `agents.byStage.<etapa>.specialists[]` (AgentAllocator); sem declaração,
 * herda o modelo do primário (compatível com o comportamento anterior).
 */
export interface SpecialistPlan {
  /** Nome curto do agente (ex.: `security-auditor`). */
  persona: string;
  /** Caminho do agente no template (`agents/developer/security-auditor.json`). */
  agentPath: string;
  /** Modelo resolvido (string vazia = herda o primário). */
  model?: string;
}

export interface FanOutPlan {
  stage: StageName;
  primary: { persona: string; model?: string };
  specialists: SpecialistPlan[];
  /** `true` quando há ≥1 especialista e o modo é paralelo. */
  parallel: boolean;
}

/** Nome curto de um agente a partir do caminho (`.../security-auditor.json`). */
export function personaFromAgentPath(agentPath: string): string {
  return agentPath.split('/').pop()?.replace(/\.json$/, '') ?? agentPath;
}

/**
 * Resolve o plano de fan-out da etapa.
 *
 * @param allocation  alocação do PRIMÁRIO (modelo/tier/effort) já resolvida
 * @param specialistModels  mapa persona→modelo declarado em `agents.byStage.<etapa>.specialists[]`
 * @param sequential  `--sequential`: roda em série (modo econômico)
 */
export function buildFanOutPlan(
  stage: StageName,
  allocation: Pick<Allocation, 'agent' | 'model'>,
  specialistModels: Record<string, string | undefined> = {},
  sequential = false,
): FanOutPlan {
  const cfg = STAGE_CONFIG[stage];
  const agentPaths = cfg?.specialists ?? [];
  const specialists: SpecialistPlan[] = agentPaths.map((agentPath) => {
    const persona = personaFromAgentPath(agentPath);
    return { persona, agentPath, model: specialistModels[persona] };
  });

  return {
    stage,
    primary: { persona: cfg?.persona ?? stage, model: allocation.model },
    specialists,
    parallel: specialists.length > 0 && !sequential,
  };
}

/**
 * Linha legível para o `--dry-run` e o `ai ops alloc`.
 *
 * Ex.: `FAN-OUT (paralelo): primary=code-reviewer (gpt-5.6-luna) + [security-auditor (gpt-5.6-luna), architecture-reviewer (gpt-5.6-luna)]`
 */
export function renderFanOutLine(plan: FanOutPlan): string {
  if (plan.specialists.length === 0) return 'FAN-OUT: nenhum (etapa serial)';
  const modo = plan.parallel ? 'paralelo' : 'sequencial';
  const prim = `${plan.primary.persona} (${plan.primary.model ?? 'herda/dry'})`;
  const esp = plan.specialists
    .map((s) => `${s.persona} (${s.model ?? plan.primary.model ?? 'herda'})`)
    .join(', ');
  return `FAN-OUT (${modo}): primary=${prim} + [${esp}]`;
}
