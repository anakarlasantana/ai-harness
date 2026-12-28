import fs from 'node:fs';
import path from 'node:path';

/**
 * ProviderHookTable — ONDE cada provedor de chat lê hooks (MON-007 RN-4).
 *
 * POR QUE existe: o defeito medido em 21/12/2026 foi gravar o hook do Kiro em
 * `.kiro/hooks/*.json`, arquivo que o Kiro CLI não lê (ele só lê o campo `hooks`
 * do JSON de um agente). O `check` aprovava porque só conferia se o arquivo
 * existia. A correção é tratar "onde o provedor lê" como DADO: uma linha por
 * provedor, com o destino, o formato e os eventos. Provedor novo = linha nova,
 * sem `if (provider === …)` espalhado.
 *
 * Nada aqui conhece repositório ou produto: só o contrato público de cada
 * ferramenta de chat.
 */

/** Eventos normalizados do harness que um hook pode disparar. */
export type HookEvent =
  | 'session_start'
  | 'user_prompt_submit'
  | 'tool_call'
  | 'tool_result'
  | 'agent_end'
  | 'agent_error'
  | 'agent_abort'
  /** OFF-001: fim de SESSÃO (fechou o chat/CLI) → `SessionEnd` no office. */
  | 'session_end';

/** Arquivo-script por evento (o nome do arquivo é o evento). Ex.: Cline CLI. */
export interface ScriptDirDestination {
  kind: 'script-dir';
  dir: string;
  /** nome do arquivo → evento normalizado. */
  files: Record<string, HookEvent>;
}

/** Objeto `hooks` mesclado num settings.json. Ex.: Claude Code. */
export interface SettingsJsonDestination {
  kind: 'settings-json';
  path: string;
  /** evento nativo → evento normalizado. */
  events: Record<string, HookEvent>;
  /** eventos nativos de ferramenta (recebem `matcher`). */
  toolEvents: string[];
}

/**
 * Campo `hooks` do JSON de cada agente nomeado. Ex.: Kiro CLI, cujo agente
 * embutido não aceita hooks — por isso o alvo declara um agente padrão.
 */
export interface AgentConfigDestination {
  kind: 'agent-config';
  /** diretório dos agentes do workspace. */
  dir: string;
  /** trigger nativo → evento normalizado. */
  triggers: Record<string, HookEvent>;
  /** triggers de ferramenta (recebem `matcher`). */
  toolTriggers: string[];
  /** onde gravar o agente padrão do workspace (formato do provedor). */
  defaultAgentSetting: { path: string; key: string };
}

export type HookDestination = ScriptDirDestination | SettingsJsonDestination | AgentConfigDestination;

export interface ProviderHookSpec {
  provider: string;
  destination: HookDestination;
  /** ferramentas que delegam a um subagente (MON-007 RN-6). */
  delegationTools: string[];
  /** variável de ambiente com o id da sessão, quando o payload não traz. */
  sessionEnv?: string;
  /** arquivos que versões antigas do harness geravam num destino que o provedor NÃO lê. */
  legacyPaths: string[];
}

export const PROVIDER_HOOKS: Record<string, ProviderHookSpec> = {
  kiro: {
    provider: 'kiro',
    destination: {
      kind: 'agent-config',
      dir: '.kiro/agents',
      triggers: {
        agentSpawn: 'session_start',
        userPromptSubmit: 'user_prompt_submit',
        preToolUse: 'tool_call',
        postToolUse: 'tool_result',
        stop: 'agent_end',
      },
      toolTriggers: ['preToolUse', 'postToolUse'],
      defaultAgentSetting: { path: '.kiro/settings/cli.json', key: 'chat.defaultAgent' },
    },
    delegationTools: ['subagent', 'use_subagent', 'agent_crew'],
    sessionEnv: 'KIRO_SESSION_ID',
    legacyPaths: ['.kiro/hooks/harness-sessao.json', '.kiro/hooks/harness-sessao.sh'],
  },
  cline: {
    provider: 'cline',
    destination: {
      kind: 'script-dir',
      dir: '.clinerules/hooks',
      files: {
        TaskStart: 'session_start',
        UserPromptSubmit: 'user_prompt_submit',
        PreToolUse: 'tool_call',
        PostToolUse: 'tool_result',
        TaskComplete: 'agent_end',
        TaskError: 'agent_error',
        TaskCancel: 'agent_abort',
        TaskResume: 'session_start',
        // OFF-001: o Cline dispara no encerramento do CLI/sessão.
        SessionShutdown: 'session_end',
      },
    },
    // CLN-001: o Cline delega com `spawn_agent` (subagente/agente configurado
    // em `.cline/agents/*.yaml`). Sem isto o hook não registra o delegado
    // (`<agente>@cline`, parentId) como faz para o Kiro (`subagent`).
    delegationTools: ['spawn_agent'],
    legacyPaths: [],
  },
  claude: {
    provider: 'claude',
    destination: {
      kind: 'settings-json',
      path: '.claude/settings.json',
      events: {
        SessionStart: 'session_start',
        UserPromptSubmit: 'user_prompt_submit',
        PreToolUse: 'tool_call',
        PostToolUse: 'tool_result',
        Stop: 'agent_end',
        // OFF-001: fim de sessão (o Claude Code tem SessionEnd no hook).
        SessionEnd: 'session_end',
      },
      toolEvents: ['PreToolUse', 'PostToolUse'],
    },
    delegationTools: ['Task'],
    legacyPaths: [],
  },
};

/** Provedores com mecanismo de hook (os outros ficam só com a regra em texto). */
export function providersWithHook(): string[] {
  return Object.keys(PROVIDER_HOOKS);
}

export function hookSpecOf(provider: string | undefined): ProviderHookSpec | undefined {
  return provider ? PROVIDER_HOOKS[provider.toLowerCase()] : undefined;
}

/** A ferramenta chamada é uma delegação a subagente neste provedor? */
export function isDelegationTool(provider: string | undefined, toolName: string | undefined): boolean {
  const spec = hookSpecOf(provider);
  if (!spec || !toolName) return false;
  const nome = toolName.toLowerCase();
  return spec.delegationTools.some((t) => t.toLowerCase() === nome);
}

/**
 * Nomes dos agentes delegados, lidos do `tool_input` da ferramenta de delegação.
 * Formatos conhecidos: Kiro `subagent` (`stages[].role`/`agent`), Claude Code
 * `Task` (`subagent_type`). A busca é estrutural (chaves conhecidas, em qualquer
 * profundidade) para tolerar variações de versão.
 */
export function delegatedAgents(toolInput: unknown): string[] {
  const nomes: string[] = [];
  const CHAVES = ['subagent_type', 'agent_name', 'agentName', 'agent', 'role'];
  const visitar = (no: unknown, profundidade: number): void => {
    if (profundidade > 4 || no === null || typeof no !== 'object') return;
    if (Array.isArray(no)) {
      for (const item of no) visitar(item, profundidade + 1);
      return;
    }
    const obj = no as Record<string, unknown>;
    for (const chave of CHAVES) {
      const v = obj[chave];
      if (typeof v === 'string' && v.trim()) {
        nomes.push(v.trim());
        break;
      }
    }
    for (const v of Object.values(obj)) if (typeof v === 'object') visitar(v, profundidade + 1);
  };
  visitar(toolInput, 0);
  return [...new Set(nomes)];
}

/**
 * Modelo configurado de um agente nomeado, lido do destino do provedor
 * (Kiro: campo `model` do JSON do agente). Sem arquivo ou sem campo: undefined.
 */
export function agentModelOf(cwd: string, provider: string | undefined, agent: string): string | undefined {
  const spec = hookSpecOf(provider);
  if (!spec || spec.destination.kind !== 'agent-config' || !/^[\w.-]+$/.test(agent)) return undefined;
  try {
    const raw = JSON.parse(
      fs.readFileSync(path.join(cwd, spec.destination.dir, `${agent}.json`), 'utf8'),
    ) as { model?: unknown };
    // `auto` também é informação: o provedor escolhe o modelo a cada turno.
    return typeof raw.model === 'string' && raw.model ? raw.model : undefined;
  } catch {
    return undefined;
  }
}
