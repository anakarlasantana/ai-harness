#!/usr/bin/env node
/**
 * bench-real-64.mjs — benchmark REAL do 6.4 (D11) com Cline nos dois braços
 * (Opção A: o "fluxo antigo" também delega ao Cline; `review/ship` ficam no
 * provider do harness).
 *
 * NÃO roda no `check:all` (gasta crédito/tokens reais: exige `cline` + deepseek).
 * Uso:
 *   node scripts/bench-real-64.mjs --demanda <ID> --classe simples|media|complexa \
 *        --repo <caminho do repo> --runs 2 [--out arquivo.md]
 *
 * Protocolo D11 (FINAL-VALIDATION.md 6.4):
 *  - anonimização: só hash com sal local do ID + métricas; o relatório não leva
 *    título, texto de card nem código;
 *  - mesmo commit base, mesmas specs aprovadas, mesmo contrato do alvo;
 *  - **fluxo antigo** = `ai build code --runner cline` (e review/ship no provider);
 *    **fluxo novo** = `ai run start --supervisor auto` + `ai run step --runner cline`;
 *  - 2 execuções de cada; mede latência, tokens (usage do Cline), chamadas,
 *    arquivos no diff, verificadores, intervenções.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync, cpSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');

const arg = (nome, def) => {
  const i = process.argv.indexOf(nome);
  return i >= 0 ? process.argv[i + 1] : def;
};
const DEMANDA = arg('--demanda');
const CLASSE = arg('--classe', 'simples');
const REPO = arg('--repo');
const SPEC_DIR = arg('--spec-dir'); // pasta da spec aprovada (copiada para o clone)
const CONTRACT = arg('--contract'); // caminho do `.harness/context.json` do alvo (copiado para o clone)
const BASE = arg('--base'); // commit base (antes da implementação da demanda; D11 "mesmo commit base")
// Multi-repo (alvo tipo IN): `--repos a,b` + `--bases shaA,shaB` (base por repo).
const REPOS = (arg('--repos') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const BASES = (arg('--bases') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
// Overhead do harness SEM modelo: um `cline` falso (CLINE_BIN) escreve no escopo e
// devolve run_result com usage 0 — 0 token, rápido. Mede só a orquestração.
const FAKE_CLINE = process.argv.includes('--fake-cline');
const RUNS = Number(arg('--runs', '2')) || 2;
const OUT = arg('--out', path.join(RAIZ, 'docs', 'implementation-evidence', 'FINAL', 'benchmark', `real-${CLASSE}.md`));

/** Chave do endpoint: env primeiro; senão a `openai-compatible` do Cline (deepseek). */
function apiKey() {
  if (process.env.HARNESS_API_KEY) return process.env.HARNESS_API_KEY;
  if (process.env.OPENAI_API_KEY) return process.env.OPENAI_API_KEY;
  try {
    const j = JSON.parse(readFileSync(path.join(process.env.HOME ?? '', '.cline', 'data', 'settings', 'providers.json'), 'utf8'));
    return j.providers?.['openai-compatible']?.settings?.apiKey ?? '';
  } catch {
    return '';
  }
}
const CHAVE = apiKey();

if (!DEMANDA || (!REPO && REPOS.length === 0)) {
  console.error('uso: node scripts/bench-real-64.mjs --demanda <ID> --classe <classe> (--repo <caminho> | --repos a,b --bases shaA,shaB) [--runs 2] [--out arquivo.md]');
  process.exit(2);
}

/** Hash do ID com sal local — o relatório nunca leva o ID nem o título. */
const anon = createHash('sha256').update(`harness-64:${DEMANDA}`).digest('hex').slice(0, 12);

const work = mkdtempSync(path.join(tmpdir(), 'bench64-'));

// `cline` falso do modo --fake-cline: escolhe o 1º caminho do escopo do prompt,
// escreve um arquivo ali (dentro do escopo → verificador aceita) e devolve
// run_result com usage 0. Sem modelo, sem token.
const fakeCline = path.join(work, 'cline-fake.mjs');
writeFileSync(
  fakeCline,
  String.raw`#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
const prompt = process.argv[process.argv.length - 1] || "";
const m = /Escopo[^:]*:\s*(.*)/.exec(prompt);
let alvo = (m ? m[1] : '').split(',')[0].replaceAll(String.fromCharCode(96), '').trim();
if (!alvo || alvo === '(livre)') alvo = 'src/fake-overhead.js';
if (alvo.includes('*')) alvo = alvo.slice(0, alvo.indexOf('*')).replace(/\/+$/, '') + '/fake-overhead.js';
const abs = path.join(process.cwd(), alvo);
fs.mkdirSync(path.dirname(abs), { recursive: true });
fs.writeFileSync(abs, '// overhead bench\n');
process.stdout.write(JSON.stringify({ type: 'run_result', text: 'fake overhead', iterations: 1, durationMs: 1, usage: { inputTokens: 0, outputTokens: 0 } }) + '\n');
process.exit(0);
`,
  'utf8',
);
chmodSync(fakeCline, 0o755);

function git(dir, args) {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
}

/** Clona o repo em base limpa e devolve o diretório. */
function clonar(src, destino) {
  // Multi-repo (`--repos a,b`): o destino é um WORKSPACE com um clone por repo
  // (o `ai run start/step` usa `cwd` = raiz do workspace, como no IN).
  if (REPOS.length > 0) {
    mkdirSync(destino, { recursive: true });
    REPOS.forEach((r, i) => {
      const d = path.join(destino, path.basename(r));
      execFileSync('git', ['clone', '--no-hardlinks', '--quiet', r, d], { encoding: 'utf8' });
      const b = BASES[i] ?? BASE;
      if (b) execFileSync('git', ['checkout', '--quiet', b], { cwd: d, encoding: 'utf8' });
    });
    return destino;
  }
  execFileSync('git', ['clone', '--no-hardlinks', '--quiet', src, destino], { encoding: 'utf8' });
  // D11: "mesmo commit base" — o base é o pai do merge da feature (antes da
  // implementação da demanda). O clone é temporário; o IN não é tocado.
  if (BASE) execFileSync('git', ['checkout', '--quiet', BASE], { cwd: destino, encoding: 'utf8' });
  return destino;
}

/** Diff somado do alvo: repo unico na raiz, ou workspace multi-repo. */
function diffAlvo(dir) {
  if (existsSync(path.join(dir, '.git'))) return diffStats(dir);
  let arquivos = 0, adicionadas = 0, removidas = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const p = path.join(dir, e.name);
    if (existsSync(path.join(p, '.git'))) {
      const st = diffStats(p);
      arquivos += st.arquivos; adicionadas += st.adicionadas; removidas += st.removidas;
    }
  }
  return { arquivos, adicionadas, removidas };
}

/** Conta arquivos no diff e linhas alteradas de um repositório (working tree). */
function diffStats(repoDir) {
  const numstat = git(repoDir, ['diff', '--numstat']);
  const linhas = numstat.split('\n').filter(Boolean);
  // Arquivos NOVOS (untracked) também sao mudanca do agente — o `git diff` nao os ve.
  let untracked = 0;
  try { untracked = git(repoDir, ['status', '--porcelain', '-uall']).split('\n').filter((l) => l.startsWith('??') && !/\s\.harness\/|\sspec\//.test(l)).length; } catch { /* sem repo */ }
  const arquivos = linhas.length + untracked;
  const adicionadas = linhas.reduce((a, l) => a + (Number(l.split('\t')[0]) || 0), 0);
  const removidas = linhas.reduce((a, l) => a + (Number(l.split('\t')[1]) || 0), 0);
  return { arquivos, adicionadas, removidas };
}

/** Soma o diff de todas as worktrees do run (`HARNESS_HOME/worktrees/...`). */
function diffWorktrees(trace, homeDir) {
  const raizWt = path.join(homeDir, 'worktrees');
  let arquivos = 0;
  let adicionadas = 0;
  let removidas = 0;
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const p = path.join(dir, e.name);
      if (existsSync(path.join(p, '.git'))) {
        const st = diffStats(p);
        arquivos += st.arquivos;
        adicionadas += st.adicionadas;
        removidas += st.removidas;
      } else {
        walk(p);
      }
    }
  };
  walk(raizWt);
  void trace;
  return { arquivos, adicionadas, removidas };
}

/** Executa `ai build code --runner cline` (fluxo antigo) ou `ai run start/step` (novo). */
function rodarFluxo(fluxo, repoDir, trace, homeDir) {
  const env = {
    ...process.env,
    HARNESS_HOME: homeDir,
    HARNESS_PROVIDER: 'openai',
    HARNESS_BASE_URL: 'https://api.deepseek.com/v1',
    ...(CHAVE ? { HARNESS_API_KEY: CHAVE } : {}),
    CLINE_TRUST_WORKSPACE: '1',
    ...(FAKE_CLINE ? { CLINE_BIN: fakeCline } : {}),
  };
  const t0 = Date.now();
  let rc = 0;
  let erro = '';
  let saida = '';
  try {
    if (fluxo === 'antigo') {
      saida = execFileSync(
        process.execPath,
        [CLI, 'build', 'code', `T-1`, `implementar ${DEMANDA}`, '--sem-spec', '--runner', 'cline', '--provider', 'openai', '--model', 'deepseek-flash'],
        { cwd: repoDir, env, encoding: 'utf8', timeout: 30 * 60_000 },
      );
    } else {
      execFileSync(process.execPath, [CLI, 'run', 'start', trace, DEMANDA, '--supervisor', 'auto', '--parallel', '1'], { cwd: repoDir, env, encoding: 'utf8', timeout: 60_000 });
      saida = execFileSync(
        process.execPath,
        [CLI, 'run', 'step', trace, '--runner', 'cline', '--provider', 'openai', '--model', 'deepseek-flash'],
        { cwd: repoDir, env, encoding: 'utf8', timeout: 180 * 60_000 },
      );
    }
  } catch (e) {
    rc = 1;
    erro = `${e.stdout ?? ''} ${e.stderr ?? ''}`.slice(0, 500);
    saida = `${e.stdout ?? ''}\n${e.stderr ?? ''}`;
    console.error(`  erro (${fluxo}): ${erro.replace(/\s+/g, ' ').slice(0, 300)}`);
  }
  const ms = Date.now() - t0;
  // Tokens reais: o provedor informa `usage` no run_result do Cline; as linhas
  // `[runner cline] ... in=<N> out=<N>` saem em stdout (antigo e novo).
  let tokensIn = 0;
  let tokensOut = 0;
  let chamadas = 0;
  for (const line of saida.split('\n')) {
    const m = /\[runner cline\].*in=(\d+)\s+out=(\d+)/.exec(line);
    if (m) {
      tokensIn += Number(m[1]);
      tokensOut += Number(m[2]);
      chamadas += 1;
    }
  }
  // No fluxo antigo o diff fica no próprio clone; no novo, nas worktrees do run.
  const d = fluxo === 'antigo' ? diffAlvo(repoDir) : diffWorktrees(trace, homeDir);
  return { fluxo, rc, ms, erro, tokensIn, tokensOut, chamadas, ...d };
}

const resultados = [];
for (let r = 1; r <= RUNS; r++) {
  for (const fluxo of ['antigo', 'novo']) {
    const base = clonar(REPO, path.join(work, `${fluxo}-${r}`));
    // A spec aprovada entra no clone (o `ai run start` procura em spec/<ID>).
    if (SPEC_DIR && existsSync(SPEC_DIR)) {
      cpSync(SPEC_DIR, path.join(base, 'spec', DEMANDA), { recursive: true });
    }
    // O contrato do alvo no clone (o 6.4 usa o mesmo contrato do IN; só o
    // `workspaceRoot` e o `provider` mudam para o clone/deepseek).
    if (CONTRACT && existsSync(CONTRACT)) {
      mkdirSync(path.join(base, '.harness'), { recursive: true });
      // Caminhos absolutos do alvo (`repos.*.path`) apontam para o IN; no clone
      // viram os do workspace temporário (mesmo basename do repo).
      const alvoRoot = path.resolve(path.dirname(CONTRACT), '..');
      const contrato = readFileSync(CONTRACT, 'utf8')
        .replace(/"workspaceRoot"\s*:\s*"[^"]*"/, `"workspaceRoot": ${JSON.stringify(base)}`)
        .replace(/"provider"\s*:\s*"kiro"/, '"provider": "openai"')
        .split(alvoRoot)
        .join(base);
      writeFileSync(path.join(base, '.harness', 'context.json'), contrato);
    }
    // O `ai build code` exige a execução T-1 na memória (criada no fluxo normal
    // por `spec new`/`plan`); no benchmark o record é pré-criado.
    mkdirSync(path.join(base, '.harness', 'tasks'), { recursive: true });
    writeFileSync(
      path.join(base, '.harness', 'tasks', 'T-1.json'),
      JSON.stringify({
        id: 'T-1', status: 'planned', description: DEMANDA, architectureDecision: '',
        filesChanged: [], qaFeedbackHistory: [], executionTrace: [], testRuns: [], cost: [],
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      }),
    );
    // HARNESS_HOME isolado por (fluxo, run): as worktrees do novo não se misturam
    // entre execuções (o diff é somado pelo `diffWorktrees`).
    const homeRun = mkdtempSync(path.join(tmpdir(), `bench64-home-${fluxo}-${r}-`));
    const res = rodarFluxo(fluxo, base, `tr-${fluxo}-${r}`, homeRun);
    rmSync(homeRun, { recursive: true, force: true });
    resultados.push({ ...res, run: r });
    console.log(`[${fluxo} run ${r}] rc=${res.rc} ${res.ms}ms arquivos=${res.arquivos} +${res.adicionadas}/-${res.removidas} chamadas=${res.chamadas} tokens=${res.tokensIn}+${res.tokensOut}`);
  }
}

// Relatório anonimizado (sem ID, sem título, sem código).
const linhas = [
  `# Benchmark real 6.4 — classe ${CLASSE} (demanda anonimizada ${anon})`,
  '',
  `> ${new Date().toISOString()} · Cline + deepseek-flash (openai-compatible) · ${RUNS} execução(ões) por fluxo.`,
  '',
  '| Fluxo | Execução | exit | latência (ms) | arquivos no diff | +linhas | -linhas | chamadas | tokens in | tokens out |',
  '| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...resultados.map((x) => `| ${x.fluxo} | ${x.run} | ${x.rc} | ${x.ms} | ${x.arquivos} | ${x.adicionadas} | ${x.removidas} | ${x.chamadas} | ${x.tokensIn} | ${x.tokensOut} |`),
  '',
  '> Tokens: `usage` do Cline no `run_result` (o provedor informa → não estimado); ' +
    'linha `[runner cline] ... in=<N> out=<N>` lida do stdout. Anonimização: só hash com sal local do ID + métricas.',
  '',
];
writeFileSync(OUT, linhas.join('\n'), 'utf8');
console.log(`\nrelatório: ${OUT}`);

rmSync(work, { recursive: true, force: true });
