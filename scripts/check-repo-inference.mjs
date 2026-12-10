#!/usr/bin/env node
/**
 * check-repo-inference.mjs — a demanda diz de qual repo ela fala.
 *
 * DEFEITO QUE ORIGINOU (71354): a auditoria escolhia o **primeiro repo git em
 * ordem alfabética** (`kiro-squad-sin`) porque `findSpecPath` só reconhecia
 * `requirements.md` e a spec do harness é `requisito.md`. Resultado: "a feature
 * ainda não está no código" com o código implementado em `sin.frontend`, e
 * nenhum pacote gerado.
 *
 * Prova, contra o workspace real quando existir:
 *   1. `[Frontend]` → sin.frontend · `[Backend]` → sin.backend · `[DBA]` → sin.sql
 *   2. sem filha, a spec declara o repo (`Repo: …`) — e vence o silêncio
 *   3. repo de infraestrutura (`kiro-*`) **nunca** é escolhido
 *   4. sem sinal nenhum: `repo: null` com motivo — não inventa
 *   5. `findSpecPath` acha spec com `requisito.md`
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { resolveDemandRepo, reposFromSpecText, formatRepoDecision } = await import(
  path.join(RAIZ, 'dist', 'audit', 'RepoResolver.js')
);
const { findSpecPath } = await import(path.join(RAIZ, 'dist', 'spec', 'DemandBriefing.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// Workspace temporário com repos de produto + o repo de infraestrutura que
// causou o bug (ordem alfabética o colocaria em primeiro).
const ws = mkdtempSync(path.join(tmpdir(), 'harness-repo-'));
for (const repo of ['kiro-squad-sin', 'sin.backend', 'sin.frontend', 'sin.sql']) {
  mkdirSync(path.join(ws, repo, '.git'), { recursive: true });
}

const MAPA = { DBA: 'sin.sql', Backend: 'sin.backend', Frontend: 'sin.frontend', Auditoria: null, 'Análise': null };
const base = { root: ws, defaultRepoByPrefix: MAPA, declaredRepos: ['sin.backend', 'sin.frontend', 'sin.sql'] };

// ── 1. filhas ───────────────────────────────────────────────────────────────
const front = resolveDemandRepo({ ...base, childRoles: ['Frontend', 'Auditoria'] });
ok('[Frontend] → sin.frontend', front.repo === 'sin.frontend', front.repo);
ok('[Frontend] não escolhe kiro-squad-sin', front.repo !== 'kiro-squad-sin');
ok('fonte da decisão é a filha', front.source === 'child-card', front.source);

const back = resolveDemandRepo({ ...base, childRoles: ['Backend'] });
ok('[Backend] → sin.backend', back.repo === 'sin.backend', back.repo);

const dba = resolveDemandRepo({ ...base, childRoles: ['DBA'] });
ok('[DBA] → sin.sql', dba.repo === 'sin.sql', dba.repo);
ok('[DBA] avisa para auditar sin.sql separadamente', dba.warnings.some((w) => /\[DBA\]/.test(w)), JSON.stringify(dba.warnings));

const multi = resolveDemandRepo({ ...base, childRoles: ['Frontend', 'Backend'] });
ok('multi-repo escolhe o primeiro e avisa', multi.repo === 'sin.frontend' && multi.warnings.some((w) => /toca 2 repos/.test(w)), JSON.stringify(multi.warnings));

const multiDba = resolveDemandRepo({ ...base, childRoles: ['Frontend', 'DBA'] });
ok('multi-repo com DBA escolhe o primeiro e avisa do sin.sql', multiDba.repo === 'sin.frontend' && multiDba.warnings.some((w) => /\[DBA\]/.test(w)), JSON.stringify(multiDba.warnings));

// ── 2. spec declara o repo ──────────────────────────────────────────────────
const specDir = path.join(ws, 'spec', '71354-x');
mkdirSync(specDir, { recursive: true });
writeFileSync(path.join(specDir, 'tasks.md'), 'Ordem de execução. Repo: `sin.frontend`.\n', 'utf8');

const doTexto = resolveDemandRepo({ ...base, specDir });
ok('spec sem filha resolve pelo texto', doTexto.repo === 'sin.frontend', doTexto.repo);
ok('fonte é spec-text', doTexto.source === 'spec-text', doTexto.source);
ok('reposFromSpecText lê "Repo: `x`"', reposFromSpecText(specDir).includes('sin.frontend'), JSON.stringify(reposFromSpecText(specDir)));

// ── 3. infraestrutura nunca é escolhida ────────────────────────────────────
const semSinal = resolveDemandRepo({ root: ws, defaultRepoByPrefix: MAPA, declaredRepos: [] });
ok('sem sinal: repo null (não inventa)', semSinal.repo === null, String(semSinal.repo));
ok('sem sinal: motivo explicado', /sem --repo/.test(semSinal.detail), semSinal.detail);
ok(`formato sem repo: ${formatRepoDecision(semSinal)}`, /NÃO RESOLVIDO/.test(formatRepoDecision(semSinal)));

const flagInfra = resolveDemandRepo({ ...base, flag: 'kiro-squad-sin' });
ok('--repo de infra avisa', flagInfra.warnings.some((w) => /não é repo de produto/.test(w)), JSON.stringify(flagInfra.warnings));

// ── 4. repo único declarado ────────────────────────────────────────────────
const unico = resolveDemandRepo({ root: ws, defaultRepoByPrefix: MAPA, declaredRepos: ['sin.frontend'] });
ok('repo único declarado é usado com aviso', unico.repo === 'sin.frontend' && unico.warnings.some((w) => /único auditável/.test(w)), unico.repo);

// ── 5. findSpecPath acha spec do harness ───────────────────────────────────
writeFileSync(path.join(specDir, 'requisito.md'), '# Requisito\n', 'utf8');
ok('findSpecPath acha requisito.md (formato do harness)', findSpecPath(ws, '71354') !== null, String(findSpecPath(ws, '71354')));

rmSync(ws, { recursive: true, force: true });

if (falhas.length > 0) {
  console.error(`\ncheck-repo-inference: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-repo-inference: tudo ok');
