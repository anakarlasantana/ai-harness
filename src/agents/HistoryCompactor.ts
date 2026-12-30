/**
 * PHASE-06 U8 — `HistoryCompactor`: comprime histórico longo de agente.
 *
 * Resultado antigo de ferramenta vira hash + resumo (determinístico) para manter
 * a mensagem abaixo do teto (OPT-02). NÃO remove a evidência: os `evidenceRef`
 * continuam resolvíveis (OPT-03) — o compactor só troca o CORPO longo por uma
 * referência curta com o hash.
 */
import { createHash } from 'node:crypto';
import type { ChatMessage } from '../providers/LLMProvider.js';

export interface CompactOptions {
  /** Teto de caracteres do histórico (após compactar). */
  maxChars: number;
  /** Só compacta o que é anterior às últimas `keepRecent` mensagens. */
  keepRecent?: number;
  /** Refs de evidência que NÃO podem sumir (OPT-03). */
  preserveRefs?: string[];
}

export interface CompactResult {
  messages: ChatMessage[];
  compacted: number;
  chars: number;
}

function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/** Resumo determinístico de um texto longo: tamanho + hash + começo. */
export function summarize(text: string): string {
  const h = hash(text);
  return `[resumido sha=${h} tam=${text.length}] ${text.slice(0, 60).replace(/\s+/g, ' ')}…`;
}

export function compactHistory(messages: ChatMessage[], opts: CompactOptions): CompactResult {
  const keepRecent = opts.keepRecent ?? 4;
  const preserve = new Set(opts.preserveRefs ?? []);
  const limite = opts.maxChars ?? 20_000;

  const out = messages.map((m, i) => ({ ...m }));
  let compacted = 0;

  // só mexe nas mensagens antigas (fora as últimas keepRecent) e em `role: tool`
  const ate = Math.max(0, out.length - keepRecent);
  for (let i = 0; i < ate; i++) {
    const m = out[i]!;
    if (m.role !== 'tool') continue;
    const conteudo = m.content ?? '';
    if (conteudo.length <= 200) continue;
    // se o conteúdo cita um evidenceRef preservado, NÃO compacta (OPT-03)
    if ([...preserve].some((r) => conteudo.includes(r))) continue;
    out[i] = { ...m, content: summarize(conteudo) };
    compacted++;
  }

  // se ainda passa do teto, compacta mais antigos (mantendo keepRecent)
  let chars = out.reduce((s, m) => s + (m.content ?? '').length, 0);
  for (let i = 0; i < ate && chars > limite; i++) {
    const m = out[i]!;
    if (m.role !== 'tool') continue;
    const conteudo = m.content ?? '';
    if (conteudo.startsWith('[resumido')) continue;
    if ([...preserve].some((r) => conteudo.includes(r))) continue;
    chars -= conteudo.length - summarize(conteudo).length;
    out[i] = { ...m, content: summarize(conteudo) };
    compacted++;
  }

  return { messages: out, compacted, chars };
}
