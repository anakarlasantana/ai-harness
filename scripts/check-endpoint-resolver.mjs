#!/usr/bin/env node
/**
 * check-endpoint-resolver.mjs — U4 (PHASE-00) T-GAP-18: caracteriza o
 * EndpointResolver (precedência de variáveis + qualificação de modelo).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { resolveEndpoint, resolveProviderKind, resolveModelFallbacks } = await import(path.join(RAIZ, 'dist', 'providers', 'EndpointResolver.js'));
const { loadEnv } = await import(path.join(RAIZ, 'dist', 'config', 'env.js'));

const c = checker('check-endpoint-resolver');

// helper: monta um env a partir de variáveis explícitas
function envCom(vars) {
  const backup = {};
  for (const k in vars) { backup[k] = process.env[k]; process.env[k] = vars[k]; }
  const env = loadEnv('/tmp');
  env.cwd = '/tmp';
  for (const k in vars) { if (backup[k] === undefined) delete process.env[k]; else process.env[k] = backup[k]; }
  return env;
}

// ── precedência HARNESS > OPENAI > ANTHROPIC > KIRO ──────────────────────────
{
  const env = envCom({
    HARNESS_BASE_URL: 'https://harness.example/v1',
    HARNESS_API_KEY: 'sk-harness',
    HARNESS_MODEL: 'harness-model',
    OPENAI_BASE_URL: 'https://openai.example/v1',
    OPENAI_API_KEY: 'sk-openai',
    OPENAI_MODEL: 'openai-model',
  });
  const r = resolveEndpoint(env);
  c.ok('precedência: HARNESS_* vence OPENAI_*', r.profile.baseUrl === 'https://harness.example/v1' && r.profile.apiKey === 'sk-harness', `${r.profile.baseUrl}`);
}

{
  const env = envCom({
    OPENAI_BASE_URL: 'https://openai.example/v1',
    OPENAI_API_KEY: 'sk-openai',
    ANTHROPIC_BASE_URL: 'https://anthropic.example',
    ANTHROPIC_API_KEY: 'sk-anthropic',
  });
  const r = resolveEndpoint(env);
  c.ok('precedência: OPENAI_* vence ANTHROPIC_* (auto infere openai)', r.profile.kind === 'openai' && r.profile.apiKey === 'sk-openai', `kind=${r.profile.kind}`);
}

{
  const env = envCom({ ANTHROPIC_API_KEY: 'sk-anthropic', CLAUDE_MODEL: 'claude-3' });
  const r = resolveEndpoint(env);
  c.ok('ANTHROPIC_* (sem HARNESS/OPENAI) → claude', r.profile.kind === 'claude' && r.profile.apiKey === 'sk-anthropic', `kind=${r.profile.kind}`);
}

{
  const env = envCom({});
  const kind = resolveProviderKind(env);
  c.ok('sem endpoint HTTP → fallback kiro', kind === 'kiro', `kind=${kind}`);
}

// ── base URL com /v1/chat/completions colado ────────────────────────────────
{
  // normalizeOpenAIBaseUrl remove o sufixo; o fornecedor NÃO deve colar o path
  const env = envCom({ HARNESS_BASE_URL: 'https://api.openai.com/v1/chat/completions', HARNESS_API_KEY: 'sk' });
  const r = resolveEndpoint(env);
  c.ok('base URL normalizada (não cola /v1/chat/completions)', !(r.profile.baseUrl ?? '').endsWith('/v1/chat/completions'), `${r.profile.baseUrl}`);
}

// ── qualificação de modelo por fornecedor ────────────────────────────────────
{
  const { qualifyModel } = await import(path.join(RAIZ, 'dist', 'providers', 'model-slug.js'));
  c.ok('qualifica modelo groq', qualifyModel('qwen3-32b', 'groq') === 'qwen/qwen3-32b', qualifyModel('qwen3-32b', 'groq'));
  c.ok('slug unknown não mexe', qualifyModel('my-model', 'unknown') === 'my-model', qualifyModel('my-model', 'unknown'));
}

// ── model fallbacks qualificados ─────────────────────────────────────────────
{
  const env = envCom({ HARNESS_MODEL_FALLBACKS: 'qwen3-32b, ,deepseek-v3' });
  const fb = resolveModelFallbacks(env, 'groq');
  c.ok('fallbacks: vírgula e vazio ignorados, qualificados', fb.join(',') === 'qwen/qwen3-32b,deepseek/deepseek-v3', fb.join(','));
}

c.end();
