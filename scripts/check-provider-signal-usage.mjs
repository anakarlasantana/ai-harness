#!/usr/bin/env node
/**
 * check-provider-signal-usage.mjs — PHASE-03 U6: `signal` e `usage` opcionais
 * no LLMProvider.
 * - usage lido da resposta (OpenAI: prompt_tokens/completion_tokens; Claude:
 *   input_tokens/output_tokens);
 * - signal da tarefa cancela o fetch (AbortError).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker, startFakeHttpLlm } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { OpenAIProvider } = await import(path.join(RAIZ, 'dist', 'providers', 'OpenAIProvider.js'));
const { ClaudeProvider } = await import(path.join(RAIZ, 'dist', 'providers', 'ClaudeProvider.js'));

const c = checker('check-provider-signal-usage');

function openaiProfile(baseUrl) {
  return { kind: 'openai', label: 'Teste', baseUrl, apiKey: 'not-required', requiresApiKey: false, slug: 'unknown' };
}
function env() { return { HARNESS_PROVIDER_RETRIES: 1 }; }

// ── OpenAI: usage lido ───────────────────────────────────────────────────────
{
  const srv = await startFakeHttpLlm({
    flavor: 'openai',
    responses: [{
      status: 200,
      body: { id: 'x', object: 'chat.completion', usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 }, choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }] },
    }],
  });
  const p = new OpenAIProvider(env(), openaiProfile(srv.url));
  const r = await p.completion([{ role: 'user', content: 'oi' }], { tools: [] });
  c.ok('openai: usage lido (input/output/total)', r.usage?.inputTokens === 11 && r.usage?.outputTokens === 7 && r.usage?.totalTokens === 18, JSON.stringify(r.usage));
  await srv.close();
}

// ── OpenAI: signal cancela o fetch ───────────────────────────────────────────
{
  const srv = await startFakeHttpLlm({
    flavor: 'openai',
    responses: [{ status: 200, delayMs: 3000, body: { choices: [{ index: 0, message: { role: 'assistant', content: 'tarde' } }] } }],
  });
  const p = new OpenAIProvider(env(), openaiProfile(srv.url));
  const ac = new AbortController();
  const prom = p.completion([{ role: 'user', content: 'oi' }], { tools: [], signal: ac.signal });
  setTimeout(() => ac.abort(), 100);
  let erro = null;
  try { await prom; } catch (e) { erro = e; }
  c.ok('openai: signal da tarefa cancela o fetch (AbortError/timeout)', erro !== null && /abort|aborted|timeout/i.test(`${erro.name} ${erro.message}`), `${erro?.name}: ${erro?.message?.slice(0, 60)}`);
  await srv.close();
}

// ── Claude: usage lido ───────────────────────────────────────────────────────
{
  const srv = await startFakeHttpLlm({
    flavor: 'claude',
    responses: [{
      status: 200,
      body: { id: 'm', type: 'message', role: 'assistant', usage: { input_tokens: 5, output_tokens: 9 }, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' },
    }],
  });
  const p = new ClaudeProvider(env(), { kind: 'claude', label: 'Claude', baseUrl: srv.url, apiKey: 'k', requiresApiKey: false, slug: 'unknown' });
  const r = await p.completion([{ role: 'user', content: 'oi' }], { tools: [] });
  c.ok('claude: usage lido (input/output/total)', r.usage?.inputTokens === 5 && r.usage?.outputTokens === 9 && r.usage?.totalTokens === 14, JSON.stringify(r.usage));
  await srv.close();
}

c.end();
