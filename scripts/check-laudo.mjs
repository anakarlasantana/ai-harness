#!/usr/bin/env node
/**
 * check-laudo.mjs — garante que critério sem artefato não bloqueia o laudo,
 * mas também nunca o aprova.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { buildLaudo, decide, describeReason } = await import(path.join(RAIZ, 'dist', 'spec', 'LaudoReport.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const criterio = (id) => ({ id, texto: 'texto', requisito: 1, prova: null });
const veredicto = (id, status, extra = {}) => ({ criterio: criterio(id), status, evidencia: 'ev', ...extra });
const demand = { type: 'Improvement', rule: {}, workItemId: '1', title: 'T', tags: [], children: [] };
const laudo = (veredictos, extra = {}) => buildLaudo({ demand, evidencias: [], veredictos, ...extra });

const semArt = (id, reason, detail) => veredicto(id, 'nao_verificado', { semArtefato: { reason, detail } });

ok('decide: todos pass => approved', decide([veredicto('CA-1.1', 'pass')]) === 'approved');
ok('decide: fail => changes_required', decide([veredicto('CA-1.1', 'fail'), veredicto('CA-1.2', 'pass')]) === 'changes_required');
ok(
  'decide: semArtefato => approved_with_restrictions',
  decide([veredicto('CA-1.1', 'pass'), semArt('CA-1.2', 'needs-user', 'x')]) === 'approved_with_restrictions',
);
ok('describeReason', describeReason('needs-user') === 'requer ação do usuário' && describeReason('unavailable') === 'indisponível' && describeReason('before-artifact-architecture') === 'anterior à arquitetura de artefatos');

const comPend = laudo([semArt('CA-1.1', 'needs-user', 'abrir a tela'), semArt('CA-1.2', 'unavailable', 'sem ambiente')]);
ok('tabela exibe sem artefato', comPend.includes('sem artefato (requer ação do usuário): abrir a tela'));
ok('Pendências para você presente', comPend.includes('## Pendências para você') && comPend.includes('- CA-1.1: abrir a tela (requer ação do usuário)'));
ok('unavailable não entra em Pendências para você', !comPend.includes('- CA-1.2:'));
ok('frase do limite declarado', comPend.includes('Critério sem artefato não bloqueia o laudo: fica registrado com o motivo e o veredito nunca é approved.'));

const semPend = laudo([veredicto('CA-1.1', 'pass'), semArt('CA-1.2', 'unavailable', 'sem ambiente')]);
ok('Pendências para você ausente', !semPend.includes('## Pendências para você'));
ok('sem dados: sem Base da branch e sem Falhas × base', !semPend.includes('## Base da branch') && !semPend.includes('## Falhas de teste × base'));

const comDados = laudo([veredicto('CA-1.1', 'pass')], {
  baseBranch: [
    {
      repo: 'api',
      branch: 'feature/1',
      status: 'ok',
      closest: null,
      candidates: [
        { ref: 'develop', ahead: 2, behind: 1, containsTip: true, conflicts: ['a.ts'] },
        { ref: 'master', ahead: 3, behind: 0, containsTip: false, conflicts: null },
        { ref: 'main', ahead: 0, behind: 0, containsTip: false, conflicts: [] },
      ],
    },
  ],
  baseline: [{ baseRef: 'develop', introduced: ['teste-novo'], preExisting: ['a', 'b'], fixed: [], error: 'falhou parse' }],
});
ok('Base da branch presente', comDados.includes('## Base da branch') && comDados.includes('api · feature/1 · status: ok · base mais próxima: —'));
ok('tabela de bases', comDados.includes('| Base | À frente | Atrás | Contém a ponta | Conflitos |') && comDados.includes('| develop | 2 | 1 | sim | a.ts |') && comDados.includes('| master | 3 | 0 | não | não avaliado |') && comDados.includes('| main | 0 | 0 | não | — |'));
ok('Falhas de teste × base presente', comDados.includes('## Falhas de teste × base') && comDados.includes('base develop: introduzidas 1, pré-existentes 2, corrigidas 0') && comDados.includes('- teste-novo') && comDados.includes('erro: falhou parse'));

if (falhas.length > 0) {
  console.error('\nFALHAS:');
  for (const f of falhas) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log('\ncheck-laudo: tudo certo');
