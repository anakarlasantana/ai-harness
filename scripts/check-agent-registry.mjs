#!/usr/bin/env node
/**
 * check-agent-registry.mjs — PHASE-04 U1: AgentSpec e AgentRegistry.
 * Caracterização: o registro gerado dos manifestos equivale ao STAGE_CONFIG
 * atual (mesmo papel principal por etapa, mesmos especialistas).
 * E: capacidades ⊆ (CAP-01) — `capabilitiesSubset`.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { AgentRegistry } = await import(path.join(RAIZ, 'dist', 'agents', 'AgentRegistry.js'));
const { capabilitiesSubset } = await import(path.join(RAIZ, 'dist', 'agents', 'AgentSpec.js'));
const { STAGE_CONFIG } = await import(path.join(RAIZ, 'dist', 'context', 'stages.js'));

const c = checker('check-agent-registry');

const templates = path.join(RAIZ, 'templates', 'kiro-v5');
const seeds = {};
for (const [stage, cfg] of Object.entries(STAGE_CONFIG)) {
  seeds[stage] = { persona: cfg.persona, agentPath: cfg.agentPath, specialists: cfg.specialists ?? [] };
}

const { registry, primaryByStage } = AgentRegistry.fromManifests(templates, seeds);

// ── caracterização: papel principal de cada etapa é o persona do STAGE_CONFIG ──
{
  // O STAGE_CONFIG mapeia etapa → persona E etapa → agentPath; algumas etapas
  // usam o mesmo agentPath com persona própria (`e2e`→test-runner, `audit`→audit).
  // A caracterização justa é: o agentPath principal de cada etapa existe no
  // registro com o mesmo papel (nome do manifesto).
  let ok = true;
  const detalhe = {};
  for (const [stage, cfg] of Object.entries(STAGE_CONFIG)) {
    if (!cfg.agentPath) { detalhe[stage] = 'sem agentPath'; continue; }
    const esperado = path.basename(cfg.agentPath).replace('.json', '');
    detalhe[stage] = `${primaryByStage[stage]} (esperado ${esperado})`;
    if (primaryByStage[stage] !== esperado) ok = false;
  }
  c.ok('caracterização: agentPath principal de cada etapa == papel no registro', ok, JSON.stringify(detalhe));
}

// ── caracterização: especialistas do STAGE_CONFIG existem no registro ─────────
{
  let faltando = [];
  for (const [stage, cfg] of Object.entries(STAGE_CONFIG)) {
    for (const sp of cfg.specialists ?? []) {
      const nome = path.basename(sp).replace('.json', '');
      if (!registry.get(nome)) faltando.push(`${stage}:${nome}`);
    }
  }
  c.ok('caracterização: todo especialista do STAGE_CONFIG está no registro', faltando.length === 0, faltando.join(', '));
}

// ── o registro tem os papéis principais ───────────────────────────────────────
c.ok('registro tem o papel developer', !!registry.get('developer'));
c.ok('registro tem code-reviewer (revisor → sem write:scope)', registry.get('code-reviewer') ? !registry.get('code-reviewer').capabilities.includes('write:scope') : false, JSON.stringify(registry.get('code-reviewer')?.capabilities));
c.ok('registro tem developer com write:scope', registry.get('developer')?.capabilities.includes('write:scope') === true);
c.ok('todo papel tem read:repo', registry.all().every((a) => a.capabilities.includes('read:repo')));

// ── CAP-01: capabilitiesSubset ───────────────────────────────────────────────
c.ok('capabilitiesSubset: {read:repo} ⊆ {read:repo, write:scope}', capabilitiesSubset(['read:repo'], ['read:repo', 'write:scope']));
c.ok('capabilitiesSubset: write:scope ⊄ {read:repo}', !capabilitiesSubset(['write:scope'], ['read:repo']));

c.end();
