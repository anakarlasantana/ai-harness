#!/usr/bin/env node
/**
 * check-kiro-internal-agent.mjs — chamada interna do harness ao Kiro CLI usa
 * agente explícito, não o `chat.defaultAgent` do workspace.
 *
 * Achado no fluxo da US 70691: com `chat.defaultAgent=harness-orchestrator`, cada
 * etapa (`ai build review`) virava sessão do orquestrador — prompt dele misturado,
 * hooks do alvo a cada chamada, eventos falsos de chat no monitor.
 * Prova com um binário falso que grava os argumentos (0 crédito).
 */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { KiroProvider } = await import(path.join(RAIZ, 'dist', 'providers', 'KiroProvider.js'));

const falhas = [];
const ok = (nome, c, d = '') => (c ? console.log(`  ok   ${nome}`) : falhas.push(`${nome}${d ? ` — ${d}` : ''}`));

const dir = mkdtempSync(path.join(tmpdir(), 'harness-kiro-bin-'));
// PHASE-01A U8 (H12): KIRO_CLI_BIN precisa estar em security.trustedBinaries.kiro.
const cwdCtx = path.join(dir, 'ctx');
mkdirSync(path.join(cwdCtx, '.harness'), { recursive: true });
const bin = path.join(dir, 'kiro-falso');
const registro = path.join(dir, 'args.json');
writeFileSync(bin, `#!/usr/bin/env node\nrequire('fs').writeFileSync(${JSON.stringify(registro)}, JSON.stringify(process.argv.slice(2)));\nconsole.log('> OK');\n`);
chmodSync(bin, 0o755);
writeFileSync(path.join(cwdCtx, '.harness', 'context.json'), JSON.stringify({ security: { trustedBinaries: { kiro: [bin] } } }));
const args = async (env = {}) => {
  const antes = process.env.HARNESS_KIRO_AGENT;
  if ('HARNESS_KIRO_AGENT' in env) process.env.HARNESS_KIRO_AGENT = env.HARNESS_KIRO_AGENT;
  else delete process.env.HARNESS_KIRO_AGENT;
  await new KiroProvider({ KIRO_CLI_BIN: bin, cwd: cwdCtx }).completion([{ role: 'user', content: 'oi' }], { model: 'm-x' });
  if (antes === undefined) delete process.env.HARNESS_KIRO_AGENT; else process.env.HARNESS_KIRO_AGENT = antes;
  return JSON.parse(readFileSync(registro, 'utf8'));
};
const padrao = await args();
const iAgent = padrao.indexOf('--agent');
ok('passa --agent explícito', iAgent >= 0, JSON.stringify(padrao));
ok('default é o agente embutido sem hooks (kiro_default)', padrao[iAgent + 1] === 'kiro_default');
ok('modelo da etapa continua no --model', padrao[padrao.indexOf('--model') + 1] === 'm-x');
const custom = await args({ HARNESS_KIRO_AGENT: 'agente-interno' });
ok('HARNESS_KIRO_AGENT troca o agente interno', custom[custom.indexOf('--agent') + 1] === 'agente-interno');

rmSync(dir, { recursive: true, force: true });
if (falhas.length === 0) { console.log('\ncheck-kiro-internal-agent: tudo ok'); process.exit(0); }
console.error('  FAIL kiro-internal-agent:'); for (const f of falhas) console.error(`       - ${f}`); process.exit(1);
