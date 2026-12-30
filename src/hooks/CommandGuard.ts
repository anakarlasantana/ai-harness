import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

import { coversScope, readAuthorizationFile } from '../audit/AuthorizationFile.js';
import { splitShellText } from './ShellSplit.js';

/**
 * CommandGuard — recusa a ação do agente ANTES de ela acontecer, por regras que o ALVO declara.
 *
 * POR QUE existe: a política de fluxo (`FlowPolicy`) cobra spec, delegação e revisão, mas nada
 * impedia `git push`, escrita remota por MCP ou o agente editar o próprio hook. Regra só em prosa
 * ("não edite X") não é regra: o agente a edita. O harness fornece o MOTOR; o que é proibido
 * (comandos, ferramentas, caminhos, frases de autorização) vem de `flow.guard` no
 * `.harness/context.json` do alvo. Nada de produto ou de repositório mora aqui.
 *
 * UM motor para todos os provedores: cada provedor tem nomes de ferramenta e formato de entrada
 * próprios (Kiro: `execute_bash`, `fs_write`, `@srv/acao`; Claude: `Bash`, `Write`, `mcp__srv__acao`).
 * `normalizeGuardCall` converte para uma forma única e as regras do alvo não conhecem o provedor.
 *
 * Decisões:
 *   - `shell` casa o regex em CADA comando simples (`a && b | c` vira 3), sem mascarar aspas:
 *     `bash -c "git push"` tem de ser pego, e um falso positivo custa menos que um furo;
 *   - `requireScope` libera a regra quando o USUÁRIO autorizou (arquivo gravado por hook a partir
 *     da frase dele, ver `AuthorizationFile`). O agente não escreve esse arquivo: ele é sempre
 *     protegido, sem o alvo precisar listá-lo;
 *   - o guard só recusa o que reconhece. O que não reconhece passa (a regra em prosa continua);
 *   - regex inválida reprova na leitura do contrato (zod), não em runtime.
 */

function isValidRegex(text: string): boolean {
  try {
    new RegExp(text);
    return true;
  } catch {
    return false;
  }
}

const RegexText = z.string().min(1).refine(isValidRegex, { message: 'regex inválida' });

export const GuardRuleSchema = z
  .object({
    /** Identificador estável (aparece na mensagem e no log). */
    id: z.string().min(1),
    /** `shell`: comando do shell. `tool`: ferramenta (MCP ou nativa) pelo nome normalizado. */
    on: z.enum(['shell', 'tool']),
    /** shell: regex testado em cada comando simples. */
    pattern: RegexText.optional(),
    /** tool: regex (sem diferenciar maiúsculas) do servidor MCP, quando o nome permite separar. */
    server: RegexText.optional(),
    /**
     * tool: regex (sem diferenciar maiúsculas) da ação. Escreva `(^|_)verbo_objeto$`: alguns
     * provedores não separam servidor de ação e entregam `servidor_verbo_objeto`.
     */
    action: RegexText.optional(),
    /** tool: a regra só vale se TODOS os campos de `tool_input` casam. */
    whenInput: z.record(z.string(), RegexText).optional(),
    /** tool: a regra vale se ALGUM campo de `tool_input` NÃO casa (restrição do que é permitido). */
    requireInput: z.record(z.string(), RegexText).optional(),
    /** shell: se o comando inteiro casa, a regra não vale (ex.: passou pelo resumidor). */
    unless: RegexText.optional(),
    /** Escopo de autorização do usuário que libera esta regra. */
    requireScope: z.string().min(1).optional(),
    /** Sobrescreve o modo do guard para esta regra. */
    mode: z.enum(['warn', 'block']).optional(),
    message: z.string().min(1),
    /** Como fazer certo (aparece na mensagem de bloqueio). */
    fix: z.string().optional(),
  })
  .strict()
  .superRefine((r, ctx) => {
    if (r.on === 'shell' && !r.pattern) ctx.addIssue({ code: 'custom', message: 'regra shell exige pattern', path: ['pattern'] });
    if (r.on === 'tool' && !r.action && !r.server) {
      ctx.addIssue({ code: 'custom', message: 'regra tool exige action ou server', path: ['action'] });
    }
  });

export const GuardConfigSchema = z
  .object({
    /** `off` (default) | `warn` registra e permite | `block` recusa (exit 2). */
    mode: z.enum(['off', 'warn', 'block']).default('off'),
    rules: z.array(GuardRuleSchema).default([]),
    /** Regex de caminhos que o agente não pode alterar (hook, política, autorização...). */
    protectedPaths: z.array(RegexText).default([]),
    protectedMessage: z.string().optional(),
    /** Arquivo de autorização gravado pelo hook da frase do usuário (relativo à raiz do alvo). */
    authorizationFile: z.string().min(1).default('.harness/state/autorizacao'),
    /**
     * Como o hook de `user_prompt_submit` transforma a FRASE DO USUÁRIO em autorização
     * (`PromptAuthorization`). Os regex são testados no texto em minúsculas e sem acento.
     */
    authorization: z
      .object({
        /** Validade de cada escopo, em minutos. */
        minutes: z.number().int().positive().default(60),
        grants: z.array(z.object({ scope: z.string().min(1), phrases: z.array(RegexText).min(1) }).strict()).default([]),
        /** Frases que apagam todas as autorizações. */
        revoke: z.array(RegexText).default([]),
        /** Negações: a mensagem que casa NÃO concede nada ("não autorizo X"). */
        deny: z.array(RegexText).default([]),
        /** Texto extra anexado ao aviso de concessão (regras do alvo para o agente). */
        notice: z.string().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type GuardRule = z.infer<typeof GuardRuleSchema>;
export type GuardConfig = z.infer<typeof GuardConfigSchema>;

/** Chamada de ferramenta, igual para qualquer provedor. */
export interface GuardCall {
  provider: string;
  /** nome bruto da ferramenta */
  tool: string;
  kind: 'shell' | 'write' | 'mcp' | 'other';
  /** servidor MCP (vazio quando o nome não permite separar) */
  server: string;
  /** ação MCP, ou o nome da ferramenta quando não é MCP */
  action: string;
  command: string;
  /** caminhos de DESTINO (não o conteúdo gravado) */
  paths: string[];
  input: Record<string, unknown>;
}

export interface GuardHit {
  rule: string;
  action: 'warn' | 'block';
  message: string;
  fix?: string;
}

export interface GuardVerdict {
  action: 'ok' | 'warn' | 'block';
  hits: GuardHit[];
  message: string;
}

const SHELL_TOOLS = /^(bash|execute_?bash|shell|execute_?command|run_?command|run_?shell_?command|exec)$/i;
const WRITE_TOOLS = /(write|edit|replace|append|patch|insert|create|delete|move|rename|str_?replace)/i;
const PATH_KEYS = /^(path|paths|file|files|file_?path|target_?file|target|destination|dest|new_?path|old_?path|source|dir|directory)$/i;

/** Servidor e ação a partir do nome da ferramenta, quando o provedor os separa. */
function splitMcpName(tool: string): { server: string; action: string } | null {
  // Claude Code: mcp__servidor__acao
  let m = /^mcp__(.+?)__(.+)$/.exec(tool);
  if (m) return { server: m[1]!, action: m[2]! };
  // Kiro CLI: @servidor/acao
  m = /^@([^/]+)\/(.+)$/.exec(tool);
  if (m) return { server: m[1]!, action: m[2]! };
  // Kiro IDE: servidor___acao (com ou sem prefixo mcp_)
  m = /^(?:mcp_)?(.+?)___(.+)$/.exec(tool);
  if (m) return { server: m[1]!, action: m[2]! };
  return null;
}

function collectPaths(node: unknown, out: string[], depth = 0, underPathKey = false): void {
  if (depth > 5 || node === null || node === undefined) return;
  if (typeof node === 'string') {
    if (underPathKey && node.trim()) out.push(node.trim());
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) collectPaths(item, out, depth + 1, underPathKey);
    return;
  }
  if (typeof node === 'object') {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      collectPaths(v, out, depth + 1, underPathKey || PATH_KEYS.test(k));
    }
  }
}

/** Converte o payload de `PreToolUse`/`preToolUse` de qualquer provedor na forma única. */
export function normalizeGuardCall(payload: Record<string, unknown>, provider: string): GuardCall {
  const pre = (payload.preToolUse ?? payload.pre_tool_use) as { toolName?: unknown; toolInput?: unknown } | undefined;
  const tc = (payload.tool_call ?? payload.toolCall) as { name?: unknown; input?: unknown } | undefined;
  const tool = String(pre?.toolName ?? payload.tool_name ?? payload.toolName ?? tc?.name ?? '');
  const rawInput = payload.tool_input ?? payload.toolInput ?? pre?.toolInput ?? tc?.input;
  const input = rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput) ? (rawInput as Record<string, unknown>) : {};

  const mcp = splitMcpName(tool);
  const unsplitMcp = !mcp && /^mcp_/i.test(tool);
  let kind: GuardCall['kind'] = 'other';
  if (mcp || unsplitMcp) kind = 'mcp';
  else if (SHELL_TOOLS.test(tool)) kind = 'shell';
  else if (WRITE_TOOLS.test(tool)) kind = 'write';

  const commandRaw = input.command ?? input.cmd;
  const paths: string[] = [];
  if (kind === 'write') collectPaths(input, paths);

  return {
    provider,
    tool,
    kind,
    server: mcp ? mcp.server : '',
    action: mcp ? mcp.action : unsplitMcp ? tool.replace(/^mcp_/i, '') : tool,
    command: typeof commandRaw === 'string' ? commandRaw : '',
    paths: [...new Set(paths)],
    input,
  };
}

const MUTATORS = new Set(['cp', 'mv', 'rm', 'touch', 'chmod', 'chown', 'ln', 'truncate', 'install', 'rsync', 'unlink', 'shred', 'tee', 'dd']);
const WRAPPERS = new Set(['sudo', 'env', 'command', 'time', 'nice', 'timeout', 'nohup']);
const INTERPRETERS = /^(python[0-9.]*|node|perl|ruby|php)$/;

function firstCommandToken(segment: string): string {
  const tokens = segment.split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < tokens.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i]!) || WRAPPERS.has(tokens[i]!))) i++;
  return path.basename(tokens[i] ?? '');
}

/** O comando simples ALTERA algum caminho protegido? Ler e executar o arquivo é permitido. */
function segmentWritesProtected(segment: string, protectedRe: RegExp[]): boolean {
  if (!protectedRe.some((r) => r.test(segment))) return false;
  const first = firstCommandToken(segment);
  if (/>{1,2}(?!&)\s*\S/.test(segment)) return true;
  if (MUTATORS.has(first)) return true;
  if (/\bsed\s+(-[a-zA-Z]*i|--in-place)/.test(segment)) return true;
  if (INTERPRETERS.test(first) && /(open|write|unlink|remove|rename|copy|rm\b|unlink)/.test(segment)) return true;
  // `bash -c '...'` e `eval`: o texto interno pode gravar
  if (/(^|\s)(bash|sh|zsh)\s+-[a-zA-Z]*c\b|(^|\s)eval\s/.test(segment) && /(>|\b(cp|mv|rm|tee|touch|chmod|ln|truncate)\b|sed\s+-[a-zA-Z]*i)/.test(segment)) {
    return true;
  }
  return false;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stringifyField(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return '';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export interface GuardContext {
  /** raiz do alvo (resolve o arquivo de autorização e caminhos relativos). */
  cwd: string;
  nowSec?: number;
}

/** Avalia a chamada contra a política do alvo. Pura: não lê nada além da autorização. */
export function evaluateGuard(config: GuardConfig | undefined, call: GuardCall, ctx: GuardContext): GuardVerdict {
  const vazio: GuardVerdict = { action: 'ok', hits: [], message: '' };
  if (!config || config.mode === 'off') return vazio;

  const hits: GuardHit[] = [];
  const modo = (r?: GuardRule): 'warn' | 'block' => r?.mode ?? (config.mode === 'block' ? 'block' : 'warn');

  const authFile = path.resolve(ctx.cwd, config.authorizationFile);
  const auth = readAuthorizationFile(path.dirname(authFile), path.basename(authFile));
  const authorized = (scope: string): boolean => coversScope(auth, scope, ctx.nowSec);

  // 1) caminhos protegidos (o arquivo de autorização sempre entra)
  const protectedRe = [...config.protectedPaths.map((p) => new RegExp(p)), new RegExp(escapeRegex(config.authorizationFile))];
  const protegido = config.protectedMessage ?? 'arquivo de controle do harness: o agente lê e executa, não altera';
  if (call.kind === 'write') {
    const alvo = call.paths.find((p) => protectedRe.some((r) => r.test(p.replace(/\\/g, '/'))) || path.resolve(ctx.cwd, p) === authFile);
    if (alvo) hits.push({ rule: 'protected-path', action: modo(), message: protegido });
  }
  if (call.kind === 'shell' && call.command) {
    if (splitShellText(call.command).some((seg) => segmentWritesProtected(seg, protectedRe))) {
      hits.push({ rule: 'protected-path', action: modo(), message: protegido });
    }
  }

  // 2) regras declaradas
  for (const rule of config.rules) {
    if (rule.requireScope && authorized(rule.requireScope)) continue;
    let casou = false;
    if (rule.on === 'shell') {
      if (call.kind !== 'shell' || !call.command) continue;
      if (rule.unless && new RegExp(rule.unless).test(call.command)) continue;
      const re = new RegExp(rule.pattern!);
      casou = splitShellText(call.command).some((seg) => re.test(seg));
    } else {
      if (call.kind === 'shell') continue;
      if (rule.server && !new RegExp(rule.server, 'i').test(call.server || call.tool)) continue;
      if (rule.action && !new RegExp(rule.action, 'i').test(call.action)) continue;
      if (rule.whenInput && !Object.entries(rule.whenInput).every(([k, re]) => new RegExp(re).test(stringifyField(call.input[k])))) continue;
      casou = rule.requireInput
        ? Object.entries(rule.requireInput).some(([k, re]) => !new RegExp(re).test(stringifyField(call.input[k])))
        : true;
    }
    if (casou) hits.push({ rule: rule.id, action: modo(rule), message: rule.message, ...(rule.fix ? { fix: rule.fix } : {}) });
  }

  if (hits.length === 0) return vazio;
  const action = hits.some((h) => h.action === 'block') ? 'block' : 'warn';
  const cab = action === 'block' ? 'BLOQUEADO pelo guard do harness' : 'AVISO do guard do harness';
  const linhas = hits.map((h) => `- [${h.rule}] ${h.message}${h.fix ? ` → ${h.fix}` : ''}`);
  const rodape = action === 'block' ? '\nBloqueado = a ação não aconteceu. Não contorne com outro comando, script ou ferramenta; registre o bloqueio no relatório.' : '';
  return { action, hits, message: `${cab}:\n${linhas.join('\n')}${rodape}` };
}

/** Onde o guard registra o que disparou (relativo à raiz do alvo). */
export const GUARD_LOG = '.harness/logs/command-guard.log';

/**
 * Registra cada disparo do guard para medir falso positivo antes de passar de `warn` a `block`.
 * Uma linha por regra: hora, ação, provedor, tipo da chamada, regra. NUNCA o texto do comando
 * nem o caminho (podem ter segredo ou dado pessoal). Nunca lança.
 */
export function logGuardVerdict(cwd: string, call: GuardCall, verdict: GuardVerdict, now: Date = new Date()): void {
  if (verdict.action === 'ok' || verdict.hits.length === 0) return;
  try {
    const arquivo = path.join(cwd, GUARD_LOG);
    fs.mkdirSync(path.dirname(arquivo), { recursive: true });
    const linhas = verdict.hits.map((h) => [now.toISOString(), h.action, call.provider || '-', call.kind, h.rule].join('\t'));
    fs.appendFileSync(arquivo, `${linhas.join('\n')}\n`, 'utf8');
  } catch {
    // registro é observabilidade: nunca derruba o hook
  }
}
