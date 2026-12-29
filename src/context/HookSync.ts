import fs from 'node:fs';
import path from 'node:path';

import {
  PROVIDER_HOOKS,
  providersWithHook,
  type AgentConfigDestination,
  type HookEvent,
  type ProviderHookSpec,
  type ScriptDirDestination,
  type SettingsJsonDestination,
} from './ProviderHookTable.js';

/**
 * HookSync — o ACIONAMENTO do harness pela sessão do chat (cross-tool).
 *
 * O guarda-chuva (UmbrellaSync) escreve a REGRA em prosa; o agente só roda
 * `ai …` se obedecer. Os hooks fazem a sessão DISPARAR o harness sozinha.
 *
 * Cada provedor lê hooks num lugar e formato próprios. ONDE é dado
 * (`ProviderHookTable`), não código: este módulo só sabe escrever os três
 * formatos (script por evento, settings.json, campo `hooks` do agente) e todos
 * chamam o MESMO script canônico (`.harness/hook.mjs` → `ai ops hook`).
 *
 * Quem não tem mecanismo de hook (cursor, copilot, codex) fica com a regra; o
 * `check` avisa, não reprova.
 */

export interface HookSyncConfig {
  enabled?: boolean;
  /** provedores declarados (os mesmos de `umbrella.providers`). */
  providers?: string[];
  /**
   * Agente padrão do workspace, para provedores que só aplicam hooks a agente
   * nomeado (Kiro CLI). Vem do contrato do alvo (`umbrella.defaultAgent`).
   */
  defaultAgent?: string;
  /** Prefixo dos agentes gerados pelo harness que também recebem os hooks (default `harness-`). */
  agentPrefix?: string;
  /**
   * Hooks próprios do alvo (arquivos JSON `version: v1`, relativos à raiz) que
   * entram no mesmo destino dos hooks do harness, sem mudar a política deles.
   */
  importHooks?: string[];
}

/** Um arquivo que o adaptador do provedor precisa ter. */
export interface HookFile {
  provider: string;
  /** caminho relativo à raiz do alvo. */
  path: string;
  content: string;
  /** true = arquivo já existia e o conteúdo foi mesclado (JSON/settings). */
  merge: boolean;
  /** modo de execução (scripts precisam de +x). */
  executable?: boolean;
}

export interface HookPlan {
  files: HookFile[];
  /** arquivos gerados por versões antigas num destino que o provedor não lê (removidos no emit). */
  remove: string[];
  /** provedores declarados que não têm mecanismo de hook (só regra). */
  semHook: string[];
  problems: string[];
}

/** O script canônico que os hooks chamam (roda `ai ops hook <evento>`). */
export const HARNESS_HOOK = '.harness/hook.mjs';

/**
 * Comandos que o harness importou para os agentes no último sync. Sem esse
 * registro, tirar um arquivo de `importHooks` deixaria o comando no agente para
 * sempre (o merge o trataria como hook de outro dono).
 */
export const IMPORTED_HOOKS_STATE = '.harness/state/imported-hooks.json';

/** Provedores com mecanismo de hook (os outros: só regra). */
export const PROVIDERS_WITH_HOOK = providersWithHook();

const DEFAULT_PREFIX = 'harness-';

/** Comando do adaptador: chama o script canônico com o evento normalizado. */
export function comandoDoHook(evento: HookEvent, provedor: string, agente?: string, raiz?: string): string {
  const script = raiz ? `"${path.join(raiz, HARNESS_HOOK)}"` : HARNESS_HOOK;
  return `node ${script} ${evento} ${provedor}${agente ? ` ${agente}` : ''}`;
}

/**
 * Script canônico `.harness/hook.mjs` — ponto ÚNICO que todos os provedores
 * chamam. Repassa o payload do stdin para `ai ops hook <evento>`; o harness
 * decide o que fazer. Best-effort: nunca derruba a sessão do chat.
 */
export function renderHookScript(): string {
  return [
    '#!/usr/bin/env node',
    '// .harness/hook.mjs — adaptador único dos hooks de sessão (gerado por `ai ops umbrella sync`).',
    '//',
    '// Cada provedor de chat tem um formato de hook (ver ProviderHookTable no ai-harness).',
    '// TODOS chamam este script: node .harness/hook.mjs <evento> <provedor> [agente].',
    '// Ele repassa o payload do stdin para `ai ops hook`, que normaliza e age (0 crédito).',
    '//',
    '// Best-effort: qualquer erro sai 0 — hook nunca quebra a sessão do chat. Única exceção: o `ai ops hook`',
    '// sair com 2 (recusa deliberada da ação), que é repassado com o motivo.',
    'import { spawnSync } from "node:child_process";',
    'import { readFileSync } from "node:fs";',
    'import path from "node:path";',
    'import { fileURLToPath } from "node:url";',
    '',
    'const aqui = path.dirname(fileURLToPath(import.meta.url));',
    'const raiz = path.resolve(aqui, "..");',
    'const evento = process.argv[2] || "";',
    'const provedor = process.argv[3] || "";',
    'const agente = process.argv[4] || "";',
    'let payload = "";',
    'try { payload = readFileSync(0, "utf8"); } catch { /* stdin vazio */ }',
    '',
    'const cli = process.env.AI_BIN || "ai";',
    'const args = ["ops", "hook", evento, "--cwd", raiz];',
    'if (provedor) args.push("--provider", provedor);',
    'if (agente) args.push("--agent", agente);',
    'const r = spawnSync(cli, args, {',
    '  input: payload,',
    '  encoding: "utf8",',
    '  cwd: raiz,',
    '  timeout: 15000,',
    '});',
    'if (r.stdout) process.stdout.write(r.stdout);',
    '// exit 2 é o contrato de BLOQUEIO dos provedores (Kiro preToolUse, Claude PreToolUse): sem repassar',
    '// o código e o motivo (stderr), o guard e a política de fluxo `block` nunca recusariam nada.',
    'if (r.status === 2) {',
    '  if (r.stderr) process.stderr.write(r.stderr);',
    '  process.exit(2);',
    '}',
    '// PHASE-01A U6 (AUD-017): falha/timeout do `ai` NÃO é mais silenciosa. Se a',
    '// chamada é ESCRITA (heurística inline do ShellCommandClass), falha fechada',
    '// -> exit 2 (bloqueia). Leitura segue em exit 0 (fail-open tolerado).',
    'const classeEscrita = /(^|[\\s"])(sed\\s+-i|tee\\s|mv\\s|cp\\s|rm\\s|chmod\\s|chown\\s|mkdir\\s|touch\\s)|(\\s>\\s|\\s>>\\s)|-i\\s+-e|python[0-9.]*\\s+-|\\bnode\\s+-e\\b/.test(payload || "");',
    'if ((r.status === null || r.error) && classeEscrita) {',
    '  process.stderr.write("AVISO do harness: o `ai ops hook` falhou/expirou e a chamada e escrita; bloqueando (fail-closed).\\n");',
    '  process.exit(2);',
    '}',
    'if (r.stderr) process.stderr.write(r.stderr);',
    'process.exit(0);',
    '',
  ].join('\n');
}

/** Arquivo-script de um provedor `script-dir` (nome = evento; conteúdo = comando). */
function renderScriptHook(spec: ProviderHookSpec, dest: ScriptDirDestination, nome: string): string {
  const evento = dest.files[nome] as HookEvent;
  return [
    '#!/usr/bin/env bash',
    `# ${dest.dir}/${nome} — hook de sessão do ${spec.provider} (gerado por \`ai ops umbrella sync\`).`,
    '# O nome do arquivo É o evento (contrato do provedor). Chama o adaptador canônico; best-effort.',
    'set -uo pipefail',
    'RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"',
    'cd "$RAIZ" || exit 0',
    `exec node "${HARNESS_HOOK}" ${evento} ${spec.provider} 2>/dev/null || true`,
    '',
  ].join('\n');
}

const ehDoHarness = (entrada: unknown): boolean => JSON.stringify(entrada ?? '').includes(HARNESS_HOOK);

/**
 * Mescla os hooks do harness num settings.json SEM apagar os de outro dono.
 * Forma (Claude Code): { hooks: { <Evento>: [ { matcher, hooks: [ { type, command, timeout } ] } ] } }.
 * Idempotente: entradas antigas do harness são substituídas, não duplicadas.
 */
export function mergeSettingsHooks(
  existing: Record<string, unknown> | null,
  dest: SettingsJsonDestination,
  provider: string,
  importados: Record<string, SettingsHookGroup[]> = {},
  importadosAntes: string[] = [],
): Record<string, unknown> {
  const base: Record<string, unknown> = { ...(existing ?? {}) };
  const hooks = { ...((base.hooks as Record<string, unknown>) ?? {}) };
  // comandos que o harness importou (agora ou no sync anterior) saem antes de entrar de novo
  const doAlvo = new Set([
    ...Object.values(importados).flat().flatMap((g) => g.hooks.map((h) => h.command)),
    ...importadosAntes.flatMap((c) => [c, comandoImportadoSettings(c, 'Stop')]),
  ]);
  const ehImportado = (e: unknown): boolean =>
    Array.isArray((e as SettingsHookGroup)?.hooks) && (e as SettingsHookGroup).hooks.some((h) => doAlvo.has(h.command));
  for (const nome of Object.keys(hooks)) {
    if (dest.events[nome] || !Array.isArray(hooks[nome])) continue;
    const resto = (hooks[nome] as unknown[]).filter((e) => !ehImportado(e));
    if (resto.length) hooks[nome] = resto;
    else delete hooks[nome];
  }
  for (const [nome, evento] of Object.entries(dest.events)) {
    const lista = (Array.isArray(hooks[nome]) ? (hooks[nome] as unknown[]) : []).filter((e) => !ehDoHarness(e) && !ehImportado(e));
    lista.push(...(importados[nome] ?? []));
    lista.push({
      matcher: dest.toolEvents.includes(nome) ? '*' : '',
      hooks: [{ type: 'command', command: comandoDoHook(evento, provider), timeout: 20 }],
    });
    hooks[nome] = lista;
  }
  base.hooks = hooks;
  return base;
}

/** Compat: o merge do settings do Claude Code. */
export function mergeClaudeHooks(existing: Record<string, unknown> | null): Record<string, unknown> {
  const dest = PROVIDER_HOOKS.claude?.destination;
  if (!dest || dest.kind !== 'settings-json') return { ...(existing ?? {}) };
  return mergeSettingsHooks(existing, dest, 'claude');
}

/** Hook no formato de objeto do agente (`{ command, matcher?, timeout_ms }`). */
interface AgentHookEntry {
  command: string;
  matcher?: string;
  timeout_ms?: number;
}

/** Grupo de hook no formato do settings.json (Claude Code). */
export interface SettingsHookGroup {
  matcher: string;
  hooks: Array<{ type: 'command'; command: string; timeout?: number }>;
}

/**
 * Comando de um hook importado no settings.json. O formato `v1` é o do Kiro, e os protocolos diferem
 * em um ponto: no `Stop`, o Kiro continua o turno com exit 1; o Claude Code só continua com exit 2
 * (exit 1 lá é erro não bloqueante). Sem traduzir, o fechamento do alvo deixaria de forçar o review.
 * O `PreToolUse` já é igual nos dois (exit 2 recusa) e não muda.
 */
export function comandoImportadoSettings(command: string, trigger?: string): string {
  if (trigger !== 'Stop') return command;
  return `${command}; c=$?; [ "$c" -eq 1 ] && exit 2; exit "$c"`;
}

/**
 * Converte os hooks `version: v1` do alvo para grupos do settings.json, pelo nome do evento
 * nativo (o `v1` já usa os nomes do Claude: SessionStart, UserPromptSubmit, PreToolUse, Stop).
 */
export function importV1HooksForSettings(
  abs: string,
  events: Record<string, HookEvent>,
): Record<string, SettingsHookGroup[]> {
  const saida: Record<string, SettingsHookGroup[]> = {};
  let doc: { hooks?: unknown } | null = null;
  try {
    doc = JSON.parse(fs.readFileSync(abs, 'utf8')) as { hooks?: unknown };
  } catch {
    return saida;
  }
  const nativos = Object.keys(events);
  for (const h of Array.isArray(doc?.hooks) ? doc.hooks : []) {
    const item = h as { trigger?: string; matcher?: string; enabled?: boolean; timeout?: number; action?: { type?: string; command?: string; timeout?: number } };
    if (item.enabled === false || item.action?.type !== 'command' || !item.action.command || !item.trigger) continue;
    const evento = nativos.find((t) => t.toLowerCase() === item.trigger!.toLowerCase());
    if (!evento) continue;
    const timeout = item.action.timeout ?? item.timeout;
    (saida[evento] ??= []).push({
      matcher: item.matcher ?? '',
      hooks: [{ type: 'command', command: comandoImportadoSettings(item.action.command, evento), ...(typeof timeout === 'number' ? { timeout } : {}) }],
    });
  }
  return saida;
}

/**
 * Converte um arquivo de hook `version: v1` (o formato que o alvo já usa em
 * `.kiro/hooks/*.json`) para entradas por trigger do agente. Só `action.type
 * = command`; o resto é ignorado (não é o harness que decide a política).
 */
export function importV1Hooks(
  abs: string,
  triggers: Record<string, HookEvent>,
): Record<string, AgentHookEntry[]> {
  const saida: Record<string, AgentHookEntry[]> = {};
  let doc: { hooks?: unknown } | null = null;
  try {
    doc = JSON.parse(fs.readFileSync(abs, 'utf8')) as { hooks?: unknown };
  } catch {
    return saida;
  }
  const nativos = Object.keys(triggers);
  for (const h of Array.isArray(doc?.hooks) ? doc.hooks : []) {
    const item = h as { trigger?: string; matcher?: string; enabled?: boolean; timeout?: number; action?: { type?: string; command?: string } };
    if (item.enabled === false || item.action?.type !== 'command' || !item.action.command || !item.trigger) continue;
    const alvo = item.trigger.toLowerCase() === 'sessionstart' ? 'agentSpawn' : item.trigger;
    const trigger = nativos.find((t) => t.toLowerCase() === alvo.toLowerCase());
    if (!trigger) continue;
    const timeout = (item.action as { timeout?: number }).timeout ?? item.timeout;
    (saida[trigger] ??= []).push({
      command: item.action.command,
      ...(item.matcher ? { matcher: item.matcher } : {}),
      ...(typeof timeout === 'number' ? { timeout_ms: timeout * 1000 } : {}),
    });
  }
  return saida;
}

/**
 * Bloco `hooks` de um agente nomeado: os do harness (todos os triggers) mais
 * os importados do alvo. Puro: a raiz entra no comando para o hook funcionar
 * mesmo se a sessão abrir num subdiretório.
 */
export function agentHooksBlock(
  dest: AgentConfigDestination,
  provider: string,
  agent: string,
  raiz: string,
  importados: Record<string, AgentHookEntry[]> = {},
): Record<string, AgentHookEntry[]> {
  const bloco: Record<string, AgentHookEntry[]> = {};
  for (const [trigger, evento] of Object.entries(dest.triggers)) {
    bloco[trigger] = [
      ...(importados[trigger] ?? []),
      {
        command: comandoDoHook(evento, provider, agent, raiz),
        ...(dest.toolTriggers.includes(trigger) ? { matcher: '*' } : {}),
        timeout_ms: 20000,
      },
    ];
  }
  return bloco;
}

/** Mescla o bloco no JSON do agente, preservando hooks de outro dono. */
export function mergeAgentHooks(
  agentJson: Record<string, unknown>,
  bloco: Record<string, AgentHookEntry[]>,
  importados: Record<string, AgentHookEntry[]> = {},
  importadosAntes: string[] = [],
): Record<string, unknown> {
  const comandosImportados = new Set([...Object.values(importados).flat().map((e) => e.command), ...importadosAntes]);
  const atuais = (agentJson.hooks && typeof agentJson.hooks === 'object' && !Array.isArray(agentJson.hooks)
    ? agentJson.hooks
    : {}) as Record<string, unknown>;
  const hooks: Record<string, unknown> = {};
  for (const [trigger, lista] of Object.entries(atuais)) {
    const outros = (Array.isArray(lista) ? lista : []).filter(
      (e) => !ehDoHarness(e) && !comandosImportados.has((e as AgentHookEntry).command),
    );
    if (outros.length) hooks[trigger] = outros;
  }
  for (const [trigger, lista] of Object.entries(bloco)) {
    hooks[trigger] = [...((hooks[trigger] as unknown[]) ?? []), ...lista];
  }
  return { ...agentJson, hooks };
}

const DEFAULT_PROVIDERS = ['kiro', 'cline', 'cursor', 'claude', 'copilot'];

function providersOf(config: HookSyncConfig = {}): string[] {
  const list = config.providers?.length ? config.providers : DEFAULT_PROVIDERS;
  return [...new Set(list.map((p) => p.toLowerCase()))];
}

function lerJson(abs: string): Record<string, unknown> | null {
  try {
    return JSON.parse(fs.readFileSync(abs, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export class HookSync {
  constructor(
    private readonly cwd: string,
    private readonly config: HookSyncConfig = {},
  ) {}

  private get prefix(): string {
    return this.config.agentPrefix ?? DEFAULT_PREFIX;
  }

  /** Agentes nomeados que recebem os hooks: o padrão + os gerados pelo harness. */
  private namedAgents(dest: AgentConfigDestination): string[] {
    const dir = path.join(this.cwd, dest.dir);
    let nomes: string[] = [];
    try {
      nomes = fs
        .readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.slice(0, -'.json'.length))
        .filter((n) => n.startsWith(this.prefix));
    } catch {
      nomes = [];
    }
    if (this.config.defaultAgent) nomes.unshift(this.config.defaultAgent);
    return [...new Set(nomes)];
  }

  /** Comandos importados no sync anterior (para remover o que saiu de `importHooks`). */
  private importadosAntes(): string[] {
    const atual = lerJson(path.join(this.cwd, IMPORTED_HOOKS_STATE));
    return Array.isArray(atual?.commands) ? (atual.commands as unknown[]).filter((c): c is string => typeof c === 'string') : [];
  }

  private importados(dest: AgentConfigDestination): Record<string, AgentHookEntry[]> {
    const todos: Record<string, AgentHookEntry[]> = {};
    for (const rel of this.config.importHooks ?? []) {
      for (const [t, lista] of Object.entries(importV1Hooks(path.join(this.cwd, rel), dest.triggers))) {
        (todos[t] ??= []).push(...lista);
      }
    }
    return todos;
  }

  /** Plano determinístico (0 crédito): arquivos de hook por provedor. */
  plan(): HookPlan {
    const files: HookFile[] = [];
    const remove: string[] = [];
    const semHook: string[] = [];
    const problems: string[] = [];

    files.push({
      provider: 'harness',
      path: HARNESS_HOOK,
      content: renderHookScript(),
      merge: fs.existsSync(path.join(this.cwd, HARNESS_HOOK)),
      executable: true,
    });

    for (const provider of providersOf(this.config)) {
      const spec = PROVIDER_HOOKS[provider];
      if (!spec) {
        semHook.push(provider);
        continue;
      }
      for (const rel of spec.legacyPaths) {
        if (fs.existsSync(path.join(this.cwd, rel))) remove.push(rel);
      }
      const dest = spec.destination;

      if (dest.kind === 'script-dir') {
        for (const nome of Object.keys(dest.files)) {
          const rel = `${dest.dir}/${nome}`;
          files.push({
            provider,
            path: rel,
            content: renderScriptHook(spec, dest, nome),
            merge: fs.existsSync(path.join(this.cwd, rel)),
            executable: true,
          });
        }
      }

      if (dest.kind === 'settings-json') {
        const abs = path.join(this.cwd, dest.path);
        const existente = fs.existsSync(abs) ? lerJson(abs) : null;
        // os mesmos hooks do alvo que o Kiro recebe (`umbrella.importHooks`): os provedores ficam iguais
        const importados: Record<string, SettingsHookGroup[]> = {};
        for (const rel of this.config.importHooks ?? []) {
          for (const [e, lista] of Object.entries(importV1HooksForSettings(path.join(this.cwd, rel), dest.events))) {
            (importados[e] ??= []).push(...lista);
          }
        }
        files.push({
          provider,
          path: dest.path,
          content: `${JSON.stringify(mergeSettingsHooks(existente, dest, provider, importados, this.importadosAntes()), null, 2)}\n`,
          merge: existente !== null,
        });
      }

      if (dest.kind === 'agent-config') {
        if (!this.config.defaultAgent) {
          problems.push(
            `${provider}: o provedor só aplica hooks a agente nomeado — declare umbrella.defaultAgent no .harness/context.json`,
          );
        }
        const importados = this.importados(dest);
        const antes = this.importadosAntes();
        for (const agent of this.namedAgents(dest)) {
          const rel = `${dest.dir}/${agent}.json`;
          const atual = lerJson(path.join(this.cwd, rel));
          if (!atual) {
            if (agent === this.config.defaultAgent) {
              problems.push(`${provider}: agente padrão "${agent}" não existe em ${dest.dir}/ (gere os agentes antes)`);
            }
            continue;
          }
          const bloco = agentHooksBlock(dest, provider, agent, this.cwd, importados);
          files.push({
            provider,
            path: rel,
            content: `${JSON.stringify(mergeAgentHooks(atual, bloco, importados, antes), null, 2)}\n`,
            merge: true,
          });
        }
        const comandos = [...new Set(Object.values(importados).flat().map((e) => e.command))].sort();
        if (comandos.length || antes.length) {
          files.push({
            provider,
            path: IMPORTED_HOOKS_STATE,
            content: `${JSON.stringify({ commands: comandos }, null, 2)}\n`,
            merge: antes.length > 0,
          });
        }
        if (this.config.defaultAgent) {
          const relSettings = dest.defaultAgentSetting.path;
          const atual = lerJson(path.join(this.cwd, relSettings)) ?? {};
          files.push({
            provider,
            path: relSettings,
            content: `${JSON.stringify({ ...atual, [dest.defaultAgentSetting.key]: this.config.defaultAgent }, null, 2)}\n`,
            merge: fs.existsSync(path.join(this.cwd, relSettings)),
          });
        }
      }
    }

    return { files, remove, semHook, problems };
  }

  /** Grava (ou mescla) os arquivos de hook e remove os de destino que o provedor não lê. */
  emit(): HookPlan {
    const result = this.plan();
    for (const f of result.files) {
      const abs = path.join(this.cwd, f.path);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, f.content, 'utf8');
      if (f.executable) {
        try {
          fs.chmodSync(abs, 0o755);
        } catch {
          // FS sem permissão de chmod: não impede a escrita.
        }
      }
    }
    for (const rel of result.remove) {
      try {
        fs.rmSync(path.join(this.cwd, rel), { force: true });
      } catch {
        // sem permissão: o check aponta o arquivo
      }
    }
    return result;
  }

  /**
   * Gate: cada provedor declarado com hook tem o hook NO LUGAR QUE ELE LÊ?
   * Provedor sem mecanismo de hook só avisa. Sem `.harness/`, não exige nada.
   */
  check(): { ok: boolean; problems: string[]; avisos: string[]; files: string[] } {
    const problems: string[] = [];
    const avisos: string[] = [];
    if (this.config.enabled === false) return { ok: true, problems, avisos, files: [] };
    if (!fs.existsSync(path.join(this.cwd, '.harness'))) return { ok: true, problems, avisos, files: [] };

    const corrigir = '(rode ai ops umbrella sync --emit)';
    const files: string[] = [];
    if (!fs.existsSync(path.join(this.cwd, HARNESS_HOOK))) problems.push(`falta ${HARNESS_HOOK} ${corrigir}`);
    else files.push(HARNESS_HOOK);

    for (const provider of providersOf(this.config)) {
      const spec = PROVIDER_HOOKS[provider];
      if (!spec) {
        avisos.push(`${provider}: sem mecanismo de hook de sessão — só a regra (prosa)`);
        continue;
      }
      for (const rel of spec.legacyPaths) {
        if (fs.existsSync(path.join(this.cwd, rel))) {
          problems.push(`${provider}: ${rel} está num destino que o ${provider} não lê ${corrigir}`);
        }
      }
      const dest = spec.destination;

      if (dest.kind === 'script-dir') {
        for (const nome of Object.keys(dest.files)) {
          const rel = `${dest.dir}/${nome}`;
          files.push(rel);
          if (!fs.existsSync(path.join(this.cwd, rel))) problems.push(`${provider}: falta ${rel} ${corrigir}`);
        }
      }

      if (dest.kind === 'settings-json') {
        files.push(dest.path);
        const atual = lerJson(path.join(this.cwd, dest.path));
        if (!atual) {
          problems.push(`${provider}: falta ${dest.path} ${corrigir}`);
        } else {
          const hooks = (atual.hooks ?? {}) as Record<string, unknown>;
          for (const nome of Object.keys(dest.events)) {
            if (!ehDoHarness(hooks[nome])) problems.push(`${provider}: ${dest.path} sem o hook ${nome} do harness ${corrigir}`);
          }
        }
      }

      if (dest.kind === 'agent-config') {
        const padrao = this.config.defaultAgent;
        if (!padrao) {
          problems.push(
            `${provider}: o provedor só aplica hooks a agente nomeado — declare umbrella.defaultAgent no .harness/context.json e ${corrigir.slice(1, -1)}`,
          );
          continue;
        }
        const settings = lerJson(path.join(this.cwd, dest.defaultAgentSetting.path));
        files.push(dest.defaultAgentSetting.path);
        if (settings?.[dest.defaultAgentSetting.key] !== padrao) {
          problems.push(
            `${provider}: ${dest.defaultAgentSetting.path} não define ${dest.defaultAgentSetting.key}="${padrao}" ${corrigir}`,
          );
        }
        for (const agent of this.namedAgents(dest)) {
          const rel = `${dest.dir}/${agent}.json`;
          files.push(rel);
          const atual = lerJson(path.join(this.cwd, rel));
          if (!atual) {
            problems.push(`${provider}: agente "${agent}" não existe em ${dest.dir}/ (gere os agentes e ${corrigir.slice(1, -1)})`);
            continue;
          }
          const hooks = (atual.hooks ?? {}) as Record<string, unknown>;
          const faltam = Object.keys(dest.triggers).filter((t) => !ehDoHarness(hooks[t]));
          if (faltam.length) problems.push(`${provider}: agente "${agent}" sem os hooks ${faltam.join(', ')} ${corrigir}`);
        }
      }
    }

    return { ok: problems.length === 0, problems, avisos, files };
  }
}
