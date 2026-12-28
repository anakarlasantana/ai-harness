/**
 * OfficeMeta — eventos de META-AGENTE do fluxo (transição de etapa).
 *
 * `flow@<traceId>` e `stage@<traceId>` são "meta-agentes" que animam a travessia
 * entre salas e a timeline da demanda — NÃO são sessões nem avatares de trabalho.
 * A partir do OFF-002, `OfficeBridge` consulta esta função para não criar sessão
 * fantasma (`readiness-*`) nem `StopFailure` no escritório 3D.
 */
export function isMetaAgent(agentId: string | undefined): boolean {
  return /^(flow|stage)@/.test(String(agentId ?? ''));
}

/**
 * Alerta de política de fluxo (MON-009): `flow@<traceId>` com `persona` =
 * `alerta:<regra>`. No office vira um aviso (`policy_alert`), nunca um erro.
 */
export function policyAlertOf(persona: string | undefined): string | undefined {
  const m = /^alerta:(.+)$/.exec(String(persona ?? '').trim());
  const regra = m?.[1]?.trim();
  return regra ? regra.slice(0, 60) : undefined;
}
