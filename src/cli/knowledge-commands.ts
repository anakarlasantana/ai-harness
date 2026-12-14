import type { Command } from 'commander';
import fs from 'node:fs';
import path from 'node:path';
import { log } from '../core/logger.js';
import { LocalContextLoader } from '../context/LocalContextLoader.js';
import { KnowledgeBuilder } from '../context/KnowledgeBuilder.js';
import { KnowledgeRouter, type KnowledgeConfig } from '../context/KnowledgeRouter.js';

/**
 * `ai ops knowledge` — o mapa direcional do alvo (0 crédito).
 *
 * `build` deriva `.harness/knowledge/` do grafo (AST) + pastas; `show` mostra
 * o bloco que seria injetado para um objetivo; `check` aponta stale/ausente.
 * Nada aqui chama modelo: o conhecimento é determinístico e regenerável.
 */
export function registerKnowledgeCommands(ops: Command): void {
  const knowledge = ops
    .command('knowledge')
    .description('Mapa direcional: gera, mostra e valida o conhecimento do alvo (0 crédito)');

  knowledge
    .command('build')
    .description('Gera .harness/knowledge/ a partir do grafo (fluxos por área, hotspots, índice)')
    .option('--emit', 'grava os arquivos no alvo (sem --emit, só mostra o plano)')
    .option('--json', 'saída em JSON')
    .action((opts: { emit?: boolean; json?: boolean }) => {
      const { config, cwd } = knowledgeConfigFromCwd();
      const builder = new KnowledgeBuilder();
      const built = builder.build({
        cwd,
        config,
        emit: opts.emit === true,
      });

      if (opts.json) {
        process.stdout.write(
          `${JSON.stringify({ stats: built.stats, warnings: built.warnings, entries: built.entries }, null, 2)}\n`,
        );
        return;
      }

      for (const w of built.warnings) log.warn(w);
      log.info(
        `knowledge: ${built.stats.flows} fluxo(s) de ${built.stats.nodes} nó(s) / ${built.stats.edges} aresta(s)`,
      );
      for (const e of built.entries.slice(0, 20)) log.info(`  ${e.area} (${e.arquivos.length} arquivo(s))`);
      if (opts.emit) log.ok(`gravado em ${path.join(config.dir ?? '.harness/knowledge')}`);
      else log.warn('sem --emit: nada foi gravado (use --emit para gravar)');
    });

  knowledge
    .command('show <objetivo>')
    .description('Mostra o bloco de mapa direcional que seria injetado para um objetivo')
    .option('--arquivo <path...>', 'arquivos da task')
    .action((objetivo: string, opts: { arquivo?: string[] }) => {
      const { config, cwd } = knowledgeConfigFromCwd();
      const router = new KnowledgeRouter(cwd, config);
      const bloco = router.blockFor(objetivo, opts.arquivo ?? []);
      process.stdout.write(bloco ? `${bloco}\n` : '(nenhum fluxo relevante — nada seria injetado)\n');
    });

  knowledge
    .command('check')
    .description('Valida o knowledge: ausente, vazio ou sem índice reprova (gate)')
    .option('--json', 'saída em JSON')
    .action((opts: { json?: boolean }) => {
      const { config, cwd } = knowledgeConfigFromCwd();
      const dir = path.join(cwd, config.dir ?? '.harness/knowledge');
      const indexPath = path.join(dir, 'index.json');
      const router = new KnowledgeRouter(cwd, config);

      const problemas: string[] = [];
      if (!fs.existsSync(dir)) problemas.push(`diretório ausente: ${path.relative(cwd, dir)}`);
      else if (!fs.existsSync(indexPath)) problemas.push('index.json ausente — rode `ai ops knowledge build --emit`');
      else if (!router.available()) problemas.push('index.json vazio');
      else if (router.entries().length === 0) problemas.push('índice sem entradas (grafo vazio?)');

      // Fluxo citado no índice mas sem arquivo no disco: link quebrado.
      for (const e of router.entries()) {
        if (!fs.existsSync(path.join(dir, e.arquivo))) {
          problemas.push(`entrada ${e.area} aponta para arquivo inexistente: ${e.arquivo}`);
        }
      }

      if (opts.json) {
        process.stdout.write(`${JSON.stringify({ ok: problemas.length === 0, problemas }, null, 2)}\n`);
      } else if (problemas.length === 0) {
        log.ok(`knowledge ok (${router.entries().length} fluxo(s))`);
      } else {
        for (const p of problemas) log.err(p);
      }

      if (problemas.length > 0) process.exitCode = 1;
    });
}

/** Config do alvo (`.harness/context.json → knowledge`), com raiz resolvida. */
function knowledgeConfigFromCwd(): { config: KnowledgeConfig; cwd: string } {
  const local = LocalContextLoader.load(process.cwd());
  const cfg = (local.config as { knowledge?: KnowledgeConfig }).knowledge ?? {};
  const graphify = (local.config as { graphify?: Record<string, unknown> }).graphify ?? {};
  const raiz = (local.config as { workspaceRoot?: string }).workspaceRoot ?? process.cwd();

  // O builder lê o grafo declarado no mesmo contrato: herda `graphFile`/`scope`
  // de `graphify` quando `knowledge` não declarou os seus.
  const config: KnowledgeConfig = {
    ...cfg,
    graphFile: cfg.graphFile ?? (typeof graphify.graphFile === 'string' ? graphify.graphFile : undefined),
    scope: cfg.scope ?? (graphify.scope as Record<string, string> | undefined),
  };

  return { config, cwd: raiz };
}
