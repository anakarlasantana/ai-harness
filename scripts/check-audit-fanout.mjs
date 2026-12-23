#!/usr/bin/env node
/**
 * check-audit-fanout.mjs — o fan-out da auditoria isola falhas e grava 1 relatório por persona.
 *
 * DEFEITO QUE ORIGINOU (US 70691, 16/12/2026): os 4 especialistas rodavam por
 * `kiro-cli chat` em `shell`, sem modelo próprio e sem metering. Aqui provamos o
 * caminho orquestrado (`runAuditFanOut`) sem provider real (zero crédito):
 *   - runOne é chamado 1x por especialista, com o modelo da persona;
 *   - falha de 1 especialista vira `status: erro` e os outros continuam `ok`;
 *   - writeAgentReports grava <persona>.md (1 arquivo por persona).
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { buildAuditSpecialists, runAuditFanOut, writeAgentReports, renderAgentReport, agentReportsDir } = await import(
  path.join(RAIZ, 'dist', 'audit', 'AuditFanOut.js')
);

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// ── 1. buildAuditSpecialists ────────────────────────────────────────────────
const agentPaths = [
  'agents/developer/code-reviewer.json',
  'agents/developer/security-auditor.json',
  'agents/techlead/architecture-reviewer.json',
  'agents/developer/test-engineer.json',
];
const alloc = [
  { agent: 'code-reviewer', model: 'gpt-5.6-luna' },
  { agent: 'security-auditor', model: 'glm-5' },
  { agent: 'architecture-reviewer', model: 'glm-5' },
  { agent: 'test-engineer', model: 'glm-5' },
];
const specs = buildAuditSpecialists(agentPaths, alloc, (p) => `PROMPT ${p}`, 'CORE');
ok('buildAuditSpecialists devolve 4', specs.length === 4, String(specs.length));
ok('cada spec tem o seu modelo', specs.find((s) => s.persona === 'code-reviewer')?.model === 'gpt-5.6-luna');
ok('cada spec tem base do core + persona', specs[0].systemPrompt.startsWith('CORE'));
ok('cada spec usa o prompt da persona', /PROMPT agents\/developer\/code-reviewer\.json/.test(specs[0].systemPrompt));

// ── 2. runAuditFanOut: 1x por persona, falha isolada ──────────────────────
const chamados = [];
const outcomes = await runAuditFanOut(specs, async (spec) => {
  chamados.push(spec.persona);
  if (spec.persona === 'security-auditor') throw new Error('timeout de 900000ms');
  return { finalText: `achado de ${spec.persona}` };
});
ok('runOne chamado 1x por especialista', chamados.length === 4, String(chamados.length));
ok('falha de 1 especialista não derruba os outros', outcomes.filter((o) => o.status === 'ok').length === 3, JSON.stringify(outcomes.map((o) => o.status)));
const secOutcome = outcomes.find((o) => o.persona === 'security-auditor');
ok('o especialista que falhou vira status erro', secOutcome?.status === 'erro', secOutcome?.status);
ok('o motivo da falha é preservado', /timeout/.test(secOutcome?.texto ?? ''), secOutcome?.texto);
ok('o modelo do especialista vai no outcome', outcomes.find((o) => o.persona === 'code-reviewer')?.model === 'gpt-5.6-luna');

// ── 3. relatório por persona ────────────────────────────────────────────────
const dir = mkdtempSync(path.join(tmpdir(), 'harness-audit-fanout-'));
const escritos = writeAgentReports(dir, '70691', outcomes);
ok('writeAgentReports grava 4 arquivos', escritos.length === 4, String(escritos.length));
const arquivos = readdirSync(dir).sort();
const relatorios = arquivos.filter((f) => f.endsWith('.md'));
ok('1 relatório .md por persona', relatorios.length === 4 && relatorios.includes('code-reviewer.md'), arquivos.join(', '));
// Revisão no portão: achados estruturados só de quem rodou (status ok), nunca do que falhou.
const achadosJson = arquivos.filter((f) => f.endsWith('.achados.json'));
ok('achados.json só das personas ok', achadosJson.length === 3 && !achadosJson.includes('security-auditor.achados.json'), achadosJson.join(', '));
const secMd = readFileSync(path.join(dir, 'security-auditor.md'), 'utf8');
ok('relatório do erro tem status erro', /status: erro/.test(secMd), secMd.split('\n').slice(0, 5).join(' | '));
ok('relatório ok tem o texto do especialista', /achado de code-reviewer/.test(readFileSync(path.join(dir, 'code-reviewer.md'), 'utf8')));
ok('renderAgentReport mostra o modelo', /modelo: gpt-5\.6-luna/.test(renderAgentReport(outcomes.find((o) => o.persona === 'code-reviewer'), '70691')));
const baseDir = path.posix.join('qa-harness', 'laudos', '70691-agentes-');
ok('agentReportsDir segue o padrão do time', agentReportsDir('/w', '70691').includes(baseDir), agentReportsDir('/w', '70691'));

rmSync(dir, { recursive: true, force: true });

if (falhas.length > 0) {
  console.error(`\ncheck-audit-fanout: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-audit-fanout: tudo ok');
