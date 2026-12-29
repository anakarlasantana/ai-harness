import fs from 'node:fs';

/**
 * AuthorizationFile — a autorização VEM DO USUÁRIO, não do agente.
 *
 * PROBLEMA MEDIDO (missão §12 / AGENTS.md "regra que o agente edita não é
 * regra"): o `--autonomous --publicar-card` aceitava `--authorized remote-write`
 * como uma string que o PRÓPRIO agente podia passar — ou seja, o agente se
 * autorizava a escrever no Azure. O `/IN` já tem o hook que só grava a
 * autorização a partir da FRASE DA PESSOA em `.harness/state/autorizacao`
 * (`ate=`, `escopos=`, `concedida=`, `trecho=`), fora do alcance do agente.
 *
 * SOLUÇÃO: o harness lê esse ARQUIVO (escrito pelo hook, a partir do texto do
 * usuário) e checa prazo + escopo. É genérico: o caminho vem do contrato
 * (`audit.state.dir`); o formato é o `key=value` simples que o alvo grava.
 *
 * Regra: `--authorized <escopo>` só vale quando quem chama é um humano no
 * terminal (TTY, sem marca de agente/CI) — o mesmo guard do `HumanApproval`.
 */

export type AuthScope = 'commit' | 'push' | 'remote-write' | 'db-write' | 'any';

export interface FileAuthorization {
  scopes: AuthScope[];
  /** Epoch em segundos até quando vale. */
  until: number;
  /** Prazo próprio de cada escopo (`ate_<escopo>=`); sem ele, vale `until`. */
  untilByScope?: Record<string, number>;
  /** Trecho da mensagem do usuário que autorizou (auditoria). */
  excerpt?: string;
  /** Origem legível (`arquivo`, `flag-tty`, `ausente`). */
  source: 'arquivo' | 'flag-tty' | 'spec-aprovada' | 'ausente';
}

/** Lê o arquivo `key=value` que o hook do alvo grava a partir da frase do usuário. */
export function parseAuthorizationFile(conteudo: string): FileAuthorization | null {
  const campos = new Map<string, string>();
  for (const linha of conteudo.split('\n')) {
    const m = /^([a-zA-Z_]+)=(.*)$/.exec(linha.trim());
    if (m?.[1]) campos.set(m[1], m[2] ?? '');
  }

  const ate = Number(campos.get('ate') ?? '');
  const escopos = (campos.get('escopos') ?? '').split(/[\s,]+/).filter(Boolean) as AuthScope[];
  if (!Number.isFinite(ate) || escopos.length === 0) return null;

  const untilByScope: Record<string, number> = {};
  for (const escopo of escopos) {
    const proprio = Number(campos.get(`ate_${escopo}`) ?? '');
    if (campos.has(`ate_${escopo}`) && Number.isFinite(proprio)) untilByScope[escopo] = proprio;
  }

  return {
    scopes: escopos,
    until: ate,
    ...(Object.keys(untilByScope).length > 0 ? { untilByScope } : {}),
    excerpt: campos.get('trecho'),
    source: 'arquivo',
  };
}

/** Lê a autorização do usuário no arquivo do alvo (estado). */
export function readAuthorizationFile(stateDir: string, fileName = 'autorizacao'): FileAuthorization | null {
  const arquivo = `${stateDir}/${fileName}`;
  try {
    if (!fs.existsSync(arquivo)) return null;
    return parseAuthorizationFile(fs.readFileSync(arquivo, 'utf8'));
  } catch {
    return null;
  }
}

/** A autorização cobre o escopo e ainda está no prazo? */
export function coversScope(
  auth: FileAuthorization | null,
  scope: string,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  if (!auth) return false;
  const tem = auth.scopes.includes(scope as AuthScope);
  const prazo = tem ? (auth.untilByScope?.[scope] ?? auth.until) : auth.until;
  if (prazo < nowSec) return false;
  return tem || auth.scopes.includes('any');
}

/**
 * Resolve a autorização de um escopo: arquivo do usuário primeiro; senão a
 * flag `--authorized` SÓ com TTY humano (sem marca de agente/CI). Nunca aceita
 * a flag vinda de um agente — é o ponto que fecha o `agente se autorizando`.
 */
export function resolveAuthorization(input: {
  stateDir: string;
  scope: AuthScope;
  authorizedFlag?: string;
  isTTY?: boolean;
  env?: NodeJS.ProcessEnv;
  nowSec?: number;
  /**
   * PHASE-01A U1 (D3, AUD-003): a spec aprovada NÃO concede escopo operacional.
   * Mantido por compatibilidade de assinatura; é ignorado na decisão (o escopo
   * vem só da frase/registro assinado).
   */
  specApproved?: boolean;
}): FileAuthorization {
  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);

  const arquivo = readAuthorizationFile(input.stateDir);
  if (coversScope(arquivo, input.scope, nowSec)) return arquivo!;

  // PHASE-01A U1 (D3, AUD-003): REMOVIDO o grant automático por spec aprovada.
  // Escopo operacional (incluindo `remote-write`) nasce SÓ da frase do usuário
  // (arquivo de autorização) ou, na 1B, do registro assinado. `specApproved`
  // continua a liberar a AUTONOMIA funcional (`--auto`), nunca o escopo.

  const flag = (input.authorizedFlag ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const env = input.env ?? process.env;
  const marcas = ['HARNESS_AGENT', 'CLINE_CONNECTOR_CLI_LAUNCH', 'CLINE_WRAPPER_PATH', 'CLINE_HOOK_AGENT_RESUME', 'CI'];
  const isTTY = input.isTTY ?? Boolean(process.stdin.isTTY);
  const agente = marcas.some((m) => env[m] !== undefined && env[m] !== '');

  if (flag.includes(input.scope) && isTTY && !agente) {
    return { scopes: [input.scope as AuthScope], until: nowSec + 60, source: 'flag-tty' };
  }

  return { scopes: [], until: 0, source: 'ausente' };
}
