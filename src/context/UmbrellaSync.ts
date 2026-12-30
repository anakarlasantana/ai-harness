import fs from 'node:fs';
import path from 'node:path';

import { HookSync, type HookFile, type HookSyncConfig } from './HookSync.js';
import { LocalContextLoader } from './LocalContextLoader.js';

/**
 * UmbrellaSync — o guarda-chuva cross-tool do harness.
 *
 * PROBLEMA: com `.harness/` no projeto, o agente deveria rodar SEMPRE sob o
 * harness (rode `ai …` e responda com a saída) — mas cada chat (Kiro, Cline,
 * Cursor, Claude, Copilot, Codex) lê um arquivo de regra diferente. Sem o
 * arquivo, o chat responde de cabeça e queima contexto.
 *
 * SOLUÇÃO: UMA fonte (este módulo) → N arquivos gerados, um por provedor que
 * o ALVO declara (`umbrella.providers`). Nada de nome de produto no código:
 * o mapa provedor→caminho é dado; o harness só sabe o formato.
 *
 * Fundamento (Tan 2:58): a regra em prosa é a camada mais fraca. Aqui ela é
 * GERADA e verificada (`ai ops umbrella check` reprova se faltar um arquivo).
 */

export interface UmbrellaConfig {
  enabled?: boolean;
  /** Provedores a cobrir; ausente = os de `DEFAULT_PROVIDERS`. */
  providers?: string[];
  /** Nome do bloco de regra (default: harness-roteamento). */
  fileName?: string;
  /** Arquivo universal (default: AGENTS.md). */
  universalFile?: string;
  /**
   * Acionamento do harness pela sessão do chat (hooks por provedor). Default
   * `true`: `sync` gera os adaptadores e `check` exige-os. `false` desliga
   * (só a regra em prosa permanece).
   */
  hooks?: boolean;
  /** Agente padrão para provedores que só aplicam hooks a agente nomeado (MON-007 RN-5). */
  defaultAgent?: string;
  /** Prefixo dos agentes gerados que também recebem os hooks (default `harness-`). */
  agentPrefix?: string;
  /** Hooks próprios do alvo (JSON `version: v1`) mesclados no mesmo destino. */
  importHooks?: string[];
}

/**
 * Provedor → onde a ferramenta lê a regra. É DADO, não código de produto: o
 * formato de cada caminho é o contrato documentado da ferramenta.
 */
export const PROVIDER_FILES: Record<
  string,
  (ctx: { fileName: string; universalFile: string }) => string
> = {
  kiro: ({ fileName }) => `.kiro/steering/${fileName}.md`,
  cline: ({ fileName }) => `.clinerules/${fileName}.md`,
  cursor: ({ fileName }) => `.cursor/rules/${fileName}.mdc`,
  claude: () => 'CLAUDE.md',
  copilot: () => '.github/copilot-instructions.md',
  codex: ({ universalFile }) => universalFile,
  agents: ({ universalFile }) => universalFile,
};

const DEFAULT_PROVIDERS = ['kiro', 'cline', 'cursor', 'claude', 'copilot'];
const DEFAULT_FILE_NAME = 'harness-roteamento';
const DEFAULT_UNIVERSAL = 'AGENTS.md';
const START = '<!-- harness:umbrella:start -->';
const END = '<!-- harness:umbrella:end -->';

/**
 * Bloco de regra que TODOS os provedores recebem (o mesmo conteúdo, gerado).
 * Curto de propósito: é instrução operacional, não documentação.
 */
export function renderUmbrellaBlock(config: UmbrellaConfig = {}): string {
  const fileName = config.fileName ?? DEFAULT_FILE_NAME;
  return [
    `# Harness — guarda-chuva (${fileName})`,
    '',
    '> Se existe `.harness/` neste projeto, **todo pedido roda pelo harness**:',
    '> execute o comando `ai …` correspondente e responda com a **saída real**',
    '> (nunca de memória). O harness aplica o contexto enxuto (mapa direcional,',
    '> grafo, lições), o modelo por etapa e as travas de qualidade.',
    '',
    '## Antes de ler arquivo ou responder',
    '',
    '1. `ai ops knowledge show "<termo>"` — mapa direcional do fluxo (0 crédito).',
    '2. `graphify query "<pergunta>"` — subgrafo focado, só se o mapa não bastar.',
    '3. `ai ops alloc` — qual agente/modelo cada etapa usa.',
    '',
    '## Pedido → comando',
    '',
    '| Pedido | Comando |',
    '| :--- | :--- |',
    '| entender/validar uma demanda | `ai ops demand briefing <ID>` e `ai ops demand validate <ID>` |',
    '| abrir spec | `ai spec new <ID> "<título>"`, depois `ai spec review <ID>` |',
    '| plano da HU | `ai plan create <ID>`, depois `ai plan verify <ID>` |',
    '| implementar | `ai build code <T-id> "<instrução>" --spec <ID>` |',
    '| revisar/simplificar/entregar | `ai build review|simplify|ship <T-id>` |',
    '| bug | `ai build debug <T-id> "<bug>"` |',
    '| pronto? | `ai verify ready`; jornada `ai verify e2e` |',
    '| custo | `ai ops cost` (`--kiro` mede o real) |',
    '| erro repetido | `ai ops lessons capture …` (vira check, não aviso em prosa) |',
    '',
    '## Regras que não se negociam',
    '',
    '- **Aprovar spec/plano é humano** (terminal). O agente nunca aprova.',
    '- **Nunca edite** `AGENTS.md`, `.kiro/steering/**`, `.clinerules/**` nem',
    '  `.harness/context.json` para fazer um gate passar. Regra que o agente edita não é regra.',
    '- Critério só conta com **artefato** (saída de comando, `arquivo:linha`, screenshot). Sem artefato: `nao_verificado`.',
    '- Não faça commit nem push sem pedido explícito.',
    '',
  ].join('\n');
}

export interface UmbrellaFile {
  provider: string;
  /** Caminho relativo à raiz do alvo. */
  path: string;
  content: string;
  /** `true` quando o arquivo já existia e o bloco será anexado/mesclado. */
  merge: boolean;
}

export interface UmbrellaPlan {
  files: UmbrellaFile[];
  /** arquivos de hook (adaptadores por provedor) gerados pelo HookSync. */
  hookFiles?: HookFile[];
  /** provedores declarados sem mecanismo de hook (só regra). */
  semHook?: string[];
  problems: string[];
}

/**
 * Anexa (ou substitui) o bloco no conteúdo existente, entre os marcadores.
 * Idempotente: re-rodar não duplica; arquivo sem o bloco recebe o bloco no fim.
 */
export function mergeUmbrella(existing: string | null, block: string): string {
  const bloco = `${START}\n${block}\n${END}`;
  if (!existing || existing.trim().length === 0) return `${bloco}\n`;

  const i = existing.indexOf(START);
  const j = existing.indexOf(END);
  if (i >= 0 && j > i) {
    return `${existing.slice(0, i)}${bloco}${existing.slice(j + END.length)}`.trimEnd() + '\n';
  }
  return `${existing.trimEnd()}\n\n${bloco}\n`;
}

/** Provedores efetivos (declarados ou default). */
export function providersOf(config: UmbrellaConfig = {}): string[] {
  const list = config.providers?.length ? config.providers : DEFAULT_PROVIDERS;
  return [...new Set(list.map((p) => p.toLowerCase()))];
}

/** Resolve o caminho relativo de um provedor; `null` se o provedor é desconhecido. */
export function fileForProvider(
  provider: string,
  config: UmbrellaConfig = {},
): string | null {
  const fn = PROVIDER_FILES[provider.toLowerCase()];
  if (!fn) return null;
  return fn({
    fileName: config.fileName ?? DEFAULT_FILE_NAME,
    universalFile: config.universalFile ?? DEFAULT_UNIVERSAL,
  });
}

export class UmbrellaSync {
  constructor(private readonly cwd: string, private readonly config: UmbrellaConfig = {}) {}

  private hookConfig(): HookSyncConfig {
    return {
      ...(this.config.providers ? { providers: this.config.providers } : {}),
      ...(this.config.defaultAgent ? { defaultAgent: this.config.defaultAgent } : {}),
      ...(this.config.agentPrefix ? { agentPrefix: this.config.agentPrefix } : {}),
      ...(this.config.importHooks ? { importHooks: this.config.importHooks } : {}),
    };
  }

  /** Plano determinístico (0 crédito): o que seria escrito, por provedor. */
  plan(): UmbrellaPlan {
    const problems: string[] = [];
    const files: UmbrellaFile[] = [];
    const block = renderUmbrellaBlock(this.config);

    for (const provider of providersOf(this.config)) {
      const rel = fileForProvider(provider, this.config);
      if (!rel) {
        problems.push(`provedor desconhecido: "${provider}" (suportados: ${Object.keys(PROVIDER_FILES).join(', ')})`);
        continue;
      }
      const abs = path.join(this.cwd, rel);
      const existing = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
      files.push({
        provider,
        path: rel,
        content: mergeUmbrella(existing, block),
        merge: existing !== null,
      });
    }

    let hookFiles: HookFile[] | undefined;
    let semHook: string[] | undefined;
    if (this.config.hooks !== false) {
      const hp = new HookSync(this.cwd, this.hookConfig()).plan();
      hookFiles = hp.files;
      semHook = hp.semHook;
      problems.push(...hp.problems);
    }

    return { files, problems, ...(hookFiles ? { hookFiles } : {}), ...(semHook ? { semHook } : {}) };
  }

  /** Grava (ou mescla) os arquivos de todos os provedores declarados. */
  emit(): UmbrellaPlan {
    const result = this.plan();
    for (const f of result.files) {
      const abs = path.join(this.cwd, f.path);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, f.content, 'utf8');
    }
    if (result.hookFiles && this.config.hooks !== false) {
      new HookSync(this.cwd, this.hookConfig()).emit();
    }
    return result;
  }

  /**
   * Gate: com `.harness/` presente, cada provedor declarado tem o bloco?
   * Sem `.harness/`, não exige nada (projeto sem harness não é penalizado).
   */
  check(): { ok: boolean; problems: string[]; files: string[]; avisos: string[] } {
    const problems: string[] = [];

    if (this.config.enabled === false) return { ok: true, problems, files: [], avisos: [] };

    const harnessDir = path.join(this.cwd, '.harness');
    if (!fs.existsSync(harnessDir)) {
      return { ok: true, problems: [], files: [], avisos: [] };
    }

    const files: string[] = [];
    for (const provider of providersOf(this.config)) {
      const rel = fileForProvider(provider, this.config);
      if (!rel) {
        problems.push(`provedor desconhecido: "${provider}"`);
        continue;
      }
      files.push(rel);
      const abs = path.join(this.cwd, rel);
      if (!fs.existsSync(abs)) {
        problems.push(`${provider}: falta ${rel} (rode ai ops umbrella sync --emit)`);
        continue;
      }
      const texto = fs.readFileSync(abs, 'utf8');
      if (this.config.fileName !== undefined || !texto.includes(START)) {
        // O bloco gerado precisa estar presente (marcadores), não só o título.
        if (!texto.includes(START)) {
          problems.push(`${provider}: ${rel} existe mas não tem o bloco do harness (rode ai ops umbrella sync --emit)`);
        }
      }
    }

    let avisos: string[] = [];
    if (this.config.hooks !== false) {
      const hc = new HookSync(this.cwd, this.hookConfig()).check();
      problems.push(...hc.problems);
      avisos = hc.avisos;
      files.push(...hc.files);
    }

    // PHASE-01B U8: avisa quando o contrato exige o lançador do chat
    // (`security.sandbox.chat: required`) e esta sessão não veio dele
    // (`HARNESS_SANDBOX=1` ausente).
    try {
      const cfg = (LocalContextLoader.load(this.cwd).config as { security?: { sandbox?: { chat?: string } } }).security;
      if (cfg?.sandbox?.chat === 'required' && process.env.HARNESS_SANDBOX !== '1') {
        avisos.push('sandbox.chat=required: a sessão do chat não veio do lançador (HARNESS_SANDBOX!=1) — prefira `ai ops chat-sandbox`.');
      }
    } catch {
      // aviso é melhor-esforço
    }

    return { ok: problems.length === 0, problems, files, avisos };
  }
}
