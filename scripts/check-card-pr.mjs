#!/usr/bin/env node
/**
 * check-card-pr.mjs — o card sempre traz o link do PR da branch.
 *
 * Regra do time (22/12/2026): ao preencher os campos de QA do card, o link do PR criado da branch
 * é obrigatório. Mede: o render das evidências põe o PR primeiro; sem PR, avisa; o publish recusa
 * campo de evidências sem link de PR (Azure DevOps, GitHub e GitLab). Mutação: com o link, publica.
 */
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { renderEvidencias, hasPullRequestLink, CARD_FIELDS } = await import(path.join(RAIZ, 'dist', 'audit', 'CardFields.js'));
const { publishToCard } = await import(path.join(RAIZ, 'dist', 'audit', 'AzureCards.js'));

const falhas = [];
const ok = (nome, cond, det = '') => (cond ? console.log(`  ok   ${nome}`) : falhas.push(`${nome}${det ? ` — ${det}` : ''}`));

const base = { id: '1', plan: null, pathCoverage: null, results: [], files: [], repos: [], captures: [], profiles: [], gaps: [] };
const url = 'https://dev.azure.com/org/proj/_git/app/pullrequest/96813';
const com = renderEvidencias({ ...base, pullRequests: [{ repo: 'app', id: 96813, url, target: 'feature/fe-1' }] });
ok('render: link do PR no campo', com.includes(`href="${url}"`) && com.includes('#96813'));
ok('render: PR é o primeiro item', com.indexOf('Pull Request') < com.indexOf('Testes:'));
const sem = renderEvidencias(base);
ok('render sem PR: avisa', /Pull Request:<\/b> ⚠️ não informado/.test(sem));

ok('reconhece Azure DevOps', hasPullRequestLink(`<a href="${url}">`));
ok('reconhece GitHub', hasPullRequestLink('https://github.com/o/r/pull/12'));
ok('reconhece GitLab', hasPullRequestLink('https://gitlab.x/g/r/-/merge_requests/7'));
ok('mutação: link de branch não conta como PR', !hasPullRequestLink('https://dev.azure.com/org/proj/_git/app?version=GBfeature/1'));
ok('mutação: texto "PR 96813" sem link não conta', !hasPullRequestLink('PR 96813'));

const chamadas = [];
const callTool = async (s, t) => { chamadas.push(t); return { content: [{ type: 'text', text: '{"id":1}' }] }; };
const dir = mkdtempSync(path.join(os.tmpdir(), 'card-pr-'));
const semLink = await publishToCard(dir, callTool, { workItemId: '1', comment: 'c', fields: { [CARD_FIELDS.evidencias]: sem }, attachments: [], contentHash: 'a', authorized: true });
ok('publish recusa evidências sem PR', !semLink.published && chamadas.length === 0 && semLink.problems.some((p) => /link do PR/.test(p)));
const optOut = await publishToCard(mkdtempSync(path.join(os.tmpdir(), 'card-pr-')), callTool, { workItemId: '1', comment: 'c', fields: { [CARD_FIELDS.evidencias]: sem }, attachments: [], contentHash: 'b', authorized: true, requirePullRequest: false });
ok('alvo sem PR pode desligar a exigência', chamadas.includes('update_work_item'), JSON.stringify(optOut.problems));
chamadas.length = 0;
await publishToCard(mkdtempSync(path.join(os.tmpdir(), 'card-pr-')), callTool, { workItemId: '1', comment: 'c', fields: { [CARD_FIELDS.evidencias]: com }, attachments: [], contentHash: 'c', authorized: true });
ok('mutação: com o link, publica', chamadas.includes('update_work_item'));

if (falhas.length) { console.error(`\n✗ check:card-pr — ${falhas.length} falha(s)`); for (const f of falhas) console.error(`  - ${f}`); process.exit(1); }
console.log('\n✓ check:card-pr');
