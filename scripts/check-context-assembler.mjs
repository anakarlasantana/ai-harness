#!/usr/bin/env node
/**
 * check-context-assembler.mjs — U4 (PHASE-00) T-GAP-12: caracteriza o
 * ContextAssembler (core.md sempre, skills da etapa, regras do alvo).
 *
 * Positivo: core.md entra sempre; skills da etapa; regras do alvo. Negativo:
 * etapa `sync` sem `agentPath`. `@legacy`: conteúdo do repo entra sem envelope.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { ContextAssembler } = await import(path.join(RAIZ, 'dist', 'context', 'ContextAssembler.js'));
const { LocalContextLoader } = await import(path.join(RAIZ, 'dist', 'context', 'LocalContextLoader.js'));

const c = checker('check-context-assembler');
const dir = mkdtempSync(path.join(tmpdir(), 'harness-ctx-'));
const templates = path.join(RAIZ, 'templates', 'kiro-v5');

// fixture .harness com regras e instructions
mkdirSync(path.join(dir, '.harness'), { recursive: true });
writeFileSync(path.join(dir, '.harness', 'context.json'), JSON.stringify({ architectureRules: ['Regra A', 'Regra B'] }) + '\n');
writeFileSync(path.join(dir, '.harness', 'instructions.md'), '# Guias\n\nConvenção de commit.\n');

const local = LocalContextLoader.load(dir);
const ca = new ContextAssembler({ templatesPath: templates, local });

// ── core.md sempre ───────────────────────────────────────────────────────────
{
  const core = ca.getCorePrompt();
  c.ok('core.md: sempre carregado (não é placeholder de ausência)', core.length > 0 && !core.includes('steering/core.md ausente'), `${core.length} chars`);
}

// ── skills da etapa ──────────────────────────────────────────────────────────
{
  // 'code' tem skills declaradas no STAGE_CONFIG; o prompt base as inclui.
  const prompt = ca.buildSystemPrompt('code', undefined, {});
  // skills aparecem como `# Skill: <nome>`
  c.ok('skills da etapa entram no prompt base', prompt.includes('# Skill:'), '\u2014');
}

// ── regras do alvo ───────────────────────────────────────────────────────────
{
  const prompt = ca.buildSystemPrompt('code', undefined, {});
  c.ok('regras do alvo entram (architectureRules)', prompt.includes('Regras de Arquitetura') && prompt.includes('Regra A'), 'Regra A');
}

// ── etapa sync sem agentPath ────────────────────────────────────────────────
{
  const prompt = ca.buildSystemPrompt('sync', undefined, {});
  // sync continua montando (core + SYNC_INSTRUCTIONS), sem quebrar
  c.ok('etapa sync monta sem agentPath', prompt.length > 0, `${prompt.length} chars`);
}

// ── @legacy: conteúdo do repo entra sem envelope ─────────────────────────────
{
  const prompt = ca.buildSystemPrompt('code', undefined, {});
  // instructions do repo entra como "Guias de Estilo" — sem envelope de dado
  c.legacy('AUD-019', 'context: conteúdo do repo entra sem envelope de dado confiável', prompt.includes('Guias de Estilo do App'), '\u2014');
}

rmSync(dir, { recursive: true, force: true });
c.end();
