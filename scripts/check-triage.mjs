#!/usr/bin/env node
/**
 * check-triage.mjs — PHASE-04 U5: triagem determinística (sem LLM).
 * TRI-01 "onde fica X" → trivial (0 agent.spawn); TRI-02 spec aprovada, 2 tarefas,
 * sem risco → normal (sem Supervisor LLM); TRI-03 migration ou ≥2 repos → complexa.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { triage } = await import(path.join(RAIZ, 'dist', 'agents', 'Triage.js'));

const c = checker('check-triage');

// ── TRI-01: pergunta de leitura → trivial ─────────────────────────────────────
{
  const r = triage({ prompt: 'onde fica o cadastro de usuario?', hasApprovedPlan: false });
  c.ok('TRI-01: "onde fica X" → trivial', r.cls === 'trivial', JSON.stringify(r));
}

// ── TRI-02: plano aprovado, 2 tarefas, sem risco → normal ─────────────────────
{
  const r = triage({ prompt: 'implemente o plano', hasApprovedPlan: true, taskCount: 2, requiresHumanRisk: false, repoCount: 1 });
  c.ok('TRI-02: spec aprovada, 2 tarefas, sem risco → normal', r.cls === 'normal', JSON.stringify(r));
}

// ── TRI-03a: migration (risco do G2) → complexa ──────────────────────────────
{
  const r = triage({ prompt: 'implemente', hasApprovedPlan: true, taskCount: 2, requiresHumanRisk: true, repoCount: 1 });
  c.ok('TRI-03: risco do G2 (migration) → complexa', r.cls === 'complex', JSON.stringify(r));
}

// ── TRI-03b: ≥2 repositórios → complexa ─────────────────────────────────────
{
  const r = triage({ prompt: 'implemente', hasApprovedPlan: true, taskCount: 3, requiresHumanRisk: false, repoCount: 2 });
  c.ok('TRI-03: ≥2 repositórios → complexa', r.cls === 'complex', JSON.stringify(r));
}

// ── sem plano + pedido de escrita → complexa (precisa Supervisor) ────────────
{
  const r = triage({ prompt: 'corrija o bug do login', hasApprovedPlan: false });
  c.ok('sem plano e pede escrita → complexa', r.cls === 'complex', JSON.stringify(r));
}

// ── sem plano e sem sinal de escrita → trivial ──────────────────────────────
{
  const r = triage({ prompt: 'boa tarde', hasApprovedPlan: false });
  c.ok('sem plano e sem escrita → trivial', r.cls === 'trivial', JSON.stringify(r));
}

c.end();
