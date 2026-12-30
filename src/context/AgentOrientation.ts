/**
 * AgentOrientation — a orientação de afunilamento dos agentes (fonte ÚNICA).
 *
 * Antes: o mesmo texto estava copiado em `KiroAgentSync`, `ClineAgentSync` e
 * `UmbrellaSync` — e divergia entre eles. E o `ai run step` e o `ContextAssembler`
 * (plano interno) não recebiam nada. Agora todo montador de prompt lê daqui.
 *
 * Genérico por construção: fala de CAPACIDADES do harness (`ai ops knowledge show`,
 * `graphify query`, `repo_map`, `tools_search`), nunca de provedor. Quando o
 * provedor tem ferramenta própria de delegação, o nome vem da tabela
 * (`PROVIDER_HOOKS.delegationTools`) — o texto não inventa nome.
 */

/**
 * O funil de afunilamento: do mapa ao arquivo, do mais barato ao mais caro.
 * Vale para qualquer provedor e qualquer alvo.
 */
export const FUNNEL: readonly string[] = [
  '`ai ops knowledge show "<termo>"` — mapa direcional do fluxo (0 crédito).',
  '`graphify query "<pergunta>"` — subgrafo focado, só se o mapa não bastar.',
  '`repo_map` — mapa estrutural do repositório (nativo do harness).',
  '`tools_search` — busca de ferramentas quando houver descoberta sob demanda.',
  'só então ler arquivos: o escopo do plano pode citar um nome solto (sem caminho) — afunile antes de abrir.',
];

/** Regras que o agente recebe em qualquer caminho (chat, plano interno, grafo). */
export const RULES: readonly string[] = [
  'leia e escreva SOMENTE dentro da worktree/escopo da tarefa.',
  'prove com saída real de comando; "compila" não prova nada.',
  'não edite AGENTS.md, steering nem `.harness/context.json` para fazer gate passar.',
  'não faça commit nem push sem pedido explícito.',
  'evite varredura total do repositório: use o funil; para rodar teste, prefira o comando por arquivo (ex.: `vitest run <arquivo>`).',
];

export interface OrientationOptions {
  /** etapa do agente (code, review, ...) — informativo no texto. */
  etapa?: string;
  /** nome da ferramenta de delegação do provedor (virá de PROVIDER_HOOKS), se houver. */
  delegateTool?: string;
}

/**
 * Texto pronto de orientação (fonte única). Montado uma vez por chamador —
 * o custo é uma string; repetir o literal em N arquivos é que pesa.
 */
export function orientationFor(opts: OrientationOptions = {}): string {
  const linhas: string[] = ['## Como afunilar (antes de ler arquivo)'];
  FUNNEL.forEach((l, i) => linhas.push(`${i + 1}. ${l}`));
  linhas.push('', '## Regras');
  for (const r of RULES) linhas.push(`- ${r}`);
  if (opts.delegateTool) {
    linhas.push('', `Para delegar, use a ferramenta \`${opts.delegateTool}\` do provedor.`);
  }
  if (opts.etapa) linhas.push('', `Etapa: ${opts.etapa}.`);
  return linhas.join('\n');
}

/** Uma linha curta (para prompts curtos de etapa). */
export function orientationOneLiner(): string {
  return (
    'Antes de ler arquivos: `ai ops knowledge show "<termo>"` → `graphify query` → ' +
    '`repo_map` → `tools_search`; só então ler. Leia só dentro da worktree/escopo; ' +
    'prove com saída real; não edite AGENTS/steering/context; não commite sem pedido.'
  );
}
