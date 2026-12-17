import type { Command } from 'commander';
import path from 'node:path';
import { log } from '../core/logger.js';
import { LocalContextLoader } from '../context/LocalContextLoader.js';
import { UmbrellaSync, type UmbrellaConfig } from '../context/UmbrellaSync.js';

/**
 * `ai ops umbrella` — o guarda-chuva cross-tool.
 *
 * `sync` gera (0 crédito) os arquivos de regra que cada provedor lê; `check`
 * é o gate: com `.harness/` presente, provedor declarado sem o bloco reprova.
 * Genérico por construção: os provedores vêm do contrato do alvo.
 */
export function registerUmbrellaCommands(ops: Command): void {
  const umbrella = ops
    .command('umbrella')
    .description('Guarda-chuva cross-tool: gera a regra do harness para cada provedor (0 crédito)');

  umbrella
    .command('sync')
    .description('Gera/mescla o bloco do harness nos arquivos de regra de cada provedor')
    .option('--emit', 'grava os arquivos (sem --emit, só mostra o plano)')
    .option('--json', 'saída em JSON')
    .action((opts: { emit?: boolean; json?: boolean }) => {
      const { config, cwd } = umbrellaFromCwd();
      const sync = new UmbrellaSync(cwd, config);
      const result = opts.emit ? sync.emit() : sync.plan();

      if (opts.json) {
        process.stdout.write(
          `${JSON.stringify(
            {
              files: result.files.map((f) => ({ provider: f.provider, path: f.path, merge: f.merge })),
              hookFiles: (result.hookFiles ?? []).map((f) => ({ provider: f.provider, path: f.path, merge: f.merge })),
              semHook: result.semHook ?? [],
              problems: result.problems,
            },
            null,
            2,
          )}\n`,
        );
        return;
      }

      for (const p of result.problems) log.warn(p);
      for (const f of result.files) {
        const acao = opts.emit ? (f.merge ? 'mesclado' : 'gravado') : 'planejado';
        log.info(`  ${f.provider.padEnd(8)} ${f.path} (${acao})`);
      }
      for (const f of result.hookFiles ?? []) {
        const acao = opts.emit ? (f.merge ? 'mesclado' : 'gravado') : 'planejado';
        log.info(`  ${f.provider.padEnd(8)} ${f.path} (${acao} hook)`);
      }
      for (const p of result.semHook ?? []) log.info(`  ${p.padEnd(8)} (sem mecanismo de hook — só a regra)`);
      const total = result.files.length + (result.hookFiles?.length ?? 0);
      if (opts.emit) log.ok(`guarda-chuva: ${total} arquivo(s) em ${cwd}`);
      else log.warn('sem --emit: nada foi gravado (use --emit para gravar)');
    });

  umbrella
    .command('check')
    .description('Gate: com .harness/ presente, cada provedor declarado tem o bloco do harness')
    .option('--json', 'saída em JSON')
    .action((opts: { json?: boolean }) => {
      const { config, cwd } = umbrellaFromCwd();
      const result = new UmbrellaSync(cwd, config).check();

      if (opts.json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      } else if (result.ok) {
        log.ok(`guarda-chuva ok (${result.files.length} arquivo(s))`);
        for (const a of result.avisos ?? []) log.warn(a);
      } else {
        for (const p of result.problems) log.err(p);
        for (const a of result.avisos ?? []) log.warn(a);
      }

      if (!result.ok) process.exitCode = 1;
    });
}

/** Config do alvo (`.harness/context.json → umbrella`) com a raiz resolvida. */
function umbrellaFromCwd(): { config: UmbrellaConfig; cwd: string } {
  const local = LocalContextLoader.load(process.cwd());
  const cfg = (local.config as { umbrella?: UmbrellaConfig }).umbrella ?? {};
  const raiz = (local.config as { workspaceRoot?: string }).workspaceRoot ?? process.cwd();
  return { config: cfg, cwd: path.resolve(raiz) };
}
