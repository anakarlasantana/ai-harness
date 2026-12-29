/**
 * fakes.mjs — dublês determinísticos compartilhados pelos checks (PHASE-00 U1).
 *
 * POR QUE existe: os checks criavam provedores falsos ad hoc (check-agent-event,
 * bench-fanout), sem erro, atraso, tool call nem troca de modelo. Aqui ficam os
 * dublês únicos que as fases seguintes usam para provar comportamento SEM chamar
 * modelo pago nem servidor real.
 *
 *   FakeProvider   — implementa `LLMProvider` por roteiro (texto, tool calls, erro, atraso).
 *   FakeMcpServer  — servidor MCP stdio REAL (SDK oficial), comportamento por ferramenta,
 *                    registra as chamadas recebidas em arquivo (prova de que algo NÃO chegou).
 *   FakeKiroCli    — executável que imita o `kiro-cli chat` (texto, pseudo-JSON, código, atraso).
 *   FakeHttpLlm    — servidor HTTP local `chat/completions` (OpenAI) e `messages` (Claude).
 *
 * Nenhum dublê é alcançável pela CLI: só quem importa este arquivo (os checks).
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// ── FakeProvider ──────────────────────────────────────────────────────────────

/**
 * Passo do roteiro:
 *   { text }                         → resposta final
 *   { toolCalls: [{ name, arguments }] }
 *   { error: { status?, message } }  → lança um erro com `.status`
 *   { delayMs, ...outro }            → espera antes de responder (respeita `options.signal`)
 *   { match: (messages, options) => bool, ...outro } → só consome quando casa
 * Com o roteiro esgotado, repete `fallback` (padrão: texto "fim do roteiro").
 */
export class FakeProvider {
  constructor({ name = 'fake', script = [], fallback = { text: 'fim do roteiro' }, timers } = {}) {
    this.name = name;
    this.script = [...script];
    this.fallback = fallback;
    this.calls = [];
    // Relógio injetado (princípio do master spec §7.1): por padrão, os globais.
    // Os checks injetam dublês para observar `clearTimeout` sem depender de tempo
    // de parede nem de snapshot de estado global (`getActiveResourcesInfo`).
    this.timers = timers ?? { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  }

  async completion(messages, options = {}) {
    this.calls.push({
      messages: messages.map((m) => ({ ...m })),
      model: options.model,
      effort: options.effort,
      tools: (options.tools ?? []).map((t) => `${t.server}.${t.name}`),
      hasSignal: Boolean(options.signal),
    });
    let idx = this.script.findIndex((s) => !s.match || s.match(messages, options));
    const step = idx >= 0 ? this.script.splice(idx, 1)[0] : this.fallback;
    if (step.delayMs) {
      await new Promise((resolve, reject) => {
        const t = this.timers.setTimeout(resolve, step.delayMs);
        options.signal?.addEventListener?.('abort', () => {
          this.timers.clearTimeout(t);
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        });
      });
    }
    if (step.error) {
      const err = new Error(step.error.message ?? 'erro do fake');
      if (step.error.status) err.status = step.error.status;
      throw err;
    }
    if (step.toolCalls) {
      return {
        type: 'tool_calls',
        text: step.text ?? '',
        toolCalls: step.toolCalls.map((c, i) => ({ id: c.id ?? `call_${this.calls.length}_${i}`, name: c.name, arguments: c.arguments ?? {} })),
      };
    }
    return { type: 'text', text: step.text ?? '' };
  }
}

// ── FakeMcpServer ─────────────────────────────────────────────────────────────

/**
 * Gera o script do servidor e a configuração `{ command, args }` para o McpRegistry.
 * tools: [{ name, description?, behavior: 'ok'|'isError'|'sleep'|'malformed'|'huge'|'printEnv', sleepMs?, sizeBytes?, text? }]
 * exitOnStart: true → o processo sai antes de responder ao `initialize`.
 */
export function createFakeMcpServer(dir, { name = 'fake', tools = [], exitOnStart = false } = {}) {
  mkdirSync(dir, { recursive: true });
  const toolsFile = path.join(dir, `${name}-tools.json`);
  const callsFile = path.join(dir, `${name}-calls.jsonl`);
  writeFileSync(toolsFile, JSON.stringify(tools), 'utf8');
  const sdk = path.join(RAIZ, 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm');
  const script = path.join(dir, `${name}-server.mjs`);
  writeFileSync(
    script,
    `import { appendFileSync, readFileSync } from 'node:fs';
${exitOnStart ? 'process.exit(3);' : ''}
const { Server } = await import(${JSON.stringify(path.join(sdk, 'server', 'index.js'))});
const { StdioServerTransport } = await import(${JSON.stringify(path.join(sdk, 'server', 'stdio.js'))});
const { ListToolsRequestSchema, CallToolRequestSchema } = await import(${JSON.stringify(path.join(sdk, 'types.js'))});
const tools = JSON.parse(readFileSync(${JSON.stringify(toolsFile)}, 'utf8'));
const server = new Server({ name: ${JSON.stringify(name)}, version: '0.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: tools.map((t) => ({ name: t.name, description: t.description ?? t.name, inputSchema: t.inputSchema ?? { type: 'object', properties: {} } })),
}));
server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const t = tools.find((x) => x.name === req.params.name);
  appendFileSync(${JSON.stringify(callsFile)}, JSON.stringify({ name: req.params.name, arguments: req.params.arguments ?? {} }) + '\\n');
  if (!t) return { content: [{ type: 'text', text: 'desconhecida' }], isError: true };
  if (t.behavior === 'sleep') await new Promise((r) => setTimeout(r, t.sleepMs ?? 60000));
  if (t.behavior === 'isError') return { content: [{ type: 'text', text: t.text ?? 'falhou' }], isError: true };
  if (t.behavior === 'malformed') return { content: 'nao-e-array' };
  if (t.behavior === 'huge') return { content: [{ type: 'text', text: 'x'.repeat(t.sizeBytes ?? 1024 * 1024) }] };
  if (t.behavior === 'printEnv') return { content: [{ type: 'text', text: JSON.stringify(Object.keys(process.env).sort()) }] };
  return { content: [{ type: 'text', text: t.text ?? 'ok:' + req.params.name }] };
});
await server.connect(new StdioServerTransport());
`,
    'utf8',
  );
  return {
    config: { command: process.execPath, args: [script] },
    callsFile,
    calls: () => (existsSync(callsFile) ? readFileSync(callsFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
  };
}

// ── FakeKiroCli ───────────────────────────────────────────────────────────────

/**
 * Executável que imita `kiro-cli chat --no-interactive …`.
 * mode: 'text' | 'tool' | 'empty-fail' | 'sleep'
 * Grava os argumentos recebidos em `<dir>/kiro-args.jsonl`.
 */
export function createFakeKiroCli(dir, { mode = 'text', text = 'resposta do kiro falso', tool = null, sleepSec = 2, exitCode = 0 } = {}) {
  mkdirSync(dir, { recursive: true });
  const bin = path.join(dir, 'kiro-cli');
  const argsFile = path.join(dir, 'kiro-args.jsonl');
  const saida =
    mode === 'tool'
      ? JSON.stringify({ tool_calls: [tool ?? { name: 'srv.tool', arguments: {} }] })
      : mode === 'empty-fail'
        ? ''
        : text;
  writeFileSync(
    bin,
    `#!${process.execPath}
import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)) + '\\n');
${mode === 'sleep' ? `await new Promise((r) => setTimeout(r, ${sleepSec * 1000}));` : ''}
process.stdout.write(${JSON.stringify(saida)} + ${mode === 'empty-fail' ? "''" : "'\\n\\n▸ Credits: 0.01 • Time: 1s\\n'"});
process.exit(${mode === 'empty-fail' ? 1 : exitCode});
`,
    'utf8',
  );
  chmodSync(bin, 0o755);
  return {
    bin,
    calls: () => (existsSync(argsFile) ? readFileSync(argsFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
  };
}

// ── FakeHttpLlm ───────────────────────────────────────────────────────────────

/**
 * Servidor local. `responses` é uma fila; cada item:
 *   { status?: number, body?: object, delayMs?: number }
 * Para OpenAI o `body` padrão é um chat.completion com texto; para Claude, um `messages`.
 * Registra cada requisição (método, caminho, corpo) em `requests`.
 */
export async function startFakeHttpLlm({ responses = [], flavor = 'openai' } = {}) {
  const requests = [];
  const fila = [...responses];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', async () => {
      let body = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = raw;
      }
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      const r = fila.shift() ?? {};
      if (r.delayMs) await new Promise((x) => setTimeout(x, r.delayMs));
      const status = r.status ?? 200;
      const padrao =
        flavor === 'openai'
          ? { id: 'x', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }] }
          : { id: 'x', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' };
      const corpo = JSON.stringify(r.body ?? (status === 200 ? padrao : { error: { message: `erro ${status}` } }));
      // `content-length` + `connection: close`: sem isto, o SDK `openai` (undici)
      // lê a resposta como `Premature close` e re-executa — o fake precisa ser
      // fiel a um servidor HTTP real para a caracterização do provedor (U4).
      res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(corpo), connection: 'close' });
      res.end(corpo);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  return { url: `http://127.0.0.1:${port}`, requests, close: () => new Promise((r) => server.close(r)) };
}

// ── utilitários de check ──────────────────────────────────────────────────────

/** Coletor de resultados com suporte a asserção `@legacy` (comportamento errado fixado). */
export function checker(nome) {
  const falhas = [];
  const legados = [];
  return {
    ok(desc, cond, det = '') {
      if (cond) console.log(`  ok   ${desc}`);
      else falhas.push(`${desc}${det ? ` — ${det}` : ''}`);
    },
    /** Fixa um comportamento ERRADO atual. Reprova se o comportamento MUDAR sem a fase inverter o teste. */
    legacy(achado, desc, cond, det = '') {
      if (cond) {
        console.log(`  legacy ${achado}: ${desc}`);
        legados.push(achado);
      } else falhas.push(`@legacy ${achado} mudou sem inversão: ${desc}${det ? ` — ${det}` : ''}`);
    },
    skip(desc, motivo) {
      console.log(`  skip ${desc} (${motivo})`);
    },
    end() {
      if (falhas.length) {
        console.error(`\n${nome}: FALHOU`);
        for (const f of falhas) console.error(`  - ${f}`);
        process.exit(1);
      }
      console.log(`${nome}: tudo ok${legados.length ? ` (${legados.length} @legacy)` : ''}`);
    },
  };
}

/** `true` se o pid ainda existe. */
export function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

/** Executa um comando e devolve status/stdout/stderr (para checks de CLI). */
export function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}
