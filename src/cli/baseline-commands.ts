import fs from 'node:fs';
import type { Command } from 'commander';
import { log } from '../core/logger.js';
import { LocalContextLoader } from '../context/LocalContextLoader.js';
import {
  BASELINE_TOOLS,
  KnownBaselineStore,
  isBaselineTool,
  isExpired,
  type BaselineTool,
} from '../memory/KnownBaseline.js';

/**
 * Comandos de "condições conhecidas da base" (`ai ops baseline`).
 *
 * Mesmo desenho de `ai ops lessons`: o comando LÊ o contrato do alvo
 * (`.harness/context.json → baseline`) e nunca esconde erro sozinho —
 * todo KB exige `prova` e `expira_em`, e o gate (`check --strict`) reprova
 * sem eles.
 *
 *   ai ops baseline add     registra uma condição pré-existente
 *   ai ops baseline list    mostra ativas e expiradas
 *   ai ops baseline check   gate: prova, prazo e data válidas
 *   ai ops baseline match   casa uma saída de comando com o KB (0 crédito)
 *   ai ops baseline prompt  mostra o bloco que iria ao prompt
 */
export function registerBaselineCommands(ops: Command): void {
  const baseline = ops
    .command('baseline')
    .description('Condições conhecidas da base: o que já falha e NÃO precisa ser revalidado');

  baseline
    .command('list')
    .description('Lista as condições (repo, ferramenta, assinatura, expiração)')
    .option('--repo <repo>', 'filtra por repo')
    .option('--tool <tool>', `filtra por ferramenta (${BASELINE_TOOLS.join('|')})`)
    .option('--expired', 'só as vencidas')
    .option('--json', 'saída em JSON')
    .action((opts: { repo?: string; tool?: string; expired?: boolean; json?: boolean }) => {
      const store = storeFromCwd();
      let itens = store.all().map((l) => l.front);
      if (opts.repo) itens = itens.filter((e) => e.repo === opts.repo);
      if (opts.tool) itens = itens.filter((e) => e.ferramenta === opts.tool);
      if (opts.expired) itens = itens.filter((e) => isExpired(e));

      if (opts.json) {
        process.stdout.write(`${JSON.stringify(itens, null, 2)}\n`);
        return;
      }

      if (itens.length === 0) {
        log.info('Nenhuma condição conhecida da base registrada.');
        return;
      }

      log.info(`${itens.length} condição(ões) — índice em ${store.indexFile}`);
      for (const e of itens) {
        const estado = isExpired(e) ? 'EXPIRADA' : 'ativa';
        log.info(`  ${e.id} · ${estado} · ${e.repo} ${e.ferramenta} · \`${e.match}\` · expira ${e.expira_em}`);
        log.debug(`     prova: ${e.prova}`);
      }
    });


  baseline
    .command('add')
    .description('Registra uma condição pré-existente da base (exige prova e prazo)')
    .requiredOption('--repo <repo>', 'repo do alvo (o nome declarado em repos do contrato)')
    .requiredOption('--ferramenta <tool>', `ferramenta (${BASELINE_TOOLS.join('|')})`)
    .requiredOption('--match <assinatura>', 'assinatura na saída (subcadeia ou /regex/flags)')
    .requiredOption('--prova <arquivo:linha>', 'laudo:linha ou arquivo que prova a condição')
    .requiredOption('--expira <YYYY-MM-DD>', 'prazo de validade (anti-waiver eterno)')
    .option('--escopo <escopo>', 'de onde vem (sprint-2026-019, develop, ambiente)', 'ambiente')
    .option('--arquivo <path...>', 'arquivos envolvidos (se o diff tocar um deles, o KB não vale)')
    .option('--impacto <texto>', 'o que a condição bloqueia, em uma linha')
    .action(
      (opts: {
        repo: string;
        ferramenta: string;
        match: string;
        prova: string;
        expira: string;
        escopo: string;
        arquivo?: string[];
        impacto?: string;
      }) => {
        if (!isBaselineTool(opts.ferramenta)) {
          log.err(`ferramenta inválida "${opts.ferramenta}" — use: ${BASELINE_TOOLS.join('|')}`);
          process.exitCode = 1;
          return;
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.expira)) {
          log.err('--expira precisa ser YYYY-MM-DD (ex.: 2026-12-28)');
          process.exitCode = 1;
          return;
        }

        const r = storeFromCwd().add({
          repo: opts.repo,
          ferramenta: opts.ferramenta as BaselineTool,
          match: opts.match,
          escopo: opts.escopo,
          prova: opts.prova,
          expiraEm: opts.expira,
          arquivos: opts.arquivo ?? [],
          impacto: opts.impacto,
        });

        if (r.repetida) {
          log.warn(`${r.id}: condição já registrada — verificado_em/expira_em atualizados.`);
        } else {
          log.ok(`${r.id}: condição conhecida registrada.`);
        }
      },
    );

  baseline
    .command('check')
    .description('Gate: reprova condição sem prova, sem prazo ou com data inválida')
    .option('--strict', 'sai com código 1 quando há problema')
    .action((opts: { strict?: boolean }) => {
      const store = storeFromCwd();
      const problemas = store.validate();
      const vencidas = store.expired();

      for (const p of problemas) log.warn(`  ${p}`);
      for (const e of vencidas) log.warn(`  expirada: ${e.id} — ${e.repo} ${e.ferramenta} \`${e.match}\` (revalidar e atualizar expira_em)`);

      if (problemas.length === 0 && vencidas.length === 0) {
        log.ok(`baseline ok (${store.active().length} ativa(s), 0 expirada)`);
        return;
      }

      log.info(`${store.active().length} ativa(s) · ${vencidas.length} expirada(s) · ${problemas.length} problema(s)`);
      if (opts.strict) process.exitCode = 1;
    });

  baseline
    .command('match <repo> <ferramenta>')
    .description('Casa uma saída de comando (stdin) com o KB: mostra o que seria classificado pré-existente')
    .option('--diff-file <path...>', 'arquivos do diff (para invalidar KB tocado)')
    .action((repo: string, ferramenta: string, opts: { diffFile?: string[] }) => {
      if (!isBaselineTool(ferramenta)) {
        log.err(`ferramenta inválida "${ferramenta}" — use: ${BASELINE_TOOLS.join('|')}`);
        process.exitCode = 1;
        return;
      }

      const output = fs.readFileSync(0, 'utf8');
      const matches = storeFromCwd().match(repo, ferramenta, output, opts.diffFile ?? []);

      if (matches.length === 0) {
        log.info('nenhuma condição conhecida casou com a saída — tratar como achado normal');
        return;
      }
      for (const m of matches) {
        const estado = m.tocadoPeloDiff ? 'INVÁLIDA (diff toca os arquivos)' : 'pré-existente';
        log.info(`  ${m.entrada.id} → ${estado} · prova: ${m.entrada.prova}`);
      }
    });

  baseline
    .command('prompt <repo>')
    .description('Mostra o bloco que seria injetado no prompt para o repo')
    .option('--objetivo <texto>', 'objetivo da task', '')
    .action((repo: string, opts: { objetivo: string }) => {
      const bloco = storeFromCwd().blockFor(repo, opts.objetivo);
      process.stdout.write(bloco ? `${bloco}\n` : '(nenhuma condição relevante — nada seria injetado)\n');
    });
}

/** Instancia o store respeitando o que o alvo declarou em `baseline`. */
function storeFromCwd(): KnownBaselineStore {
  const local = LocalContextLoader.load(process.cwd());
  const cfg = (local.config as { baseline?: Record<string, unknown> }).baseline ?? {};

  return new KnownBaselineStore(process.cwd(), {
    dir: typeof cfg.dir === 'string' ? cfg.dir : undefined,
    indexPath: typeof cfg.index === 'string' ? cfg.index : undefined,
  });
}
