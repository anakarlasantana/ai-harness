/**
 * PHASE-03 U8 — `ai run start|status|resume|cancel|rollback` (spec 3.5).
 *
 * A superfície do CLI é a de `docs/glossario.md` (fonte única). O comando é
 * genérico: o plano vem do `tarefas.md`/`tasks.md` aprovado; o `trace` é o id
 * do run; o estado vive em `<HARNESS_HOME>/runs/<target>/<trace>/graph.json`.
 */
import type { Command } from 'commander';
import path from 'node:path';
import { LocalContextLoader } from '../context/LocalContextLoader.js';
import { log } from '../core/logger.js';
import { parseTaskPlan } from '../spec/TaskPlan.js';
import { planToGraph } from '../runtime/PlanToGraph.js';
import { TaskStore, runDir } from '../runtime/TaskStore.js';
import { WorkspaceManager } from '../runtime/WorkspaceManager.js';
import { CheckpointManager } from '../runtime/CheckpointManager.js';
import { triage } from '../agents/Triage.js';
import { limitsOf } from '../agents/Limits.js';
import { orientationFor } from '../context/AgentOrientation.js';
import { evaluatePlanRisk } from '../spec/TaskPlan.js';
import fs, { readdirSync, existsSync, writeFileSync } from 'node:fs';

function targetOf(cwd: string): string {
  return path.basename(cwd);
}

function specsDir(cwd: string): string {
  const cfg = LocalContextLoader.load(cwd).config as { demands?: { specDir?: string } };
  return cfg.demands?.specDir ?? 'spec';
}

function findSpecDir(cwd: string, id: string): string | null {
  const base = path.join(cwd, specsDir(cwd));
  if (!existsSync(base)) return null;
  for (const d of readdirSync(base, { withFileTypes: true })) {
    if (d.isDirectory() && (d.name === id || d.name.startsWith(`${id}-`) || d.name.startsWith(`${id}_`))) {
      return path.join(base, d.name);
    }
  }
  return null;
}

/** Resolve o trace a usar: `--trace` ou `ai run status` lista. */
function resolveTrace(cwd: string, trace?: string): string {
  if (trace) return trace;
  const dir = path.join(runDir(targetOf(cwd), '_'));
  const base = path.dirname(dir);
  if (existsSync(base)) {
    const cands = readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    if (cands.length === 1) return cands[0]!;
  }
  return 'latest';
}

export function registerRunCommands(program: Command): void {
  const run = program.command('run').description('Executa um plano aprovado como grafo de tarefas (PHASE-03)');

  run
    .command('start')
    .argument('<trace>', 'identificador do run')
    .argument('[spec]', 'id da spec com tarefas.md/tasks.md')
    .option('--supervisor <modo>', 'auto|off (decide pela Triagem determinística)', 'off')
    .option('--parallel <n>', 'teto de concorrência do TaskRunner (PHASE-05; default: agents.limits.maxParallel)')
    .option('--json', 'saída em JSON')
    .action((trace: string, spec: string | undefined, opts: { json?: boolean; supervisor?: string; parallel?: string }) => {
      const cwd = process.cwd();
      const specId = spec ?? trace;
      const specDir = findSpecDir(cwd, specId);
      if (!specDir) {
        log.err(`spec não encontrada: "${specId}" (procurei em ${specsDir(cwd)}/)`);
        process.exitCode = 1;
        return;
      }
      const plano = parseTaskPlan(specDir);
      if (!plano.existe || plano.tarefas.length === 0) {
        log.err(`sem plano de tarefas em ${specDir} (tarefas.md/tasks.md)`);
        process.exitCode = 1;
        return;
      }
      const localCfg = LocalContextLoader.load(cwd).config;
      const declaredReposCfg = Object.keys((localCfg as { repos?: Record<string, unknown> }).repos ?? {});
      // H7 (R4): `agents.limits` do contrato (defaults D8) vale para a execução —
      // `maxAttemptsPerTask` no grafo e `maxParallel` como teto padrão do TaskRunner.
      const limits = limitsOf(localCfg);
      const graph = planToGraph(plano, trace, { declaredRepos: declaredReposCfg, maxAttempts: limits.maxAttemptsPerTask } as never);
      const store = new TaskStore(targetOf(cwd), trace);
      const fp = store.save(graph);
      // PHASE-04 U8: `--supervisor auto|off` — a Triagem determinística decide
      // se o Supervisor é usado. O padrão é `off` até o gate (spec 3.9).
      const risco = evaluatePlanRisk(plano);
      const reposPlano = planToGraphRepos(plano.tarefas, declaredReposCfg);
      const cls = triage({
        prompt: specId,
        hasApprovedPlan: true,
        taskCount: plano.tarefas.length,
        requiresHumanRisk: risco.exige,
        repoCount: reposPlano.length,
      }).cls;
      const supervisor = opts.supervisor === 'auto' ? cls === 'complex' : false;
      // branch de integração em cada repositório (raiz .git ou repos filhos)
      const wm = new WorkspaceManager(targetOf(cwd), trace);
      const repos = planToGraphRepos(plano.tarefas, declaredReposCfg);
      for (const r of repos) {
        const repoDir = path.join(cwd, r);
        if (existsSync(path.join(repoDir, '.git'))) wm.createIntegrationBranch(repoDir);
      }
      // PHASE-05 (Parte 5): `--parallel <n>` grava o teto de concorrência do
      // TaskRunner no run (`run.json`), sem mudar o grafo. Sem a flag vale
      // `agents.limits.maxParallel` do contrato (D8: 3; `1` = sequencial).
      const parallel = opts.parallel !== undefined ? Math.max(1, Math.floor(Number(opts.parallel)) || 1) : limits.maxParallel;
      writeFileSync(
        path.join(path.dirname(fp), 'run.json'),
        JSON.stringify(
          {
            trace, maxParallel: parallel, supervisor, triage: cls,
            limits: { maxDepth: limits.maxDepth, maxAgentsPerTrace: limits.maxAgentsPerTrace, maxAttemptsPerTask: limits.maxAttemptsPerTask },
          },
          null,
          2,
        ),
      );
      if (opts.json) process.stdout.write(JSON.stringify({ trace, tasks: graph.all().length, graph: fp, triage: cls, supervisor, maxParallel: parallel }) + '\n');
      else log.ok(`run ${trace}: ${graph.all().length} tarefa(s); grafo em ${fp} (triagem=${cls}, supervisor=${supervisor ? 'on' : 'off'}, parallel=${parallel})`);
    });

  run
    .command('step')
    .argument('<trace>', 'identificador do run')
    .option('--runner <nome>', 'agente: stage (plano interno) | cline (Cline CLI) | cli (CLI declarado em agents.cli do alvo)', 'stage')
    .option('--model <nome>', 'modelo do Cline (default deepseek-flash)')
    .option('--provider <nome>', 'provider do Cline (default openai)')
    .option('--json', 'saída em JSON')
    .action(async (trace: string, opts: { json?: boolean; runner?: string; model?: string; provider?: string }) => {
      const cwd = process.cwd();
      const store = new TaskStore(targetOf(cwd), trace);
      const g = store.load();
      if (!g) { log.warn(`run "${trace}" não encontrado`); process.exitCode = 1; return; }
      // PHASE-05 U1: executa as tarefas `ready` via TaskRunner (maxParallel do run.json).
      const { TaskRunner } = await import('../runtime/TaskRunner.js');
      const { readFileSync } = await import('node:fs');
      const runJsonPath = path.join(runDir(targetOf(cwd), trace), 'run.json');
      let maxParallel = 1;
      try { maxParallel = Math.max(1, Number(JSON.parse(readFileSync(runJsonPath, 'utf8')).maxParallel) || 1); } catch { /* default 1 */ }
      const { loadEnv } = await import('../config/env.js');
      const { ExecutionMemory } = await import('../memory/ExecutionMemory.js');
      const { runStageForTest } = await import('./command-registry.js');
      const env = loadEnv(cwd);
      const mem = new ExecutionMemory(cwd);
      // PHASE-05-06: `--runner cline` delega ao Cline (deepseek) no worktree da tarefa;
      // `stage` mantém o plano interno (runStageForTest).
      const runnerName = opts.runner ?? 'stage';
      const wm = new WorkspaceManager(targetOf(cwd), trace);
      const repoOf = (task: { repos?: string[] }): string | undefined => {
        const r = task.repos?.[0];
        if (!r) return cwd;
        const sub = path.join(cwd, r);
        // workspace multi-repo (IN) tem <repo>/.git; clone isolado só tem cwd/.git
        if (existsSync(path.join(sub, '.git'))) return sub;
        if (existsSync(path.join(cwd, '.git'))) return cwd;
        return sub;
      };
      let clineRuntime: typeof import('../agents/runtimes/ClineCliRuntime.js') | null = null;
      if (runnerName === 'cline') clineRuntime = await import('../agents/runtimes/ClineCliRuntime.js');
      // PHASE-04 U3 — `--runner cli`: o CLI que o ALVO declara (`agents.cli`) —
      // genérico (cline, kiro-cli, claude, codex…). Sem declaração → erro claro.
      let cliRuntime: import('../agents/runtimes/CliAgentRuntime.js').CliAgentRuntime | null = null;
      if (runnerName === 'cli') {
        const { CliAgentRuntime } = await import('../agents/runtimes/CliAgentRuntime.js');
        cliRuntime = new CliAgentRuntime(cwd);
        if (!cliRuntime.config) {
          log.err(`--runner cli: ${cliRuntime.unavailableReason}`);
          process.exitCode = 1;
          return;
        }
      }
      const runner = new TaskRunner({
        graph: g,
        store,
        maxParallel,
        workspace: wm,
        repoOf,
        runAgent: async (task) => {
          if ((runnerName === 'cline' && clineRuntime) || (runnerName === 'cli' && cliRuntime)) {
            const repo = repoOf(task) ?? cwd;
            const wt = wm.prepare(repo, task.id);
            // node_modules do clone (quando houver) vira symlink na worktree — o
            // Cline precisa de eslint/vitest; node_modules é artefato, não é rastreado.
            try {
              const nmFonte = path.join(cwd, 'node_modules');
              const nmWt = path.join(wt.dir, 'node_modules');
              if (fs.existsSync(nmFonte) && !fs.existsSync(nmWt)) fs.symlinkSync(nmFonte, nmWt);
            } catch { /* optional */ }
            const prompt = [
              orientationFor({ etapa: 'code' }),
              '',
              `Tarefa ${task.id}: ${task.goal}`,
              `Diretório de trabalho (worktree da tarefa): ${wt.dir}`,
              `Escopo (so mexa nestes caminhos, relativos à worktree): ${(task.scope ?? []).join(', ') || '(livre)'}`,
              'Implemente e deixe o diff dentro do escopo. Resuma o que fez no final.',
            ].join('\n');
            if (runnerName === 'cli' && cliRuntime) {
              const r = await cliRuntime.run({
                agentId: `cli:${task.id}`,
                role: 'developer',
                taskId: task.id,
                goal: task.goal,
                systemPrompt: '',
                userTask: prompt,
                model: opts.model,
                cwd: wt.dir,
              });
              log.info(`[runner cli] task=${task.id} status=${r.status}`);
              return r;
            }
            if (!clineRuntime) throw new Error('runner cline sem runtime');
            const r = await clineRuntime.runClineCli(prompt, { cwd: wt.dir, model: opts.model, provider: opts.provider, trust: true, timeoutMs: 20 * 60_000 });
            // Tokens reais do provedor (o Cline informa `usage` no run_result):
            // impresso no MESMO formato do `ai build code --runner cline` para o
            // driver do 6.4 colher de stdout nos dois fluxos.
            log.info(
              `[runner cline] task=${task.id} ok=${r.ok} iterações=${r.iterations ?? '-'}` +
                (r.usage ? ` in=${r.usage.inputTokens ?? 0} out=${r.usage.outputTokens ?? 0}` : ''),
            );
            return { status: r.ok ? 'completed' : 'failed', summary: (r.text || `cline exit=${r.exitCode}`).slice(0, 4000), claims: [], questions: [] };
          }
          await runStageForTest({
            env, flags: {}, stage: 'code', taskId: `${trace}-${task.id}`, userText: task.goal,
            ensureTask: () => mem.update(`${trace}-${task.id}`, () => {}),
          });
          return { status: 'completed', summary: 'executado via ai run step', claims: [], questions: [] };
        },
      });
      const sum = await runner.run();
      // PHASE-04 U7 (SUP-10/11) — "comprovar a conclusão": relatório consolidado
      // por tarefa (critério → evidência → arquivos → agente), gravado no run.
      // O `allFinal` só é true quando TODAS as tarefas terminaram `done`/`integrated`.
      try {
        const { consolidate } = await import('../agents/Consolidator.js');
        const relatorio = consolidate(trace, g.all());
        writeFileSync(path.join(path.dirname(runJsonPath), 'consolidated.json'), JSON.stringify(relatorio, null, 2));
        log.info(
          `consolidado: ${relatorio.tasks.length} tarefa(s) · allFinal=${relatorio.allFinal} → ` +
            path.join(path.dirname(runJsonPath), 'consolidated.json'),
        );
      } catch (err) {
        // relatório é observabilidade; nunca derruba o step
        log.warn(`consolidado não foi gerado: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (opts.json) process.stdout.write(JSON.stringify({ trace, maxParallel, ...sum }) + '\n');
      else log.ok(`run ${trace}: step ok (done=${sum.done.length} blocked=${sum.blocked.length} pending=${sum.pending.length})`);
    });

  run
    .command('status')
    .argument('[trace]', 'identificador do run')
    .option('--json', 'saída em JSON')
    .action((trace: string | undefined, opts: { json?: boolean }) => {
      const cwd = process.cwd();
      const t = resolveTrace(cwd, trace);
      const store = new TaskStore(targetOf(cwd), t);
      const g = store.load();
      if (!g) {
        if (opts.json) process.stdout.write(JSON.stringify({ trace: t, tasks: [] }) + '\n');
        else log.warn(`run "${t}" não encontrado`);
        process.exitCode = 1;
        return;
      }
      if (opts.json) {
        process.stdout.write(JSON.stringify({ trace: t, tasks: g.all().map((n) => ({ id: n.id, state: n.state, attempts: n.attempts })) }) + '\n');
        return;
      }
      for (const n of g.all()) log.info(`${n.id} · ${n.state}${n.blockedReason ? ` (${n.blockedReason})` : ''}`);
    });

  run
    .command('resume')
    .argument('[trace]', 'identificador do run')
    .option('--json', 'saída em JSON')
    .action((trace: string | undefined, opts: { json?: boolean }) => {
      const cwd = process.cwd();
      const t = resolveTrace(cwd, trace);
      const store = new TaskStore(targetOf(cwd), t);
      const g = store.load();
      if (!g) {
        if (opts.json) process.stdout.write(JSON.stringify({ trace: t, resumed: false }) + '\n');
        else log.warn(`run "${t}" não encontrado`);
        process.exitCode = 1;
        return;
      }
      // running sem processo vivo → ready (spec 3.4); done/integrated não reexecuta
      const retomadas: string[] = [];
      for (const n of g.all()) {
        if (n.state === 'running') {
          try { g.transition(n.id, 'cancelled'); } catch { /* transição inválida não derruba */ }
          retomadas.push(n.id);
        }
      }
      store.save(g);
      if (opts.json) process.stdout.write(JSON.stringify({ trace: t, tasks: g.all().map((n) => ({ id: n.id, state: n.state })) }) + '\n');
      else log.ok(`run ${t}: retomada pronta (${retomadas.length} tarefa(s) liberada(s) para new run)`);
    });

  run
    .command('cancel')
    .argument('<trace>', 'identificador do run')
    .argument('[task]', 'tarefa específica (default: todas as running)')
    .option('--json', 'saída em JSON')
    .action((trace: string, task: string | undefined, opts: { json?: boolean }) => {
      const cwd = process.cwd();
      const store = new TaskStore(targetOf(cwd), trace);
      const g = store.load();
      if (!g) { process.exitCode = 1; return; }
      const alvos = task ? [task] : g.all().filter((n) => n.state === 'running' || n.state === 'ready').map((n) => n.id);
      let n = 0;
      for (const id of alvos) {
        try { g.transition(id, 'cancelled'); n++; } catch { /* inválida */ }
      }
      store.save(g);
      if (opts.json) process.stdout.write(JSON.stringify({ trace, cancelled: alvos.length - (alvos.length - n) }) + '\n');
      else log.ok(`run ${trace}: ${n} tarefa(s) cancelada(s)`);
    });

  run
    .command('rollback')
    .argument('<trace>', 'identificador do run')
    .argument('<task>', 'tarefa a reverter')
    .option('--json', 'saída em JSON')
    .action((trace: string, task: string, opts: { json?: boolean }) => {
      const cwd = process.cwd();
      const store = new TaskStore(targetOf(cwd), trace);
      const g = store.load();
      if (!g) { process.exitCode = 1; return; }
      const node = g.get(task);
      if (!node) { log.err(`tarefa "${task}" não existe no run "${trace}"`); process.exitCode = 1; return; }
      // PHASE-03 U9: antes da integração remove a worktree e a branch; depois,
      // git revert na branch de integração. Nunca reset/force.
      const ck = new CheckpointManager(targetOf(cwd), trace);
      const repoDir = node.repos?.[0] ? path.join(cwd, node.repos[0]) : cwd;
      const rb = ck.rollbackTask(repoDir, task, node.state === 'integrated');
      let rolled = false;
      if (rb.ok) { try { g.transition(task, 'rolled_back'); rolled = true; } catch { /* estado não permite */ } }
      else { try { g.transition(task, 'blocked'); node.blockedReason = rb.reason; } catch { /* nada */ } }
      store.save(g);
      if (opts.json) process.stdout.write(JSON.stringify({ trace, task, rolled, action: rb.action, reason: rb.reason ?? null }) + '\n');
      else if (rolled) log.ok(`run ${trace}: ${task} → rolled_back (${rb.action})`);
      else log.warn(`run ${trace}: ${task} rollback falhou (${rb.action}): ${rb.reason ?? ''}`);
    });
}

/**
 * Repos do plano. A tarefa que declara repo (cabeçalho de seção do tasks.md —
 * `## Backend — … repo \`sin.backend\``, formato do IN) manda. Sem repo na
 * tarefa, vale o primeiro segmento do escopo quando ele é um repo declarado no
 * contrato; e, se nada casar, os repos declarados (formato IN de caminho
 * relativo `src/views/...`, sem prefixo).
 */
function planToGraphRepos(tarefas: Array<{ escopo: string[]; repo?: string }>, declaredRepos?: string[]): string[] {
  const declarados = new Set(declaredRepos ?? []);
  const out = new Set<string>();
  for (const t of tarefas) {
    if (t.repo) {
      out.add(t.repo);
      continue;
    }
    for (const p of t.escopo) {
      const seg = p.split('/')[0];
      if (seg && !seg.includes('*') && (declarados.size === 0 || declarados.has(seg))) out.add(seg);
    }
  }
  // nenhum repo identificado → os repos são os declarados (formato IN).
  if (out.size === 0 && declarados.size > 0) for (const d of declarados) out.add(d);
  return [...out];
}
