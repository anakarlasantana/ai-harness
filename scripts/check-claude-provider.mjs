#!/usr/bin/env node
/**
 * check-claude-provider.mjs — U4 (PHASE-00) T-GAP-05: caracteriza o
 * ClaudeProvider (Messages API via fetch, sem SDK).
 *
 * Positivo: texto e `tool_use` via FakeHttpLlm. Negativo: 401 não repete.
 * `@legacy`: sem AbortSignal (o fetch não recebe timeout).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker, startFakeHttpLlm } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { ClaudeProvider } = await import(path.join(RAIZ, 'dist', 'providers', 'ClaudeProvider.js'));

const c = checker('check-claude-provider');

// profile de teste apontando para o FakeHttpLlm
function profile(baseUrl, apiKey = 'sk-teste') {
  return { kind: 'claude', label: 'Claude (teste)', baseUrl, apiKey, requiresApiKey: true };
}

// ── texto ────────────────────────────────────────────────────────────────────
{
  const srv = await startFakeHttpLlm({ flavor: 'claude' });
  const p = new ClaudeProvider({ HARNESS_PROVIDER_RETRIES: 1 }, profile(srv.url));
  const r = await p.completion([{ role: 'user', content: 'oi' }]);
  c.ok('claude: texto via FakeHttpLlm', r.type === 'text' && r.text === 'ok', `text=${r.text}`);
  c.ok('claude: endpoint /v1/messages usado', srv.requests.length === 1 && srv.requests[0].url === '/v1/messages', srv.requests[0]?.url);
  await srv.close();
}

// ── tool_use ─────────────────────────────────────────────────────────────────
{
  const srv = await startFakeHttpLlm({
    flavor: 'claude',
    responses: [{
      status: 200,
      body: { id: 'x', type: 'message', role: 'assistant', content: [{ type: 'tool_use', id: 'tc1', name: 'srv__ler', input: { a: 1 } }], stop_reason: 'tool_use' },
    }],
  });
  const p = new ClaudeProvider({ HARNESS_PROVIDER_RETRIES: 1 }, profile(srv.url));
  const r = await p.completion([{ role: 'user', content: 'oi' }], { tools: [{ server: 'srv', name: 'ler', inputSchema: { type: 'object' } }] });
  c.ok('claude: tool_use vira tool call normalizado', r.type === 'tool_calls' && r.toolCalls[0].name === 'srv.ler' && r.toolCalls[0].id === 'tc1', JSON.stringify(r.toolCalls?.[0]));
  await srv.close();
}

// ── 401 não repete ───────────────────────────────────────────────────────────
{
  const srv = await startFakeHttpLlm({ flavor: 'claude', responses: [{ status: 401 }] });
  const p = new ClaudeProvider({ HARNESS_PROVIDER_RETRIES: 3 }, profile(srv.url));
  let erro;
  try {
    await p.completion([{ role: 'user', content: 'oi' }]);
  } catch (e) { erro = e; }
  c.ok('claude: 401 não repete (1 requisição só)', srv.requests.length === 1 && /401/.test(erro?.message ?? ''), `reqs=${srv.requests.length}`);
  await srv.close();
}

c.end();
