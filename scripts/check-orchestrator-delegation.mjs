#!/usr/bin/env node
/**
 * check-orchestrator-delegation.mjs — o gerente delega `code`/`review` na demanda (MON-011 CA-9).
 *
 * DEFEITO MEDIDO (23/12/2026): a sessão 73737 aprovou a spec e o orquestrador fez o
 * código sem delegar a `harness-code`/`harness-review`; o prompt dizia "tarefa pequena
 * resolve direto". Aqui se prova que o prompt gerado pelo `KiroAgentSync` manda
 * delegar `code`/`review` em demanda vinculada (e que o check falha se a regra sumir).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(path.join(RAIZ, 'src', 'context', 'KiroAgentSync.ts'), 'utf8');

const falhas = [];
const ok = (nome, cond, det = '') => (cond ? console.log(`  ok   ${nome}`) : falhas.push(`${nome}${det ? ` — ${det}` : ''}`));

ok('CA-9: o prompt manda delegar `code` ao agente da etapa', /code.*DELEGADOS|DELEGADOS.*code/i.test(src) || /`code` e `review` DELEGADOS/.test(src));
ok('CA-9: o prompt manda delegar `review` ao agente da etapa', /`review`\s+DELEGADOS|`code` e `review` DELEGADOS/.test(src));
ok('CA-9: não diz mais "tarefa pequena resolve direto" para demanda vinculada', !/Tarefa pequena e delimitada: resolva direto, sem delegar/.test(src));
ok('CA-9: só pergunta/leitura/ajuste sem spec pode ser direto', /sem spec pode ser resolvido direto/.test(src));
// Mutação negativa: se a regra de delegação sair do prompt, o check reprova.
const semRegra = src.replace(/'1\. Demanda vinculada[^\n]*\n/, '');
ok('CA-9 mutação: prompt sem a regra de delegação reprova', !/`code` e `review` DELEGADOS/.test(semRegra));

if (falhas.length === 0) {
  console.log('\ncheck-orchestrator-delegation: tudo ok');
  process.exit(0);
}
console.error('  FAIL orchestrator-delegation:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
