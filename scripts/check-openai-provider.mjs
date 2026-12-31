#!/usr/bin/env node
/**
 * check-openai-provider.mjs — U4 (PHASE-00) T-GAP-04: caracteriza o
 * OpenAIProvider (chat/completions via SDK, com fallback p/ fetch).
 *
 * Positivo: texto e tool_calls via FakeHttpLlm; /v1 anexado. Negativo: 400 por
 * `role:tool` órfão não é retryable (barra na 1ª). 
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker, startFakeHttpLlm } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { OpenAIProvider } = await import(path.join(RAIZ, 'dist', 'providers', 'OpenAIProvider.js'));

const c = checker('check-openai-provider');

function profile(baseUrl) {
  return { kind: 'openai', label: 'Teste', baseUrl, apiKey: 'not-required', requiresApiKey: false, slug: 'unknown' };
}
function env() {
  return { HARNESS_PROVIDER_RETRIES: 1 };
}

// ── texto ────────────────────────────────────────────────────────────────────
{
  const srv = await startFakeHttpLlm({ flavor: 'openai' });
  const p = new OpenAIProvider(env(), profile(srv.url));
  const r = await p.completion([{ role: 'user', content: 'oi' }], { tools: [] });
  c.ok('openai: texto via FakeHttpLlm', r.type === 'text' && r.text === 'ok', `text=${r.text}`);
  c.ok('openai: endpoint /chat/completions usado', srv.requests.length === 1 && (srv.requests[0]?.url || '').endsWith('/chat/completions'), srv.requests[0]?.url);
  await srv.close();
}

// ── tool_calls ───────────────────────────────────────────────────────────────
{
  const srv = await startFakeHttpLlm({
    flavor: 'openai',
    responses: [{
      status: 200,
      body: { id: 'x', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: null, tool_calls: [{ id: 'tc1', type: 'function', function: { name: 'srv__ler', arguments: '{\"a\":1}' } }] }, finish_reason: 'tool_calls' }] },
    }],
  });
  const p = new OpenAIProvider(env(), profile(srv.url));
  const r = await p.completion([{ role: 'user', content: 'oi' }], { tools: [{ server: 'srv', name: 'ler', inputSchema: { type: 'object' } }] });
  c.ok('openai: tool_calls normalizado (server.tool)', r.type === 'tool_calls' && r.toolCalls[0].name === 'srv.ler' && r.toolCalls[0].id === 'tc1', JSON.stringify(r.toolCalls?.[0]));
  await srv.close();
}

// ── DeepSeek: role:tool com âncora (assistant.tool_calls) sobrevive ao round-trip ──
// Critério 3 da PHASE-01C: o DeepSeek recusa (HTTP 400) um `role:'tool'` que não
// responde a um `tool_calls` do assistant. O provider precisa devolver o
// assistant COM `tool_calls` e o `tool_call_id` do tool — senão a próxima
// chamada volta 400 no provedor real.
{
  const srv = await startFakeHttpLlm({ flavor: 'openai' });
  const p = new OpenAIProvider(env(), profile(srv.url));
  const messages = [
    { role: 'user', content: 'leia o arquivo' },
    {
      role: 'assistant',
      content: '',
      toolCalls: [{ id: 'tc1', name: 'srv.ler', arguments: '{"a":1}' }],
    },
    { role: 'tool', content: '{"ok":true}', toolCallId: 'tc1', name: 'srv.ler' },
  ];
  const r = await p.completion(messages, { tools: [{ server: 'srv', name: 'ler', inputSchema: { type: 'object' } }] });
  const enviadas = srv.requests[0]?.body?.messages ?? [];
  const assist = enviadas.find((m) => m.role === 'assistant');
  const tool = enviadas.find((m) => m.role === 'tool');
  c.ok('deepseek: assistant.tool_calls preservado com id/name/arguments', assist?.tool_calls?.[0]?.id === 'tc1' && assist?.tool_calls?.[0]?.function?.name === 'srv__ler', JSON.stringify(assist));
  c.ok('deepseek: role:tool leva tool_call_id da âncora', tool?.tool_call_id === 'tc1', JSON.stringify(tool));
  c.ok('deepseek: role:tool com âncora volta texto (200)', r.type === 'text' && r.text === 'ok', `type=${r.type} text=${r.text}`);
  await srv.close();
}

// ── 400 (role:tool órfão) não é retryable ────────────────────────────────────
{
  const srv = await startFakeHttpLlm({ flavor: 'openai', responses: [{ status: 400, body: { error: { message: 'bad request' } } }] });
  const p = new OpenAIProvider(env(), profile(srv.url));
  let erro;
  try {
    await p.completion([{ role: 'user', content: 'oi' }], { tools: [] });
  } catch (e) { erro = e; }
  c.ok('openai: 400 não repete (barra na 1ª, sem retry)', srv.requests.length === 1 && /\[fatal\]/.test(erro?.message ?? ''), `reqs=${srv.requests.length} msg=${erro?.message?.slice(0, 50)}`);
  await srv.close();
}

// ── DSML orfao (tag de fechamento sem abertura) nao contamina o texto ──────
{
  const { stripToolArtifacts } = await import(path.join(RAIZ, 'dist', 'providers', 'sanitize-tool-artifacts.js'));
  const sobra = stripToolArtifacts('</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>');
  c.ok('sanitize: tag DSML de fechamento orfa e removida', sobra === '', JSON.stringify(sobra));
  const normal = 'Resposta normal com codigo.';
  c.ok('sanitize: texto normal passa intacto', stripToolArtifacts(normal) === normal);
  const bloco = stripToolArtifacts('<｜｜DSML｜｜ tool_calls>\n<｜｜DSML｜｜ invoke name="x">\n</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ tool_calls>');
  c.ok('sanitize: bloco DSML completo e removido', bloco === '', JSON.stringify(bloco));
}

c.end();
