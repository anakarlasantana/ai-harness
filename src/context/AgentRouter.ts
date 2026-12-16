/**
 * AgentRouter — escolhe a persona mais capacitada para a área tocada.
 *
 * DEFEITO QUE ORIGINOU (AUD-009, não-objetivo deixado em aberto): a alocação
 * escolhia o agente só pela etapa (`agents.byStage`) e pelo tipo de demanda
 * (`agents.byDemand`). A **área do diff** (auth, db/migration, ui, api...) não
 * pesava — e é ela que diz qual persona deve liderar.
 *
 * REGRA: o alvo declara as regras em `.harness/context.json → agents.routing`:
 *   [{ "match": "src/auth/|.*\\.guard\\.ts", "stage": "code", "agent": "security-auditor", "model": "glm-5" }]
 * `match` é um regex sobre os caminhos do diff (ou `area:` para casar a área do mapa).
 * Sem regra que case, vale a persona da etapa (comportamento anterior).
 */

export interface RoutingRule {
  /** Regex sobre o caminho do arquivo (ou o texto da área). */
  match: string;
  /** Etapa à qual a regra se aplica (opcional: qualquer etapa quando ausente). */
  stage?: string;
  /** Persona escolhida. */
  agent?: string;
  /** Modelo próprio da persona (opcional). */
  model?: string;
  /** Explicação (vai para o relatório). */
  why?: string;
}

export interface RoutedPersona {
  agent?: string;
  model?: string;
  /** Regra que casou (`match`), ou `undefined` quando caiu no padrão da etapa. */
  matched?: string;
  why?: string;
}

/**
 * Resolve a persona da etapa pela área tocada.
 *
 * @param stage  etapa do pipeline
 * @param files  caminhos tocados (diff) — string ou lista
 * @param rules  `agents.routing` declarado pelo alvo
 */
export function routePersona(stage: string, files: string[] | string, rules: RoutingRule[] = []): RoutedPersona {
  const lista = Array.isArray(files) ? files : [files];
  for (const r of rules) {
    if (r.stage && r.stage !== stage) continue;
    let re: RegExp;
    try {
      re = new RegExp(r.match);
    } catch {
      continue;
    }
    if (lista.some((f) => re.test(f))) {
      return { agent: r.agent, model: r.model, matched: r.match, why: r.why };
    }
  }
  return {};
}

/** Uma linha legível da decisão (para o `--dry-run` / relatório). */
export function renderRouting(r: RoutedPersona): string {
  if (!r.matched) return 'routing: sem regra (persona da etapa)';
  return `routing: "${r.matched}" → ${r.agent ?? '(agente da etapa)'}${r.model ? ` (${r.model})` : ''}`;
}
