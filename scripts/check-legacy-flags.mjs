#!/usr/bin/env node
/**
 * check-legacy-flags.mjs — PHASE-02 U9 / critério 5: as bandeiras temporárias
 * `policy: legacy` (1A) e `approval.mode: legacy` (1B) não existem mais no código.
 *
 * Busca estática em `src/`: nenhum tratamento de `policy`/`approval.mode` com
 * valor `legacy` na configuração. Um alvo de teste sem bandeira continua passando
 * (a ausência é o contrato; não há o que ``ligar` de volta).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const c = checker('check-legacy-flags');

function walk(d, a = []) {
  for (const e of readdirSync(d)) {
    const p = path.join(d, e);
    if (statSync(p).isDirectory()) walk(p, a);
    else if (p.endsWith('.ts')) a.push(p);
  }
  return a;
}

const hits = [];
for (const f of walk(path.join(RAIZ, 'src'))) {
  const txt = readFileSync(f, 'utf8');
  // `policy: 'legacy'` / `policy: "legacy"` e `approval.mode: legacy`
  if (/policy\s*:\s*['"]legacy['"]|approval\.mode\s*[:=]\s*['"]?legacy/i.test(txt)) {
    hits.push(path.relative(RAIZ, f));
  }
}
c.ok('critério 5: nenhuma bandeira policy:legacy / approval.mode:legacy no código', hits.length === 0, hits.join(', '));

// O McpRegistry nao trata `policy: legacy` (negação por padrão ou autoApprove).
{
  const reg = readFileSync(path.join(RAIZ, 'src', 'mcp', 'McpRegistry.ts'), 'utf8');
  c.ok('McpRegistry sem tratamento de policy:legacy', !/legacy/i.test(reg));
}
{
  const gate = readFileSync(path.join(RAIZ, 'src', 'spec', 'CodeGateCheck.ts'), 'utf8');
  c.ok('CodeGateCheck sem tratamento de approval.mode:legacy', !/legacy/i.test(gate));
}

c.end();
