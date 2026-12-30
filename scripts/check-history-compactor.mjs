#!/usr/bin/env node
/**
 * check-history-compactor.mjs — PHASE-06 U8: compressão de histórico.
 * OPT-02: histórico longo → mensagem abaixo do teto; resultado antigo vira
 * hash + resumo. OPT-03: comprimir NÃO remove a evidência (evidenceRef continua
 * resolvível — a mensagem que cita um evidenceRef preservado não é comprimida).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { compactHistory, summarize } = await import(path.join(RAIZ, 'dist', 'agents', 'HistoryCompactor.js'));

const c = checker('check-history-compactor');

// ── OPT-02: histórico longo → abaixo do teto ──────────────────────────────────
{
  const msgs = [
    { role: 'system', content: 's' },
    ...Array.from({ length: 10 }, (_, i) => ({ role: 'tool', content: `resultado longo ${i} `.repeat(200) })),
    { role: 'assistant', content: 'ok' },
  ];
  const r = compactHistory(msgs, { maxChars: 2000, keepRecent: 1 });
  c.ok('OPT-02: histórico compactado fica abaixo do teto', r.chars <= 2000, `chars=${r.chars}`);
  c.ok('OPT-02: resultado antigo vira hash + resumo', r.compacted > 0 && r.messages[1].content.startsWith('[resumido sha='), r.messages[1].content.slice(0, 60));
  c.ok('OPT-02: as últimas mensagens (keepRecent) ficam intactas', r.messages[r.messages.length - 1].content === 'ok');
}

// ── OPT-03: evidência preservada (evidenceRef resolvível) ─────────────────────
{
  const evid = 'src/evidencia-abc.txt';
  const msgs = [
    { role: 'system', content: 's' },
    { role: 'tool', content: `leitura de ${evid} `.repeat(100) },
    ...Array.from({ length: 5 }, (_, i) => ({ role: 'tool', content: `outro ${i} `.repeat(200) })),
  ];
  const r = compactHistory(msgs, { maxChars: 1000, keepRecent: 1, preserveRefs: [evid] });
  c.ok('OPT-03: a mensagem que cita evidenceRef preservado não é comprimida', r.messages[1].content.includes(evid), r.messages[1].content.slice(0, 60));
  c.ok('OPT-03: as outras mensagens foram comprimidas', r.compacted > 0);
}

// ── resumo determinístico ─────────────────────────────────────────────────────
{
  const t = 'conteudo grande '.repeat(50);
  c.ok('summarize é determinístico (mesmo hash para o mesmo texto)', summarize(t) === summarize(t));
  c.ok('summarize deixa o texto mais curto', summarize(t).length < t.length);
}

c.end();
