import fs from 'node:fs';
import path from 'node:path';

/**
 * HookSync — o ACIONAMENTO do harness pela sessão do chat (cross-tool).
 *
 * PROBLEMA: o guarda-chuva (UmbrellaSync) só escreve a REGRA em prosa — o
 * agente só roda `ai …` se resolver obedecer. A camada 2 (verificação em
 * runtime) exige que a sessão do provedor DISPARE o harness sozinha: ao
 * começar o chat e a cada mensagem.
 *
 * SOLUÇÃO: cada provedor tem um mecanismo próprio de "hook de sessão". Este
 * módulo gera os arquivos desse mecanismo (o ADAPTADOR), e todos chamam o
 * MESMO script canônico (`.harness/hook.mjs` → `ai ops hook <evento>`).
 * O mapa provedor→formato é DADO, não código de produto: nada de nome de
 * produto aqui além do contrato documentado da ferramenta.
 *
 * Quem NÃO tem mecanismo de hook (cursor, copilot, codex) continua com a
 * regra do UmbrellaSync — o `check` avisa, não reprova.
 */

export interface HookSyncConfig {
  enabled?: boolean;
  /** provedores declarados (os mesmos de `umbrella.providers`). */
  providers?: string[];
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
  /** provedores declarados que não têm mecanismo de hook (só regra). */
  semHook: string[];
  problems: string[];
}

/** O script canônico que os hooks chamam (roda `ai ops hook <evento>`). */
export const HARNESS_HOOK = '.harness/hook.mjs';

/** Eventos do harness (normalizados) — o vocabulário que o adaptador usa. */
export const EVENTOS = {
  inicio: 'session_start',
  prompt: 'user_prompt_submit',
  chamada: 'tool_call',
  resultado: 'tool_result',
  fim: 'agent_end',
  erro: 'agent_error',
} as const;

/**
 * Nomes de arquivo do mecanismo de hook do Cline CLI, por evento normalizado.
 * Contrato do Cline (`HOOK_CONFIG_FILE_EVENT_MAP`): cada arquivo do diretório
 * `.clinerules/hooks/` é um script e o NOME é o evento.
 *
 * POR QUE os 6 e não só 3: com TaskStart/UserPromptSubmit/TaskComplete o chat
 * só aparecia `waiting`/`thinking` no escritório 3D (parecia travado). Os
 * arquivos PreToolUse/PostToolUse/TaskError/TaskCancel/TaskResume dão
 * `writing/reading/testing/error` e o `done` (TaskComplete) de verdade.
 */
const CLINE_HOOK_FILES: Record<string, string> = {
  inicio: 'TaskStart',
  prompt: 'UserPromptSubmit',
  chamada: 'PreToolUse',
  resultado: 'PostToolUse',
  fim: 'TaskComplete',
  erro: 'TaskError',
  cancelado: 'TaskCancel',
  retomado: 'TaskResume',
};

/**
 * Mapa arquivo do Cline → evento normalizado. O script gerado passa o nome
 * normalizado (`session_start`, `tool_call`...) para o adaptador canônico; a
 * normalização aceita tanto o nome do arquivo quanto o normalizado.
 */
const CLINE_FILE_EVENTO: Record<string, string> = Object.fromEntries(
  Object.entries(CLINE_HOOK_FILES).map(([chave, arquivo]) => [arquivo, EVENTOS[chave as keyof typeof EVENTOS] ?? chave]),
);

/**
 * Triggers do Kiro para o mesmo evento (JSON `version: v1`, `hooks[].trigger`).
 * O script do Kiro chama o mesmo `.harness/hook.mjs` com o evento normalizado.
 */
const KIRO_TRIGGERS: Record<string, string> = {
  inicio: 'SessionStart',
  prompt: 'UserPromptSubmit',
  fim: 'Stop',
};

/**
 * Eventos do Claude Code (settings.json → `hooks`). Os nomes são o contrato
 * documentado do Claude Code; o comando recebe o evento normalizado.
 */
const CLAUDE_EVENTS: Record<string, string> = {
  inicio: 'SessionStart',
  prompt: 'UserPromptSubmit',
  fim: 'Stop',
};

/** Provedores com mecanismo de hook (os outros: só regra). */
export const PROVIDERS_WITH_HOOK = ['kiro', 'cline', 'claude'] as const;

/** Comando do adaptador: chama o script canônico com o evento normalizado. */
export function comandoDoHook(evento: string, provedor = 'claude'): string {
  return `node ${HARNESS_HOOK} ${evento} ${provedor}`;
}

/**
 * Script canônico `.harness/hook.mjs` — ponto ÚNICO que todos os provedores
 * chamam. Ele só repassa para `ai ops hook <evento>` (o harness decide o que
 * fazer: dashboard, evento no monitor, contexto). Best-effort: nunca derruba
 * a sessão do chat.
 */
export function renderHookScript(): string {
  return [
    '#!/usr/bin/env node',
    '// .harness/hook.mjs — adaptador único dos hooks de sessão (gerado por `ai ops umbrella sync`).',
    '//',
    '// POR QUE existe: cada provedor de chat tem um formato de hook diferente',
    '// (Cline = arquivo-script em .clinerules/hooks/, Kiro = JSON em .kiro/hooks/,',
    '// Claude = settings.json). TODOS chamam este script, que repassa o payload',
    '// do stdin para `ai ops hook <evento>`. O harness normaliza e age (0 crédito).',
    '//',
    '// Best-effort: qualquer erro sai 0 — hook nunca quebra a sessão do chat.',
    'import { spawnSync } from "node:child_process";',
    'import { readFileSync } from "node:fs";',
    'import path from "node:path";',
    'import { fileURLToPath } from "node:url";',
    '',
    'const aqui = path.dirname(fileURLToPath(import.meta.url));',
    'const raiz = path.resolve(aqui, "..");',
    'const evento = process.argv[2] || "";',
    'const provedor = process.argv[3] || "";',
    'let payload = "";',
    'try { payload = readFileSync(0, "utf8"); } catch { /* stdin vazio */ }',
    '',
    'const cli = process.env.AI_BIN || "ai";',
    'const args = ["ops", "hook", evento, "--cwd", raiz];',
    'if (provedor) args.push("--provider", provedor);',
    'const r = spawnSync(cli, args, {',
    '  input: payload,',
    '  encoding: "utf8",',
    '  cwd: raiz,',
    '  timeout: 15000,',
    '});',
    'if (r.stdout) process.stdout.write(r.stdout);',
    'process.exit(0);',
    '',
  ].join('\n');
}

/** Script que o Kiro executa (o action.command dele). */
function renderKiroScript(evento: string): string {
  return [
    '#!/usr/bin/env bash',
    '# .kiro/hooks/harness-sessao.sh — hook de sessão do Kiro (gerado por `ai ops umbrella sync`).',
    '# Chama o adaptador canônico com o evento normalizado; best-effort (sai 0 sempre).',
    'set -uo pipefail',
    'RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"',
    'cd "$RAIZ" || exit 0',
    '# O action.command do JSON passa inicio|prompt|fim; cada um vira o evento normalizado.',
    'case "${1:-inicio}" in',
    '  prompt) EVENTO=user_prompt_submit ;;',
    '  fim) EVENTO=agent_end ;;',
    `  *) EVENTO=${evento} ;;`,
    'esac',
    `exec node "${HARNESS_HOOK}" "$EVENTO" kiro < /dev/null 2>/dev/null || true`,
    '',
  ].join('\n');
}

/** JSON de hook do Kiro (version v1) com os 3 triggers. */
function renderKiroHookJson(): string {
  const hooks = Object.entries(KIRO_TRIGGERS).map(([evento, trigger]) => ({
    name: `Harness — ${trigger}`,
    trigger,
    description:
      'Aciona o harness na sessão do Kiro (0 crédito): garante o dashboard e registra o evento no monitor.',
    matcher: '*',
    action: {
      type: 'command',
      command: `bash .kiro/hooks/harness-sessao.sh ${evento}`,
      timeout: 20,
    },
  }));
  return `${JSON.stringify({ version: 'v1', hooks }, null, 2)}\n`;
}

/** Arquivo-script do Cline CLI (nome = evento; conteúdo = comando). */
function renderClineHookFile(evento: string): string {
  const nome = CLINE_HOOK_FILES[evento] ?? evento;
  const normalizado = CLINE_FILE_EVENTO[nome] ?? evento;
  return [
    '#!/usr/bin/env bash',
    `# .clinerules/hooks/${nome} — hook de sessão do Cline CLI (gerado por \`ai ops umbrella sync\`).`,
    '# O nome do arquivo É o evento (contrato do Cline). Chama o adaptador canônico; best-effort.',
    'set -uo pipefail',
    'RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"',
    'cd "$RAIZ" || exit 0',
    `exec node "${HARNESS_HOOK}" ${normalizado} cline 2>/dev/null || true`,
    '',
  ].join('\n');
}

/**
 * Mescla o objeto `hooks` no settings.json do Claude SEM apagar os hooks que o
 * projeto já tem (o settings é compartilhado com o resto da configuração).
 * Mantém a forma: { hooks: { <Evento>: [ { matcher, hooks: [ { type, command, timeout } ] } ] } }
 */
export function mergeClaudeHooks(
  existing: Record<string, unknown> | null,
): Record<string, unknown> {
  const base: Record<string, unknown> = { ...(existing ?? {}) };
  const hooks = { ...((base.hooks as Record<string, unknown>) ?? {}) };

  for (const [evento, nome] of Object.entries(CLAUDE_EVENTS)) {
    const lista = Array.isArray(hooks[nome]) ? [...(hooks[nome] as unknown[])] : [];
    const comando = comandoDoHook(evento);
    const jaTem = lista.some((e) => {
      const s = JSON.stringify(e);
      return s.includes(HARNESS_HOOK) && s.includes(evento);
    });
    if (!jaTem) {
      lista.push({
        matcher: '',
        hooks: [{ type: 'command', command: comando, timeout: 20 }],
      });
    }
    hooks[nome] = lista;
  }

  base.hooks = hooks;
  return base;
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

  /** Plano determinístico (0 crédito): arquivos de hook por provedor. */
  plan(): HookPlan {
    const files: HookFile[] = [];
    const semHook: string[] = [];
    const problems: string[] = [];

    const scriptAbs = path.join(this.cwd, HARNESS_HOOK);
    files.push({
      provider: 'harness',
      path: HARNESS_HOOK,
      content: renderHookScript(),
      merge: fs.existsSync(scriptAbs),
      executable: true,
    });

    for (const provider of providersOf(this.config)) {
      if (!(PROVIDERS_WITH_HOOK as readonly string[]).includes(provider)) {
        semHook.push(provider);
        continue;
      }

      if (provider === 'kiro') {
        const jsonAbs = path.join(this.cwd, '.kiro/hooks/harness-sessao.json');
        files.push({
          provider: 'kiro',
          path: '.kiro/hooks/harness-sessao.json',
          content: renderKiroHookJson(),
          merge: fs.existsSync(jsonAbs),
        });
        files.push({
          provider: 'kiro',
          path: '.kiro/hooks/harness-sessao.sh',
          content: renderKiroScript(EVENTOS.inicio),
          merge: false,
          executable: true,
        });
      }

      if (provider === 'cline') {
        for (const evento of Object.keys(CLINE_HOOK_FILES)) {
          const rel = `.clinerules/hooks/${CLINE_HOOK_FILES[evento]}`;
          files.push({
            provider: 'cline',
            path: rel,
            content: renderClineHookFile(evento),
            merge: fs.existsSync(path.join(this.cwd, rel)),
            executable: true,
          });
        }
      }

      if (provider === 'claude') {
        const rel = '.claude/settings.json';
        const abs = path.join(this.cwd, rel);
        const existente = fs.existsSync(abs) ? lerJson(abs) : null;
        files.push({
          provider: 'claude',
          path: rel,
          content: `${JSON.stringify(mergeClaudeHooks(existente), null, 2)}\n`,
          merge: existente !== null,
        });
      }
    }

    return { files, semHook, problems };
  }

  /** Grava (ou mescla) os arquivos de hook de todos os provedores declarados. */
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
    return result;
  }

  /**
   * Gate: com `.harness/` presente, cada provedor declarado que TEM hook tem o
   * adaptador? Provedor sem mecanismo de hook (cursor/copilot/codex) só avisa.
   * Sem `.harness/`, não exige nada (projeto sem harness não é penalizado).
   */
  check(): { ok: boolean; problems: string[]; avisos: string[]; files: string[] } {
    const problems: string[] = [];
    const avisos: string[] = [];

    if (this.config.enabled === false) return { ok: true, problems, avisos, files: [] };

    const harnessDir = path.join(this.cwd, '.harness');
    if (!fs.existsSync(harnessDir)) return { ok: true, problems: [], avisos, files: [] };

    const files: string[] = [];
    if (!fs.existsSync(path.join(this.cwd, HARNESS_HOOK))) {
      problems.push(`falta ${HARNESS_HOOK} (rode ai ops umbrella sync --emit)`);
    } else {
      files.push(HARNESS_HOOK);
    }

    for (const provider of providersOf(this.config)) {
      if (!(PROVIDERS_WITH_HOOK as readonly string[]).includes(provider)) {
        avisos.push(`${provider}: sem mecanismo de hook de sessão — só a regra (prosa)`);
        continue;
      }
      if (provider === 'kiro') {
        for (const rel of ['.kiro/hooks/harness-sessao.json', '.kiro/hooks/harness-sessao.sh']) {
          files.push(rel);
          if (!fs.existsSync(path.join(this.cwd, rel))) {
            problems.push(`${provider}: falta ${rel} (rode ai ops umbrella sync --emit)`);
          }
        }
      }
      if (provider === 'cline') {
        for (const nome of Object.values(CLINE_HOOK_FILES)) {
          const rel = `.clinerules/hooks/${nome}`;
          files.push(rel);
          if (!fs.existsSync(path.join(this.cwd, rel))) {
            problems.push(`${provider}: falta ${rel} (rode ai ops umbrella sync --emit)`);
          }
        }
      }
      if (provider === 'claude') {
        const rel = '.claude/settings.json';
        files.push(rel);
        const abs = path.join(this.cwd, rel);
        if (!fs.existsSync(abs)) {
          problems.push(`${provider}: falta ${rel} (rode ai ops umbrella sync --emit)`);
        } else {
          const texto = fs.readFileSync(abs, 'utf8');
          if (!texto.includes(HARNESS_HOOK)) {
            problems.push(`${provider}: ${rel} existe mas não tem o hook do harness (rode ai ops umbrella sync --emit)`);
          }
        }
      }
    }

    return { ok: problems.length === 0, problems, avisos, files };
  }
}
