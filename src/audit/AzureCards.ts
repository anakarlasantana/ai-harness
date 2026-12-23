import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CARD_FIELDS, hasPullRequestLink } from './CardFields.js';

/**
 * AzureCards — publica a auditoria no card do Azure DevOps (via MCP), de forma
 * idempotente e só com autorização.
 *
 * PROBLEMA MEDIDO (HU 70154): o harness gerava `payload-update.json` e parava
 * (o `--publicar-card` só imprimia "não publicado"). A missão §10 exige
 * atualizar o card — campos de QA, comentário técnico e anexos — e confirma
 * que foi salvo; e §10 diz: uma nova execução NÃO duplica comentário/anexo.
 *
 * DESIGN:
 *   - o harness não chama HTTP direto: usa o MCP que o ALVO declara
 *     (`azure-devops`) via `callTool` injetado — funciona com qualquer
 *     servidor MCP que exponha as tools de work item;
 *   - IDEMPOTÊNCIA: marca em `.harness/audit/<ID>/published.json` o hash do
 *     laudo + rodada já publicados; se o hash não mudou, não republica;
 *   - AUTORIZAÇÃO: sem `--authorized remote-write`/frase do usuário, NÃO
 *     escreve — devolve `needsAuthorization`, nunca finge;
 *   - NÃO muda o estado do card para QA sem critério (§10.2): só registra
 *     campos de QA + comentário; transição de estado é decisão humana.
 */

export type CallTool = (server: string, tool: string, args: Record<string, unknown>) => Promise<unknown>;


/**
 * O MCP do Azure DevOps NAO lanca em erro: devolve `{ isError: true, content:
 * [{ text: "Not Found: Work item 'N' not found" }] }`. Sem inspecionar isso,
 * o `publishToCard` marcava `publicado` mesmo com o work item inexistente
 * (achado ao testar com 88888). Devolve o texto de erro, ou null se ok.
 */
export function mcpErrorText(resultado: unknown): string | null {
  if (!resultado || typeof resultado !== 'object') return null;
  const r = resultado as { isError?: boolean; content?: { text?: string }[] };
  const texto = (r.content ?? [])
    .map((c) => (typeof c?.text === 'string' ? c.text : ''))
    .join(' ')
    .trim();
  if (r.isError === true) return texto.slice(0, 200) || 'erro MCP (isError)';
  if (/\bnot found\b|\berror\b|\bforbidden\b|\bunauthorized\b/i.test(texto) && texto.length < 500) {
    return texto.slice(0, 200);
  }
  return null;
}

export interface PublishInput {
  /** Id do work item (card) a atualizar. */
  workItemId: string;
  /** Conteúdo do comentário técnico (resumo do resultado). */
  comment: string;
  /** Campos de QA (o `payload-update.json` gerado pelo `CardFields`). */
  fields: Record<string, unknown>;
  /** Anexos (caminho local → nome no card). */
  attachments?: { path: string; name: string }[];
  /** Hash do laudo/rodada para idempotência. */
  contentHash: string;
  /** Autorizado a escrever no remoto? */
  authorized: boolean;
  /** Exige o link do PR no campo de evidências (default `true`: regra do time). */
  requirePullRequest?: boolean;
}

export interface PublishResult {
  ok: boolean;
  /** `true` quando já tinha sido publicado com o mesmo hash. */
  skipped: boolean;
  /** `true` quando falta autorização (não tentou). */
  needsAuthorization: boolean;
  /** `true` quando o resultado é APROVADA e foi publicado. */
  published: boolean;
  /** Chamadas efetivamente feitas (para relatório). */
  calls: string[];
  /** Pendências de integração (ex.: MCP ausente). */
  problems: string[];
}

/** Lê o marcador de publicação idempotente (`published.json`). */
export function readPublished(auditDir: string): { hash: string; at: string } | null {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(auditDir, 'published.json'), 'utf8')) as { hash?: string; at?: string };
    if (!d.hash) return null;
    return { hash: d.hash, at: d.at ?? '' };
  } catch {
    return null;
  }
}

/** Hash estável do conteúdo publicado (laudo + rodada). */
export function contentHash(laudo: string, round: number): string {
  return crypto.createHash('sha1').update(`${round}:${laudo}`).digest('hex').slice(0, 16);
}

/**
 * Publica no card. Recebe o `callTool` do MCP do alvo (injetado).
 * Ordem: campos (`update_work_item`) → comentário (`add_work_item_comment`) →
 * anexos (`create_work_item_attachment`). Idempotente pelo hash.
 */
export async function publishToCard(
  auditDir: string,
  callTool: CallTool,
  input: PublishInput,
): Promise<PublishResult> {
  const calls: string[] = [];
  const problems: string[] = [];
  const result: PublishResult = {
    ok: false,
    skipped: false,
    needsAuthorization: false,
    published: false,
    calls,
    problems,
  };

  if (!input.authorized) {
    result.needsAuthorization = true;
    result.problems.push('sem autorização `remote-write`: nada foi publicado (exige frase do usuário/--authorized)');
    return result;
  }

  const jaPublicado = readPublished(auditDir);
  if (jaPublicado && jaPublicado.hash === input.contentHash) {
    result.skipped = true;
    result.ok = true;
    result.problems.push(`já publicado com este conteúdo em ${jaPublicado.at} — não re-publica (idempotente)`);
    return result;
  }

  const server = 'azure-devops';

  // Card sem o link do PR da branch não é publicado: o QA chegaria ao card sem o código.
  if (input.requirePullRequest !== false && !hasPullRequestLink(input.fields[CARD_FIELDS.evidencias])) {
    result.problems.push('campo de evidências sem o link do PR da branch: nada foi publicado (crie o PR e registre em pull-request.json)');
    return result;
  }

  // 1. campos do card (um único update, o payload do CardFields)
  try {
    const r1 = await callTool(server, 'update_work_item', {
      workItemId: Number(input.workItemId),
      additionalFields: input.fields,
    });
    const err1 = mcpErrorText(r1);
    if (err1) problems.push(`update_work_item falhou: ${err1}`);
    else calls.push('update_work_item');
  } catch (err) {
    problems.push(`update_work_item falhou: ${(err as Error).message}`);
  }

  // 2. comentário técnico
  try {
    const r2 = await callTool(server, 'add_work_item_comment', {
      workItemId: Number(input.workItemId),
      text: input.comment,
      format: 'markdown',
    });
    const err2 = mcpErrorText(r2);
    if (err2) problems.push(`add_work_item_comment falhou: ${err2}`);
    else calls.push('add_work_item_comment');
  } catch (err) {
    problems.push(`add_work_item_comment falhou: ${(err as Error).message}`);
  }

  // 3. anexos
  for (const a of input.attachments ?? []) {
    try {
      const r3 = await callTool(server, 'create_work_item_attachment', {
        workItemId: Number(input.workItemId),
        filePath: a.path,
        fileName: a.name,
      });
      const err3 = mcpErrorText(r3);
      if (err3) problems.push(`anexo ${a.name} falhou: ${err3}`);
      else calls.push(`attachment:${a.name}`);
    } catch (err) {
      problems.push(`anexo ${a.name} falhou: ${(err as Error).message}`);
    }
  }

  // 4. confirma e grava o marcador idempotente SÓ se algo foi publicado.
  if (calls.length > 0) {
    fs.mkdirSync(auditDir, { recursive: true });
    fs.writeFileSync(
      path.join(auditDir, 'published.json'),
      JSON.stringify({ hash: input.contentHash, at: new Date().toISOString(), calls }, null, 2),
      'utf8',
    );
    result.ok = problems.length === 0;
    result.published = true;
  }

  return result;
}
