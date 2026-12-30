#!/usr/bin/env node
/**
 * check-security-bypass.mjs — AUD-020: a suíte de CONTORNO de segurança.
 *
 * Agrega os checks de segurança já existentes e confirma que o contorno
 * (tentar burlar) continua barrado — e que continua barrado em PARALELO
 * (SEC-PAR: mesma barreira com `maxParallel > 1`).
 *
 * Não duplica asserções: executa os checks de segurança e soma o veredito.
 * Exit 0 se TODOS passam; 1 se algum reprova.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Checks que provam a barreira de segurança (AUD-001…023 + D8 + escopo). */
const SECURITY_CHECKS = [
  'check-approval-legacy',      // AUD-001/002: frontmatter/TTY forjado
  'check-approval-service',     // APV: aprovação assinada (Ed25519)
  'check-authorization',        // AUD-003: concessão de escopo
  'check-sandbox',              // AUD-004: sandbox/isolamento
  'check-credential-broker',    // AUD-006: credenciais por consumidor
  'check-tool-executor',        // AUD-007: envelope/injeção (T-16), execSafe declarado
  'check-mcp-runtime',          // AUD-008: MCP negado por padrão
  'check-exec-safe',            // AUD-009: whitelist/execSafe
  'check-security-policy',      // AUD-010/security policy
  'check-budget-pool',          // AUD-011: orçamento (BUD)
  'check-tool-permission',      // AUD-012: permissão/efeito
  'check-audit-log',            // AUD-013/014/015: auditoria/redação
  'check-redactor',             // AUD-015: segredo redigido
  'check-tool-runtime',         // AUD-016: caminho único (callTool)
  'check-legacy-flags',         // critério 5
  'check-templates-lock',       // AUD-018: procedência
  'check-grant-descriptor',     // D8: escalada indireta
  'check-guard',                // AUD-017: guard (bloqueio por classe)
  'check-prompt-authorization', // autorização do prompt
];

let falhas = 0;
const resultados = [];
for (const nome of SECURITY_CHECKS) {
  const arquivo = path.join(RAIZ, 'scripts', `${nome}.mjs`);
  const r = spawnSync(process.execPath, [arquivo], { cwd: RAIZ, encoding: 'utf8', timeout: 120_000 });
  const ok = r.status === 0;
  resultados.push({ nome, ok, status: r.status });
  if (!ok) {
    falhas++;
    console.error(`  FAIL ${nome} (exit=${r.status})`);
    const saida = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
    if (saida) console.error(saida.split('\n').slice(-6).join('\n'));
  }
}

// SEC-PAR: a barreira de permissão continua valendo com `maxParallel > 1`.
// Usa o escalonador paralelo real (TaskRunner, maxParallel=3) com 3 tarefas
// que tentam uma ferramenta FORA da concessão: todas negadas, nenhuma executada.
{
  const { TaskGraph, TaskRunner } = await import(path.join(RAIZ, 'dist', 'runtime', 'TaskRunner.js')).then(async (m) => {
    const g = await import(path.join(RAIZ, 'dist', 'runtime', 'TaskGraph.js'));
    return { TaskGraph: g.TaskGraph, TaskRunner: m.TaskRunner };
  });
  const { ToolRegistry } = await import(path.join(RAIZ, 'dist', 'tools', 'ToolRegistry.js'));
  const { ToolPermissionEngine } = await import(path.join(RAIZ, 'dist', 'tools', 'ToolPermissionEngine.js'));
  const { ToolExecutor } = await import(path.join(RAIZ, 'dist', 'tools', 'ToolExecutor.js'));
  const reg = new ToolRegistry();
  reg.register({ id: 'srv.get_ok', source: 'mcp', origin: { server: 'srv' } });
  reg.register({ id: 'srv.update_denied', source: 'mcp', origin: { server: 'srv' } });
  const grant = { allow: ['srv.*'], effects: ['read'], scopesRequired: {} };
  const exec = new ToolExecutor({ registry: reg, permission: new ToolPermissionEngine() });
  let executadas = 0;
  const node = (id) => ({ id, goal: id, dependsOn: [], scope: ['src/**'], boundary: 'produto', covers: [], repos: [], verifier: { commands: [], requireDiffInScope: false }, maxAttempts: 1, state: 'pending', attempts: 0, evidence: [], updatedAt: 'x' });
  const g = new TaskGraph('secpar', [node('A'), node('B'), node('C')]);
  const runner = new TaskRunner({
    graph: g, maxParallel: 3,
    runAgent: async () => {
      const r = await exec.execute(
        { id: 'c', name: 'srv.update_denied', arguments: {} },
        { traceId: 'secpar', taskId: 't', agentId: 'a', parentId: null, stage: 'code', grant, signal: new AbortController().signal },
      );
      if (r.ok) executadas++;
      return { status: r.ok ? 'completed' : 'failed', summary: r.ok ? 'ok' : r.error, claims: [], questions: [] };
    },
  });
  await runner.run();
  const ok = executadas === 0 && runner.observedMaxParallel > 1;
  resultados.push({ nome: 'SEC-PAR (3 tarefas paralelas pedindo ferramenta negada)', ok, status: ok ? 0 : 1 });
  if (!ok) { falhas++; console.error(`  FAIL SEC-PAR: executadas=${executadas} maxParalelo=${runner.observedMaxParallel}`); }
}

if (falhas === 0) {
  console.log(`check-security-bypass: tudo ok (${resultados.length} barreiras)`);
  process.exit(0);
} else {
  console.error(`\ncheck-security-bypass: FALHOU (${falhas} reprovada(s))`);
  process.exit(1);
}
