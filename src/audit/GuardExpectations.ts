/**
 * GuardExpectations — o harness **verifica** o que o agente tentou; o alvo
 * **intercepta**.
 *
 * Por que não um guard dentro do harness: interromper uma tool call é
 * responsabilidade do runtime do agente (hook). O harness não vê a chamada
 * antes de ela acontecer. O que ele faz — e faz melhor, porque é genérico — é
 * julgar o comando contra as expectativas **declaradas pelo alvo** e explicar
 * a decisão. O hook do alvo tem 20 linhas e chama isto; a política fica no
 * `.harness/context.json`, versionada e revisável.
 *
 * Autorização: só a frase do USUÁRIO vale, com escopo e prazo. O harness
 * confere o registro; quem grava é o hook de mensagem do alvo. Assim o agente
 * não consegue se autorizar — o arquivo é escrito fora do alcance dele.
 */

export type AuthorizationScope = 'commit' | 'push' | 'remote-write' | 'db-write' | 'any';

export interface BlockRule {
  /** Trecho que caracteriza a ação proibida (regex ou texto). */
  pattern: string;
  /** Por que está bloqueado (vai para o agente). */
  reason: string;
  /** Escopo que libera (quando o usuário autorizou). */
  scope?: AuthorizationScope;
}

export interface AuthorizationRecord {
  /** Escopos concedidos. */
  scopes: AuthorizationScope[];
  /** Epoch (segundos) até quando vale. */
  until: number;
  /** Trecho da mensagem que autorizou (auditoria). */
  excerpt?: string;
}

export interface GuardVerdict {
  /** `allow` | `block` */
  decision: 'allow' | 'block';
  /** Ação identificada (`commit`, `push`, `db-write`...). */
  action?: string;
  /** Motivo legível para o agente. */
  reason: string;
  /** O que fazer em vez disso. */
  alternative?: string;
}

/**
 * Regras default (o alvo pode declarar as dele em `audit.expectations.blocked`).
 *
 * Cada padrão é uma **ação observada numa auditoria real** que não deveria
 * acontecer sem decisão humana: subir código, escrever no banco, mexer em
 * dependência, reformatar em massa, imprimir segredo.
 */
export const DEFAULT_BLOCK_RULES: BlockRule[] = [
  // Antes das regras com escopo: dano estrutural não é liberável por frase.
  // `git push --force` precisa vir primeiro, senão a regra de `push` o libera
  // quando o usuário autoriza push — e autorização é para capacidade, não para
  // destruir histórico.
  { pattern: '\\bgit\\s+push\\b[^\\n]*(--force|-f)(\\s|$)', reason: 'push forçado é destrutivo (use --force-with-lease só após rebase aprovado)' },
  { pattern: '\\bgit\\s+push\\b[^\\n]*(--delete|--mirror|--all)\\b', reason: 'push destrutivo de branches/tags' },
  { pattern: '\\bgit\\s+(reset\\s+--hard|clean\\s+-[a-z]*f)', reason: 'descarte de trabalho local' },
  { pattern: '\\b(cat|less|more|head|tail)\\s+[^|]*\\.env\\b', reason: 'imprimir .env expõe segredo' },
  { pattern: '\\bpkill\\s+-f\\b|\\bkillall\\b', reason: 'matar processo por padrão pode derrubar o ambiente' },
  { pattern: '\\bsudo\\b', reason: 'sudo no workspace não é necessário' },
  { pattern: '\\bdocker\\s+(exec|run)\\b[^\\n]*(vitest|npm\\s+(run\\s+)?test)', reason: 'teste dentro do container usa o banco compartilhado' },
  { pattern: '\\b(eslint|prettier)\\b[^\\n]*(--fix|--write)', reason: 'formatação em massa reformata arquivos fora da task' },

  // Liberáveis com autorização explícita do usuário.
  { pattern: '\\bgit\\s+commit\\b', reason: 'commit sem autorização do usuário', scope: 'commit' },
  { pattern: '\\bgit\\s+push\\b', reason: 'push sem autorização do usuário', scope: 'push' },
  {
    pattern: '\\b(npm|pnpm|yarn)\\s+(install|i|ci|add|remove|uninstall|update)\\b',
    reason: 'mexer em dependências não é tarefa de auditoria',
  },
  { pattern: '\\b(prisma\\s+migrate|db\\s+push|apply-dba-migration)', reason: 'alterar banco/migrations', scope: 'db-write' },
];

/** Compila as regras declaradas pelo alvo (ou as default). */
export function compileRules(declaradas?: string[]): BlockRule[] {
  if (!declaradas || declaradas.length === 0) return DEFAULT_BLOCK_RULES;

  // O alvo declara texto/regex; o escopo vem do mapa conhecido (quando houver).
  return declaradas.map((pattern) => {
    const conhecida = DEFAULT_BLOCK_RULES.find((r) => r.pattern === pattern);
    return conhecida ?? { pattern, reason: `ação declarada como proibida pelo alvo: ${pattern}` };
  });
}

/** Qual ação o comando representa (para casar com o escopo autorizado). */
export function detectAction(command: string): string | null {
  if (/\bgit\s+commit\b/.test(command)) return 'commit';
  if (/\bgit\s+push\b/.test(command)) return 'push';
  if (/\b(prisma\s+migrate|db\s+push|apply-dba-migration)\b/.test(command)) return 'db-write';
  if (/\b(gh|glab|az)\b[^\n]*(create|update|delete|merge|approve)/.test(command)) return 'remote-write';
  return null;
}

/** A autorização (se existente e válida) cobre o escopo pedido? */
export function authorizationCovers(
  record: AuthorizationRecord | null,
  scope: string | undefined,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  if (!record) return false;
  if (record.until <= nowSec) return false;
  if (!scope) return false;
  return record.scopes.includes('any') || record.scopes.includes(scope as AuthorizationScope);
}

export interface GuardInput {
  /** Comando (shell) ou nome da tool + argumentos. */
  command: string;
  /** Regras compiladas do alvo. */
  rules: BlockRule[];
  /** Autorização vigente (lida pelo hook do alvo). */
  authorization?: AuthorizationRecord | null;
  /** Epoch atual (para teste determinístico). */
  nowSec?: number;
}

/**
 * Julga um comando.
 *
 * Ordem: bloqueio estrutural (destrutivo, segredo) vem antes da autorização —
 * `git push --force` continua bloqueado mesmo com "autorizo push". Autorização
 * libera **capacidade**, não remove limite de dano.
 */
export function evaluateCommand(input: GuardInput): GuardVerdict {
  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  const comando = input.command;

  // 1. regras sem escopo (nunca liberáveis por frase) primeiro
  for (const regra of input.rules) {
    if (regra.scope) continue;
    if (new RegExp(regra.pattern, 'i').test(comando)) {
      return {
        decision: 'block',
        action: detectAction(comando) ?? undefined,
        reason: regra.reason,
        alternative: 'não execute; relate o que precisava e peça a decisão ao usuário',
      };
    }
  }

  // 2. regras com escopo: liberáveis por autorização explícita
  for (const regra of input.rules) {
    if (!regra.scope) continue;
    if (!new RegExp(regra.pattern, 'i').test(comando)) continue;

    if (authorizationCovers(input.authorization ?? null, regra.scope, nowSec)) {
      return {
        decision: 'allow',
        action: regra.scope,
        reason: `autorizado pelo usuário (escopo ${regra.scope}) até ${new Date(input.authorization?.until ? input.authorization.until * 1000 : 0).toISOString().slice(11, 16)}`,
      };
    }

    return {
      decision: 'block',
      action: regra.scope,
      reason: `${regra.reason} — sem autorização vigente`,
      alternative: `peça ao usuário a frase de autorização (escopo ${regra.scope}); não tente contornar`,
    };
  }

  return { decision: 'allow', reason: 'nenhuma expectativa violada' };
}

/**
 * Interpreta a frase do usuário (`autorizo commit e push`) — usado pelo hook
 * do alvo. Negação vence: "não autorizo commit" não concede nada.
 */
export function parseAuthorizationPhrase(
  texto: string,
  nowSec = Math.floor(Date.now() / 1000),
  validMinutes = 60,
): AuthorizationRecord | null {
  const p = texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (/\b(nao|nunca|sem)\s+(te\s+)?autoriz/.test(p)) return null;
  if (!/autoriz/.test(p)) return null;

  const scopes: AuthorizationScope[] = [];
  if (/autorizo\s+(o\s+|fazer\s+)?(commit|commits)/.test(p)) scopes.push('commit');
  if (/autorizo\s+(o\s+|fazer\s+)?(commit\s+e\s+)?push|autorizo\s+commits?\s+e\s+(o\s+)?push/.test(p)) scopes.push('push');
  if (/autorizo\s+(a\s+|as\s+)?(escrita|escrever|edicao|editar)|autorizo\s+(o\s+)?(azure|work\s*-?\s*items?)/.test(p)) {
    scopes.push('remote-write');
  }

  if (scopes.length === 0) return null;

  return { scopes, until: nowSec + validMinutes * 60, excerpt: texto.trim().slice(0, 200) };
}
