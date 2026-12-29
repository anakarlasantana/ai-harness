#!/usr/bin/env node
/**
 * check-fakes.mjs — os dublês da PHASE-00 se comportam como especificado (U1).
 *
 * Prova: FakeProvider (texto, tool call, erro com status, atraso, abort, match,
 * registro das chamadas); FakeMcpServer via o McpClient REAL do harness (lista,
 * chama, isError, registro de chamadas, servidor que sai na partida);
 * FakeKiroCli (texto, pseudo-JSON, falha vazia, argumentos); FakeHttpLlm
 * (OpenAI/Claude, status, registro). Sem rede externa e sem credencial.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeProvider, checker, createFakeKiroCli, createFakeMcpServer, run, startFakeHttpLlm } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { McpClient } = await import(path.join(RAIZ, 'dist', 'mcp', 'McpClient.js'));
const c = checker('check-fakes');
const dir = mkdtempSync(path.join(tmpdir(), 'harness-fakes-'));

// FakeProvider
{
  const p = new FakeProvider({
    script: [
      { text: 'primeira' },
      { toolCalls: [{ name: 'srv.ler', arguments: { a: 1 } }] },
      { error: { status: 429, message: 'rate limit' } },
      { match: (m) => m.some((x) => x.content === 'gatilho'), text: 'casou' },
    ],
  });
  const r1 = await p.completion([{ role: 'user', content: 'x' }], { model: 'm1', tools: [{ server: 's', name: 't' }] });
  c.ok('FakeProvider: texto', r1.type === 'text' && r1.text === 'primeira');
  const r2 = await p.completion([{ role: 'user', content: 'x' }]);
  c.ok('FakeProvider: tool call com id', r2.type === 'tool_calls' && r2.toolCalls[0].name === 'srv.ler' && r2.toolCalls[0].id);
  let erro;
  try {
    await p.completion([{ role: 'user', content: 'x' }]);
  } catch (e) {
    erro = e;
  }
  c.ok('FakeProvider: erro com status', erro?.status === 429 && /rate limit/.test(erro.message));
  const r4 = await p.completion([{ role: 'user', content: 'gatilho' }]);
  c.ok('FakeProvider: match consome o passo condicionado', r4.text === 'casou');
  const r5 = await p.completion([{ role: 'user', content: 'x' }]);
  c.ok('FakeProvider: roteiro esgotado usa o fallback', r5.text === 'fim do roteiro');
  c.ok('FakeProvider: registra modelo e ferramentas da chamada', p.calls[0].model === 'm1' && p.calls[0].tools[0] === 's.t' && p.calls.length === 5);

  // Cancelamento por AbortSignal: determinístico, sem depender de tempo frágil.
  // Injeta dublês de relógio para OBSERVAR o clearTimeout (a mutação que remove
  // o clearTimeout precisa reprovar este check). O dublê registra o handle
  // limpo e se o timer disparou; o delay grande (200ms) jamais dispara porque o
  // abort em 20ms vence com margem folgada.
  const limpos = [];
  let disparou = false;
  const timers = {
    setTimeout: (fn, ms) => {
      const h = globalThis.setTimeout(() => {
        disparou = true;
        fn();
      }, ms);
      return h;
    },
    clearTimeout: (h) => {
      limpos.push(h);
      return globalThis.clearTimeout(h);
    },
  };
  const lento = new FakeProvider({ script: [{ delayMs: 200, text: 'tarde' }], timers });
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 20);
  let r6;
  try {
    await lento.completion([], { signal: ac.signal });
  } catch (e) {
    r6 = e;
  }
  c.ok('FakeProvider: abort rejeita com AbortError', r6?.name === 'AbortError', String(r6?.name));
  c.ok('FakeProvider: abort chama clearTimeout exatamente 1x', limpos.length === 1, `${limpos.length} clearTimeout(s)`);
  c.ok('FakeProvider: o timer do delay não disparou após o abort', disparou === false, String(disparou));
}

// FakeMcpServer pelo McpClient real
{
  const srv = createFakeMcpServer(dir, {
    name: 'fk',
    tools: [
      { name: 'ler', behavior: 'ok', text: 'conteudo' },
      { name: 'quebra', behavior: 'isError', text: 'deu ruim' },
      { name: 'env', behavior: 'printEnv' },
    ],
  });
  const client = new McpClient({ transport: 'stdio', name: 'fk', command: srv.config.command, args: srv.config.args });
  await client.connect();
  const tools = await client.listTools();
  c.ok('FakeMcpServer: lista as 3 ferramentas', tools.map((t) => t.name).sort().join() === 'env,ler,quebra');
  const r = await client.callTool('ler', { x: 1 });
  c.ok('FakeMcpServer: chamada ok', JSON.stringify(r).includes('conteudo'));
  const e = await client.callTool('quebra', {});
  c.ok('FakeMcpServer: isError devolvido', e.isError === true);
  const calls = srv.calls();
  c.ok('FakeMcpServer: registra as chamadas recebidas', calls.length === 2 && calls[0].name === 'ler' && calls[0].arguments.x === 1);
  c.ok('FakeMcpServer: pid do processo stdio exposto pelo McpClient', typeof client.pid === 'number' && client.pid > 0, String(client.pid));
  await client.close();

  const morto = createFakeMcpServer(dir, { name: 'morto', tools: [], exitOnStart: true });
  const cm = new McpClient({ transport: 'stdio', name: 'morto', command: morto.config.command, args: morto.config.args });
  let falhou = false;
  try {
    await Promise.race([cm.connect(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout do teste')), 10000))]);
  } catch {
    falhou = true;
  }
  c.ok('FakeMcpServer: servidor que sai na partida faz connect falhar', falhou);
  await cm.close();
}

// FakeKiroCli
{
  const k1 = createFakeKiroCli(path.join(dir, 'k1'), { mode: 'text', text: 'olá' });
  const r1 = run(k1.bin, ['chat', '--no-interactive', 'oi']);
  c.ok('FakeKiroCli: texto + rodapé de créditos', r1.status === 0 && r1.stdout.includes('olá') && r1.stdout.includes('Credits'));
  c.ok('FakeKiroCli: registra argumentos', k1.calls()[0].includes('--no-interactive'));
  const k2 = createFakeKiroCli(path.join(dir, 'k2'), { mode: 'tool', tool: { name: 'srv.t', arguments: { a: 1 } } });
  c.ok('FakeKiroCli: pseudo-JSON de ferramenta', JSON.parse(run(k2.bin, []).stdout.split('\n')[0]).tool_calls[0].name === 'srv.t');
  const k3 = createFakeKiroCli(path.join(dir, 'k3'), { mode: 'empty-fail' });
  const r3 = run(k3.bin, []);
  c.ok('FakeKiroCli: falha vazia', r3.status === 1 && r3.stdout === '');
}

// FakeHttpLlm
{
  const o = await startFakeHttpLlm({ flavor: 'openai', responses: [{}, { status: 429 }] });
  const r1 = await fetch(`${o.url}/v1/chat/completions`, { method: 'POST', body: JSON.stringify({ model: 'x', messages: [] }) });
  const b1 = await r1.json();
  c.ok('FakeHttpLlm openai: 200 com chat.completion', r1.status === 200 && b1.choices[0].message.content === 'ok');
  const r2 = await fetch(`${o.url}/v1/chat/completions`, { method: 'POST', body: '{}' });
  c.ok('FakeHttpLlm openai: status configurado', r2.status === 429);
  c.ok('FakeHttpLlm: registra corpo e caminho', o.requests[0].url === '/v1/chat/completions' && o.requests[0].body.model === 'x');
  await o.close();
  const a = await startFakeHttpLlm({ flavor: 'claude' });
  const b = await (await fetch(`${a.url}/v1/messages`, { method: 'POST', body: '{}' })).json();
  c.ok('FakeHttpLlm claude: formato messages', b.content[0].text === 'ok');
  await a.close();
}

rmSync(dir, { recursive: true, force: true });
c.end();
