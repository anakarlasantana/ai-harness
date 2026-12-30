#!/usr/bin/env node
/**
 * check-context-schema.mjs — PHASE-01C critério 2 (contrato do alvo no schema
 * atual): o contrato do alvo é o dado que o harness interpreta; uma mudança de
 * schema que altere o objeto resolvido muda o comportamento do alvo sem erro.
 *
 * Fixa o que o `LocalContextLoader.load` devolve para as fixtures que existem
 * (`.harness/context.json.example` e o contrato real do IN, quando presente) e
 * para uma fixture sintética que exercita TODOS os `.default` aninhados.
 * Reprova: contrato inválido; default que mudou de valor; campo desconhecido
 * aceito (o schema é o contrato — campo fora dele é erro, como no `audit`).
 *
 * O snapshot "antes/depois" do zod 3 → 4 foi comparado um a um na 1C e é igual
 * (ver docs/implementation-evidence/PHASE-01C/U3-zod4/). Aqui fica o "depois"
 * como contrato: mudar o schema desta forma reprova o check.
 */
import { mkdtempSync, mkdirSync, copyFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { LocalContextLoader } = await import(path.join(RAIZ, 'dist', 'context', 'LocalContextLoader.js'));
const c = checker('check-context-schema');

/** Carrega um context.json como se fosse o `.harness/context.json` de um alvo. */
function carregar(arquivo) {
  const dir = mkdtempSync(path.join(tmpdir(), 'harness-ctxschema-'));
  mkdirSync(path.join(dir, '.harness'), { recursive: true });
  copyFileSync(arquivo, path.join(dir, '.harness', 'context.json'));
  const r = LocalContextLoader.load(dir);
  rmSync(dir, { recursive: true, force: true });
  return r.config;
}

function escrever(json) {
  const dir = mkdtempSync(path.join(tmpdir(), 'harness-ctxschema-'));
  mkdirSync(path.join(dir, '.harness'), { recursive: true });
  writeFileSync(path.join(dir, '.harness', 'context.json'), JSON.stringify(json), 'utf8');
  return { dir, r: LocalContextLoader.load(dir) };
}

// ── 1. o contrato de exemplo carrega inteiro (todas as chaves documentadas) ──
const example = path.join(RAIZ, '.harness', 'context.json.example');
c.ok('.harness/context.json.example existe', existsSync(example));
if (existsSync(example)) {
  const cfg = carregar(example);
  c.ok('example: contrato carrega (provider/stages/verification/e2e/audit/flow)',
    !!cfg.provider && !!cfg.stages && !!cfg.verification && !!cfg.e2e && !!cfg.audit && !!cfg.flow,
    Object.keys(cfg).join(','));
  c.ok('example: verification.readiness resolve',
    !!cfg.verification?.readiness?.command, JSON.stringify(cfg.verification?.readiness ?? null));
}

// ── 2. o contrato real do IN, quando o repositório existe nesta máquina ──────
// (o caminho é fora do harness; ausência = skip, nunca falha — o harness é genérico)
const inCtx = '/home/sn-387116/Documents/IN/.harness/context.json';
if (existsSync(inCtx)) {
  const cfg = carregar(inCtx);
  c.ok('IN: contrato real carrega no schema atual', !!cfg.provider && Array.isArray(cfg.architectureRules), Object.keys(cfg).slice(0, 5).join(','));
  c.ok('IN: verification.readiness resolvida', !!cfg.verification?.readiness?.command, cfg.verification?.readiness?.command);
} else {
  c.skip('IN: contrato real', 'alvo fora desta máquina');
}

// ── 3. os defaults aninhados valem (o que o zod 3 e o zod 4 produziram igual) ─
{
  const { dir, r } = escrever({ verification: { fastCheck: {}, docLinks: {} }, flow: {}, audit: {} });
  rmSync(dir, { recursive: true, force: true });
  const cfg = r.config;
  const fc = cfg.verification?.fastCheck;
  const dl = cfg.verification?.docLinks;
  c.ok('default fastCheck: enabled=false, repos={}, maxSeconds=120, gates=[]',
    fc?.enabled === false && JSON.stringify(fc?.repos) === '{}' && fc?.maxSeconds === 120 && JSON.stringify(fc?.gates) === '[]',
    JSON.stringify(fc));
  c.ok('default docLinks: scan=[AGENTS.md], ignore=[], ignorePrefixes padrão, alsoResolveIn=[], ignoreRefs=[]',
    JSON.stringify(dl?.scan) === '["AGENTS.md"]' && JSON.stringify(dl?.ignore) === '[]' &&
      JSON.stringify(dl?.ignorePrefixes) === '["~/","/tmp/","http://","https://"]' &&
      JSON.stringify(dl?.alsoResolveIn) === '[]' && JSON.stringify(dl?.ignoreRefs) === '[]',
    JSON.stringify(dl));
  c.ok('default flow: mode=off + productPaths/testPaths preenchidos',
    cfg.flow?.mode === 'off' && Array.isArray(cfg.flow?.productPaths) && Array.isArray(cfg.flow?.testPaths),
    JSON.stringify(cfg.flow));
}

// ── 4. campo desconhecido é rejeitado (o schema é o contrato, não sugestão) ─
{
  const { dir, r } = escrever({ campoQueNaoExiste: true });
  rmSync(dir, { recursive: true, force: true });
  c.ok('campo desconhecido não passa pelo schema (não aparece resolvido)',
    !('campoQueNaoExiste' in r.config), JSON.stringify(r.config));
}

c.end();
