#!/usr/bin/env node
/**
 * check-session-deps.mjs — U2 (PHASE-00): a injeção POR CÓDIGO funciona e é a
 * única porta de entrada para o dublê.
 *
 * Critério 2 (3.7): `runStageForTest` com o `FakeProvider` executa `review` e
 * `code` (sem modelo pago) e grava `executionTrace`, `cost` e `status` na tarefa.
 *
 * Critério 3 (3.7): check ESTÁTICO — nenhuma flag de CLI, variável de ambiente
 * nem campo de contrato (`context.json`) escolhe o provedor falso. A única via
 * é o parâmetro `deps` (código) de `buildSession`/`runStage`.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeProvider, checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const c = checker('check-session-deps');
const dir = mkdtempSync(path.join(tmpdir(), 'harness-deps-'));

// ── 1. runStageForTest com FakeProvider grava trace/cost/status ──────────────
// Fixture isolada: .harness/context.json mínimo e HARNESS_HOME temporário, para
// o ExecutionMemory e o monitor não tocarem o workspace real do usuário.
{
  const cwd = path.join(dir, 'fixture');
  mkdirSync(path.join(cwd, '.harness'), { recursive: true });
  writeFileSync(
    path.join(cwd, '.harness', 'context.json'),
    JSON.stringify({}) + '\n',
    'utf8',
  );

  const { loadEnv } = await import(path.join(RAIZ, 'dist', 'config', 'env.js'));
  const { runStageForTest } = await import(path.join(RAIZ, 'dist', 'cli', 'command-registry.js'));
  const { ExecutionMemory } = await import(path.join(RAIZ, 'dist', 'memory', 'ExecutionMemory.js'));

  // Relógio injetado: determinístico (mesma marca em início/fim/custo).
  const relogio = () => new Date('2026-12-29T12:00:00.000Z');
  const env = loadEnv(cwd);
  env.cwd = cwd;

  const flags = { provider: undefined, semSpec: true };
  const memoria = new ExecutionMemory(cwd);

  for (const stage of ['review', 'code']) {
    const taskId = `u2-${stage}`;
    await runStageForTest({
      env,
      flags,
      stage,
      taskId,
      userText: `tarefa de ${stage} com provedor falso`,
      // `update` cria se não existir (a task nasce aqui, sem passo anterior).
      ensureTask: () => memoria.update(taskId, () => {}),
      deps: {
        providerFactory: () => new FakeProvider({ script: [{ text: `resultado de ${stage}` }] }),
        now: relogio,
      },
    });

    const gravado = await memoria.load(taskId);
    const okStatus = Boolean(gravado?.status);
    const okTrace = (gravado?.executionTrace?.length ?? 0) > 0;
    const okCost = (gravado?.cost?.length ?? 0) > 0;
    c.ok(`runStageForTest(${stage}): grava status`, okStatus, `status=${gravado?.status}`);
    c.ok(`runStageForTest(${stage}): grava executionTrace`, okTrace, `${gravado?.executionTrace?.length} entrada(s)`);
    c.ok(`runStageForTest(${stage}): grava cost`, okCost, `${gravado?.cost?.length} entrada(s)`);
  }
}

// ── 2. a única via de injeção é código (deps) — nunca flag/env/contrato ──────
// Heurística estática: no módulo, `providerFactory` só aparece como
// `deps.providerFactory` (parâmetro de função), nunca lido de `process.env`,
// `flags.`, `local.config` ou `context.json`. O `FakeProvider` (dublê) nem é
// importado por este módulo — só o tipo `LLMProvider`.
{
  const fonte = readFileSync(path.join(RAIZ, 'src', 'cli', 'command-registry.ts'), 'utf8');

  // (a) a factory injetada é acessada SÓ via `deps.providerFactory`.
  const usaDeps = /deps\.providerFactory/.test(fonte);
  c.ok('check estático: factory é acessada via `deps.providerFactory`', usaDeps);

  // (b) nenhuma leitura de ambiente/escolha por env no caminho do provider.
  const naoEnv = !/providerFactory\s*[:=].*process\.env|process\.env.*providerFactory/.test(fonte);
  c.ok('check estático: nenhuma variável de ambiente escolhe a factory', naoEnv);

  // (c) nenhuma flag da CLI escolhe a factory (o override `flags.provider` só
  //     seleciona kiro/openai/claude REAIS, nunca um dublê).
  const naoFlag = !/flags\.\w*[Ff]ake|flags\.\w*Factory|providerFactory\s*=\s*flags/.test(fonte);
  c.ok('check estático: nenhuma flag da CLI escolhe a factory', naoFlag);

  // (d) o módulo não importa nem instancia o dublê (a menção em comentário de
  //     docstring não conta; importação/construção reais, sim).
  const importaFake = /import\s+.*FakeProvider|new\s+FakeProvider|FakeProvider\s*\(/.test(fonte);
  c.ok('check estático: o módulo não importa/instancia `FakeProvider`', !importaFake);

  // (e) a decisão de injeção não consulta `.harness/context.json`.
  const naoContrato = !/providerFactory[\s\S]{0,80}config\./.test(fonte);
  c.ok('check estático: a factory não é lida do contrato (config)', naoContrato);
}

rmSync(dir, { recursive: true, force: true });
c.end();
