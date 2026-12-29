import fs from 'node:fs';
import path from 'node:path';

import { parseAuthorizationFile } from '../audit/AuthorizationFile.js';
import type { GuardConfig } from './CommandGuard.js';

/**
 * PromptAuthorization — a autorização nasce da FRASE DO USUÁRIO, nunca do agente.
 *
 * POR QUE existe: o `CommandGuard` libera uma regra quando o usuário autorizou o escopo dela, e lê
 * isso de um arquivo. Quem grava o arquivo tem de ser o hook de `user_prompt_submit`: só o texto que
 * a PESSOA digitou chega ali (o agente não consegue se autorizar), e o guard protege o arquivo
 * contra escrita do agente.
 *
 * O harness traz a MECÂNICA; as frases, os escopos e o prazo são do alvo (`flow.guard.authorization`):
 *   - o texto é comparado em minúsculas e sem acento;
 *   - texto colado (`<pasted_content …>`, marca do Claude Code) não é palavra do usuário: não autoriza;
 *   - negação ("não autorizo X") não concede nada;
 *   - revogação apaga o arquivo;
 *   - cada escopo tem o próprio prazo (`ate_<escopo>=`); frase nova SOMA ao que ainda vale, não apaga;
 *   - nada de modelo: 0 crédito.
 */

export type PromptAuthorizationConfig = NonNullable<GuardConfig['authorization']>;

export interface PromptAuthorizationResult {
  action: 'none' | 'grant' | 'revoke';
  /** escopos concedidos agora */
  granted: string[];
  /** conteúdo do arquivo (grant) */
  content?: string;
  /** texto para o contexto do agente (stdout do hook) */
  notice: string;
}

/** Remove o que o usuário COLOU (o Claude Code marca com `<pasted_content … id="x">`). */
export function stripPastedContent(prompt: string): string {
  // com fechamento de mesmo id: vai até o último; sem fechamento: descarta até o fim
  const comId = /<pasted_content\b[^>]*?\bid="([^"]*)"[^>]*>(?:[\s\S]*<\/pasted_content\b[^>]*?\bid="\1"[^>]*>|[\s\S]*)/g;
  return prompt.replace(comId, ' ').replace(/<pasted_content\b[\s\S]*/g, ' ');
}

/** Minúsculas, sem acento, espaços colapsados. */
export function normalizePrompt(prompt: string): string {
  return prompt
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function hhmm(sec: number): string {
  const d = new Date(sec * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Decide o que a mensagem do usuário concede. Pura: recebe o arquivo atual (texto) e devolve o novo.
 * `existing` é o conteúdo atual do arquivo de autorização (ou vazio).
 */
export function authorizationFromPrompt(
  rawPrompt: string,
  cfg: PromptAuthorizationConfig | undefined,
  existing: string,
  nowSec: number = Math.floor(Date.now() / 1000),
): PromptAuthorizationResult {
  const nada: PromptAuthorizationResult = { action: 'none', granted: [], notice: '' };
  if (!cfg) return nada;

  const texto = normalizePrompt(stripPastedContent(rawPrompt));
  if (!texto.trim()) return nada;

  if (cfg.revoke.some((r) => new RegExp(r).test(texto))) {
    return { action: 'revoke', granted: [], notice: '[harness] Autorizações revogadas pelo usuário.' };
  }
  if (cfg.deny.some((r) => new RegExp(r).test(texto))) return nada;

  const concedidos = cfg.grants.filter((g) => g.phrases.some((p) => new RegExp(p).test(texto))).map((g) => g.scope);
  if (concedidos.length === 0) return nada;

  const ate = nowSec + cfg.minutes * 60;
  // escopos anteriores ainda no prazo continuam, com o prazo que já tinham
  const prazo = new Map<string, number>();
  const anterior = parseAuthorizationFile(existing);
  for (const escopo of anterior?.scopes ?? []) {
    const p = anterior?.untilByScope?.[escopo] ?? anterior?.until ?? 0;
    if (p >= nowSec) prazo.set(escopo, p);
  }
  for (const escopo of concedidos) prazo.set(escopo, ate);

  // ordem estável: a do contrato, depois o que sobrou
  const ordem = [...cfg.grants.map((g) => g.scope), ...prazo.keys()].filter((e, i, a) => a.indexOf(e) === i && prazo.has(e));
  const maximo = Math.max(...ordem.map((e) => prazo.get(e)!));
  const trecho = rawPrompt.replace(/[\n\t\r]+/g, ' ').slice(0, 200);
  const content = [
    `ate=${maximo}`,
    `escopos=${ordem.join(' ')}`,
    ...ordem.map((e) => `ate_${e}=${prazo.get(e)}`),
    `concedida=${new Date(nowSec * 1000).toISOString()}`,
    `trecho=${trecho}`,
    '',
  ].join('\n');

  const vigentes = ordem.map((e) => `${e} até ${hhmm(prazo.get(e)!)}`).join(', ');
  const notice =
    `[harness] O usuário autorizou explicitamente: ${concedidos.join(' e ')} (válido até ${hhmm(ate)}). Vigentes agora: ${vigentes}.` +
    (cfg.notice ? `\n${cfg.notice}` : '');
  return { action: 'grant', granted: concedidos, content, notice };
}

/**
 * Aplica no disco: grava ou apaga o arquivo e registra no log. Devolve o aviso para o contexto.
 * Nunca lança: hook não pode derrubar a sessão.
 */
export function applyPromptAuthorization(input: {
  cwd: string;
  prompt: string;
  guard: GuardConfig | undefined;
  nowSec?: number;
}): string {
  try {
    const cfg = input.guard?.authorization;
    if (!input.guard || !cfg || !input.prompt.trim()) return '';
    const arquivo = path.resolve(input.cwd, input.guard.authorizationFile);
    const atual = fs.existsSync(arquivo) ? fs.readFileSync(arquivo, 'utf8') : '';
    const r = authorizationFromPrompt(input.prompt, cfg, atual, input.nowSec);
    if (r.action === 'none') return '';
    if (r.action === 'revoke') fs.rmSync(arquivo, { force: true });
    else {
      fs.mkdirSync(path.dirname(arquivo), { recursive: true });
      fs.writeFileSync(arquivo, r.content!, 'utf8');
    }
    const logs = path.join(input.cwd, '.harness', 'logs');
    fs.mkdirSync(logs, { recursive: true });
    const quando = new Date((input.nowSec ?? Math.floor(Date.now() / 1000)) * 1000).toISOString();
    fs.appendFileSync(path.join(logs, 'authorization.log'), `${quando}\t${r.action.toUpperCase()}\t${r.granted.join(' ')}\n`, 'utf8');
    return r.notice;
  } catch {
    return '';
  }
}
