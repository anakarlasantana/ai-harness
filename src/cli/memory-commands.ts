import fs from 'node:fs';
import path from 'node:path';
import type { Command } from 'commander';
import { log } from '../core/logger.js';
import { LocalContextLoader } from '../context/LocalContextLoader.js';
import { KnownBaselineStore, isExpired } from '../memory/KnownBaseline.js';
import { LessonStore } from '../memory/LessonStore.js';
import { listPending, runDebrief } from '../memory/MemoryDebrief.js';
import { achadosParaLicao, capturarAchados, capturarBaselineDeSaidas, gravarCandidatos, hashArtefatos, jaProcessado, marcarProcessado, sbSaidas } from '../memory/SessionAuto.js';
import { expiraEmDias } from '../audit/AutoBaselineAudit.js';
import { createProvider } from '../providers/ProviderFactory.js';
import type { LLMProvider } from '../providers/LLMProvider.js';
import { loadEnv } from '../config/env.js';

/**
 * `ai ops memory` — o ciclo de vida da memória entre sessões (0 crédito).
 *
 * Duas ações:
 *   `check --strict`  gate: KB expirado/sem prova, lição incompleta repetida
 *   `gc [--apply]`    consolidação ("garbage collection", OpenAI harness
 *                     engineering): aposenta o que expirou sem reaparecer e
 *                     aponta lição repetida sem prevenção
 *
 * Nada aqui usa modelo. A decisão é de regra/arquivo (Böckeler: sensor
 * computacional; Tan: correção em arte, não em prosa).
 */
export function registerMemoryCommands(ops: Command): void {
  const memory = ops
    .command('memory')
    .description('Ciclo de vida da memória entre sessões: gate (check) e consolidação (gc)');

  memory
    .command('check')
    .description('Gate: reprova KB expirado/sem prova e lição incompleta repetida')
    .option('--strict', 'sai com código 1 quando há problema (gate de CI/hook)')
    .action((opts: { strict?: boolean }) => {
      const baseline = baselineFromCwd();
      const lessons = lessonsFromCwd();

      const problemas: string[] = [...baseline.validate()];
      const expiradas = baseline.expired();
      for (const e of expiradas) {
        problemas.push(
          `expirada: ${e.id} — ${e.repo} ${e.ferramenta} \`${e.match}\` — revalide com: ` +
            `ai ops baseline add --repo ${e.repo} --ferramenta ${e.ferramenta} --match "${e.match}" ` +
            `--prova <arquivo:linha> --expira <YYYY-MM-DD>`,
        );
      }

      const licoes = lessons.all().map((l) => l.front);
      const incompletasRepetidas = licoes.filter((l) => l.estado === 'incompleta' && l.ocorrencias >= 2);
      for (const l of incompletasRepetidas) {
        problemas.push(`lição incompleta repetida (x${l.ocorrencias}): ${l.id} — ${l.sintoma} (rode ai ops lessons improve)`);
      }

      const ativas = baseline.active().length;
      if (problemas.length === 0) {
        log.ok(`memória ok (${ativas} condição(ões) ativa(s), 0 expirada, 0 lição incompleta repetida)`);
        return;
      }

      for (const p of problemas) log.warn(`  ${p}`);
      log.info(`${ativas} ativa(s) · ${expiradas.length} expirada(s) · ${problemas.length} problema(s)`);
      if (opts.strict) process.exitCode = 1;
    });

  memory
    .command('gc')
    .description('Consolidação: aposenta KB expirado sem reaparecer; aponta lição repetida sem prevenção')
    .option('--apply', 'grava a consolidação (default: só mostra o plano)')
    .action((opts: { apply?: boolean }) => {
      const baseline = baselineFromCwd();
      const lessons = lessonsFromCwd();

      const plan: string[] = [];
      const expiradas = baseline.expired();
      for (const e of expiradas) {
        plan.push(`aposentar KB ${e.id} (expirada em ${e.expira_em}) — ou renovar se ainda existe`);
      }

      const licoes = lessons.all().map((l) => l.front);
      const repetidasSemPrevencao = licoes.filter((l) => l.estado === 'incompleta' && l.ocorrencias >= 2);
      for (const l of repetidasSemPrevencao) {
        plan.push(`lição ${l.id} repetida sem prevenção (x${l.ocorrencias}) → ` + `ai ops lessons improve`);
      }

      if (plan.length === 0) {
        log.ok('nada a consolidar (nenhum KB expirado, nenhuma lição repetida sem prevenção)');
        return;
      }

      for (const p of plan) log.info(`  ${p}`);

      if (!opts.apply) {
        log.warn('nada foi escrito. Use --apply para aposentar os KB expirados.');
        return;
      }

      // `--apply` só aposenta KB expirado (muda o índice; lição fica para o
      // humano via `lessons improve`). Mantém o arquivo para auditoria.
      for (const e of expiradas) {
        baseline.aposentar(e.id);
      }
      baseline.rewriteIndex();
      log.ok(`${expiradas.length} KB expirado(s) aposentado(s)`);
    });

  // ── Camada INFERENCIAL (a única que gasta crédito) ────────────────────────
  // `debrief <ID>`: um modelo barato (o da etapa `debrief` do PROJETO) lê o
  // laudo/achados e propõe candidatos em `pending/`. Nunca ativa sozinho.
  memory
    .command('debrief <id>')
    .description('Modelo barato do projeto propõe candidatos de memória (grava em pending/, não ativa)')
    .option('--dry-run', 'só mostra o prompt, sem chamar o modelo (0 crédito)')
    .option('--model <name>', 'override do modelo da etapa debrief')
    .option('--max-tokens <n>', 'teto de saída (default 800)', '800')
    .option('--json', 'saída em JSON')
    .action(async (id: string, opts: { dryRun?: boolean; model?: string; maxTokens?: string; json?: boolean }) => {
      const root = process.cwd();
      const local = LocalContextLoader.load(root);
      const cfg = local.config as {
        provider?: string;
        agents?: { byStage?: Record<string, { model?: string }> };
        baseline?: { debrief?: { enabled?: boolean; model?: string; maxTokens?: number } };
      };
      const debriefCfg = cfg.baseline?.debrief ?? {};
      if (!opts.dryRun && debriefCfg.enabled === false) {
        log.err('debrief desabilitado neste alvo (`baseline.debrief.enabled=false`). Use --dry-run para ver o prompt.');
        process.exitCode = 1;
        return;
      }

      const auditDir = path.resolve(root, 'qa-harness', 'auditorias', id);
      if (!fs.existsSync(auditDir)) {
        log.err(`auditoria ausente em qa-harness/auditorias/${id} — rode a auditoria antes do debrief`);
        process.exitCode = 1;
        return;
      }

      const repoNames = reposFromConfig(local);
      const model = opts.model ?? debriefCfg.model ?? cfg.agents?.byStage?.debrief?.model;
      if (!model && !opts.dryRun) {
        log.err(
          'nenhum modelo declarado para a etapa `debrief` (agents.byStage.debrief.model) — ' +
            'o modelo é do PROJETO; declare no .harness/context.json',
        );
        process.exitCode = 1;
        return;
      }

      const provider = opts.dryRun
        ? ({ name: 'dry-run', completion: async () => ({ type: 'text', text: '' }) } as unknown as LLMProvider)
        : createProvider(loadEnv(root), { override: cfg.provider as never });

      const result = await runDebrief({
        id,
        root,
        auditDir,
        provider,
        model: model ?? 'dry-run',
        maxTokens: Number(opts.maxTokens ?? debriefCfg.maxTokens ?? 800),
        repos: repoNames,
        dryRun: opts.dryRun,
      });

      if (opts.json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        return;
      }
      if (opts.dryRun) {
        process.stdout.write(`${result.prompt}\n`);
        return;
      }
      if (result.error) {
        log.err(`debrief falhou: ${result.error}`);
        process.exitCode = 1;
        return;
      }
      if (result.pendingFiles.length === 0) {
        // Sem candidato: pode ser "nada novo" OU resposta fora do formato.
        // Mostrar a resposta garante que o problema não fica invisível.
        const bruto = (result.rawText ?? '').trim();
        if (bruto && !/"candidates"\s*:\s*\[\s*\]/.test(bruto)) {
          log.warn('debrief: o modelo respondeu, mas não em JSON válido `{ "candidates": [...] }`. Resposta bruta:');
          log.info(`  ${bruto.slice(0, 600)}${bruto.length > 600 ? ' …' : ''}`);
          log.info('Dica: `--model <outro>` pode resolver; ou use `--dry-run` e responda o JSON à mão.');
        } else {
          log.info('debrief: nenhum candidato novo (nada em pending/)');
        }
        return;
      }
      log.ok(`${result.pendingFiles.length} candidato(s) em .harness/memory/pending/`);
      for (const f of result.pendingFiles) log.info(`  ${path.relative(root, f)}`);
      log.info('Revise e aprove: ai ops memory pending · ai ops memory approve <id> · ai ops memory reject <id>');
    });

  memory
    .command('pending')
    .description('Lista os candidatos de memória aguardando aprovação (não-ativos)')
    .option('--json', 'saída em JSON')
    .action((opts: { json?: boolean }) => {
      const itens = listPending(process.cwd());
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(itens, null, 2)}\n`);
        return;
      }
      if (itens.length === 0) {
        log.info('nenhum candidato em pending/');
        return;
      }
      log.info(`${itens.length} candidato(s) aguardando aprovação:`);
      for (const it of itens) {
        const kind = String(it.kind ?? '?');
        const resumo =
          kind === 'baseline'
            ? `${it.repo ?? '?'} ${it.ferramenta ?? '?'} \`${it.match ?? '?'}\``
            : String(it.sintoma ?? '');
        log.info(`  ${it.id} · ${kind} · ${resumo}`);
      }
    });

  memory
    .command('approve <id>')
    .description('Promove um candidato de pending/ para a memória ativa (lesson ou baseline)')
    .action((id: string) => {
      const root = process.cwd();
      const alvo = listPending(root).find((i) => String(i.id) === id);
      if (!alvo) {
        log.err(`candidato ${id} não encontrado em .harness/memory/pending/`);
        process.exitCode = 1;
        return;
      }
      const kind = String(alvo.kind ?? 'lesson');
      const expira = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
      try {
        if (kind === 'baseline') {
          const r = baselineFromCwd().add({
            repo: String(alvo.repo ?? ''),
            ferramenta: String(alvo.ferramenta ?? 'test') as never,
            match: String(alvo.match ?? ''),
            escopo: String(alvo.demand ?? 'debrief'),
            prova: String(alvo.prova ?? 'debrief'),
            expiraEm: expira,
            impacto: typeof alvo.porque === 'string' ? alvo.porque : undefined,
          });
          log.ok(`baseline aprovado: ${r.id} (expira ${expira})`);
        } else {
          const r = lessonsFromCwd().capture({
            sintoma: String(alvo.sintoma ?? ''),
            causaRaiz: String(alvo.causaRaiz ?? alvo.sintoma ?? ''),
            origem: String(alvo.demand ?? 'debrief'),
            tags: ['debrief'],
          });
          log.ok(`lição aprovada: ${r.id} (incompleta — falta a prevenção: ai ops lessons promote)`);
        }
        fs.rmSync(String(alvo.file), { force: true });
      } catch (err) {
        log.err(`approve falhou: ${(err as Error).message}`);
        process.exitCode = 1;
      }
    });

  memory
    .command('reject <id>')
    .description('Descarta um candidato de pending/')
    .action((id: string) => {
      const alvo = listPending(process.cwd()).find((i) => String(i.id) === id);
      if (!alvo) {
        log.err(`candidato ${id} não encontrado em .harness/memory/pending/`);
        process.exitCode = 1;
        return;
      }
      fs.rmSync(String(alvo.file), { force: true });
      log.ok(`candidato ${id} descartado`);
    });

  // ── SESSÃO AUTOMÁTICA (hook `Stop` do Kiro) ───────────────────────────────
  // No fim do turno o harness lê os ARTEFATOS da auditoria e grava a memória
  // sozinho: achado com causa → lição candidata; bug fechado → lição; (opcional)
  // debrief do modelo barato do projeto. Idempotente por hash dos artefatos.
  memory
    .command('auto')
    .description('Memória automática da sessão (hook Stop): grava sem aprovação o que há em artefato')
    .option('--id <id>', 'demanda auditada (default: a mais recente em qa-harness/auditorias)')
    .option('--inicio', 'modo SessionStart: só revalida expirados e consolida (não grava novo)')
    .option('--dry-run', 'mostra o que gravaria, sem gravar')
    .option('--json', 'saída em JSON')
    .action(async (opts: { id?: string; inicio?: boolean; dryRun?: boolean; json?: boolean }) => {
      const root = process.cwd();
      const off = path.join(root, '.harness', 'state', 'memoria.off');
      if (fs.existsSync(off)) {
        if (opts.json) process.stdout.write(`${JSON.stringify({ skipped: 'memoria.off' })}\n`);
        else log.info('memory auto: desligado (.harness/state/memoria.off)');
        return;
      }

      const baseline = baselineFromCwd();
      const lessons = lessonsFromCwd();

      if (opts.inicio) {
        const expiradas = baseline.expired();
        const ativas = baseline.active().length;
        if (opts.json) {
          process.stdout.write(`${JSON.stringify({ modo: 'inicio', ativas, expiradas: expiradas.map((e) => e.id) }, null, 2)}\n`);
          return;
        }
        log.info(`memory auto (início): ${ativas} condição(ões) ativa(s), ${expiradas.length} expirada(s)`);
        for (const e of expiradas) log.warn(`  expirada: ${e.id} (${e.repo} ${e.ferramenta} \`${e.match}\`) — revalidar`);
        return;
      }

      const cfgLocal = LocalContextLoader.load(root).config as {
        provider?: string;
        agents?: { byStage?: Record<string, { model?: string }> };
        baseline?: { debrief?: { enabled?: boolean; auto?: boolean; model?: string; maxTokens?: number }; auto?: { expiraDias?: number } };
      };
      const repos = reposFromConfig(LocalContextLoader.load(root));

      // Quais auditorias processar: `--id` específico, ou TODAS cujo hash mudou
      // (não só a mais recente — a 70154 ficava de fora).
      const ids = opts.id ? [opts.id] : auditoriasRecentem(root);
      if (ids.length === 0) {
        if (opts.json) process.stdout.write(`${JSON.stringify({ skipped: 'sem-auditoria' })}\n`);
        else log.info('memory auto: nenhuma auditoria em qa-harness/auditorias — nada a fazer');
        return;
      }

      const expira = expiraEmDias(cfgLocal.baseline?.auto?.expiraDias ?? 14);
      const debCfg = cfgLocal.baseline?.debrief ?? {};
      const debModel = debCfg.model ?? cfgLocal.agents?.byStage?.debrief?.model;

      const saidas: Array<{ id: string; gravadas: string[]; repetidas: string[]; debrief: number; erro?: string }> = [];

      for (const id of ids) {
        const auditDir = path.resolve(root, 'qa-harness', 'auditorias', id);
        if (!fs.existsSync(auditDir)) continue;

        const hash = hashArtefatos(auditDir);
        if (jaProcessado(root, id, hash)) continue;

        const res = { id, gravadas: [] as string[], repetidas: [] as string[], debrief: 0, erro: undefined as string | undefined };
        try {
          if (opts.dryRun) {
            const alvos = achadosParaLicao(auditDir);
            const saidasDry = sbSaidas(auditDir, repos);
            if (opts.json) {
              process.stdout.write(`${JSON.stringify({ modo: 'dry-run', id, aGravar: { licoes: alvos.map((a) => a.title), baseline: saidasDry.map((s) => `${s.repo} ${s.ferramenta}:${s.key}`) } }, null, 2)}\n`);
            } else {
              log.info(`memory auto (dry-run) ${id}: ${alvos.length} achado(s) com causa virariam lição · ${saidasDry.length} assinatura(s) de saída virariam KB`);
              for (const a of alvos) log.info(`  - lição: ${a.title}`);
              for (const s of saidasDry) log.info(`  - KB: ${s.repo} ${s.ferramenta} \`${s.key}\``);
            }
            continue;
          }

          // 1) achados.json com rootCause → lição candidata
          const r = capturarAchados(root, id, auditDir, lessons);
          res.gravadas.push(...r.gravadas);
          res.repetidas.push(...r.repetidas);

          // 2) saídas de ferramenta salvas (snyk-*.txt, typecheck-*.txt…):
          //    assinatura (ex.: `pdfmake@0.2.23`, `1 issues`) → KB com prazo.
          const rb = capturarBaselineDeSaidas(auditDir, repos, baseline, { id, expiraEm: expira });
          res.gravadas.push(...rb.gravadas);
          res.repetidas.push(...rb.repetidas);

          // 3) lição para bug que fechou por reteste (BugLedger)
          for (const b of lisBugsFechados(auditDir)) {
            if (!b.title) continue;
            const rc = lessons.capture({
              sintoma: b.title,
              causaRaiz: b.rootCause ?? b.title,
              origem: `${id}/${b.id ?? 'bug'}`,
              arquivos: b.where ? [b.where] : [],
              tags: ['bug', 'reteste-passou'],
            });
            if (rc.repetida) res.repetidas.push(rc.id);
            else res.gravadas.push(rc.id);
          }

          // 4) camada inferencial automática (opt-in: baseline.debrief.auto)
          //    SÓ na auditoria mais recente (1 chamada por execução do hook, não
          //    1 por auditoria — all-audit × modelo viraria custo/lentidão).
          if (debCfg.auto === true && debCfg.enabled !== false && debModel && id === ids[0]) {
            try {
              const provider = createProvider(loadEnv(root), { override: cfgLocal.provider as never });
              const deb = await runDebrief({ id, root, auditDir, provider, model: debModel, maxTokens: debCfg.maxTokens ?? 800, repos });
              res.debrief = deb.candidates.length;
              if (deb.candidates.length > 0) {
                const grav = gravarCandidatos(root, id, deb.candidates, { lessons, baseline });
                res.gravadas.push(...grav.gravadas);
                res.repetidas.push(...grav.repetidas);
              }
            } catch (err) {
              res.erro = `debrief: ${(err as Error).message}`;
            }
          }

          marcarProcessado(root, id, hash);
        } catch (err) {
          res.erro = (err as Error).message;
        }
        saidas.push(res);
      }

      if (saidas.length === 0) {
        if (opts.dryRun) return; // dry-run já imprimiu o que gravaria
        if (opts.json) process.stdout.write(`${JSON.stringify({ skipped: 'sem-mudanca', ids })}\n`);
        else log.info(`memory auto: ${ids.length} auditoria(s) sem mudança nos artefatos — nada a gravar (idempotente)`);
        return;
      }

      if (opts.json) {
        process.stdout.write(`${JSON.stringify(saidas, null, 2)}\n`);
        return;
      }
      for (const s of saidas) {
        if (s.erro) log.warn(`memory auto ${s.id}: ${s.erro}`);
        log.info(
          `memory auto ${s.id}: ${s.gravadas.length} memória(s) gravada(s)` +
            (s.repetidas.length ? `, ${s.repetidas.length} já existente(s)` : '') +
            (s.gravadas.length ? ` → ${s.gravadas.join(', ')}` : '') +
            (s.debrief ? ` · debrief ${s.debrief} candidato(s)` : ''),
        );
        if (s.gravadas.length > 0) {
          log.info('lições nascem `incompleta`: rode `ai ops lessons improve` / `ai ops lessons promote` para dar prevenção executável');
        }
      }
    });
}

/** Repos declarados no contrato (nomes). */
function reposFromConfig(local: ReturnType<typeof LocalContextLoader.load>): string[] {
  const repos = (local.config as { repos?: Record<string, unknown> }).repos ?? {};
  return Object.keys(repos);
}

/** Todas as auditorias em `qa-harness/auditorias`, da mais recente à mais antiga. */
function auditoriasRecentem(root: string): string[] {
  const base = path.join(root, 'qa-harness', 'auditorias');
  if (!fs.existsSync(base)) return [];
  return fs
    .readdirSync(base, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => ({ nome: e.name, mtime: fs.statSync(path.join(base, e.name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
    .map((d) => d.nome);
}

interface BugFechado {
  id?: string;
  title?: string;
  where?: string;
  rootCause?: string;
}

/** Bugs do `bugs.json`/`bug-ledger.json` que fecharam por reteste. */
function lisBugsFechados(auditDir: string): BugFechado[] {
  for (const nome of ['bugs.json', 'bug-ledger.json']) {
    const arq = path.join(auditDir, nome);
    if (!fs.existsSync(arq)) continue;
    try {
      const bruto = JSON.parse(fs.readFileSync(arq, 'utf8')) as { bugs?: BugFechado[] } | BugFechado[];
      const lista = Array.isArray(bruto) ? bruto : (bruto.bugs ?? []);
      return lista.filter((b) => (b as { status?: string }).status === 'reteste-passou');
    } catch {
      // tenta o próximo
    }
  }
  return [];
}

function baselineFromCwd(): KnownBaselineStore {
  const local = LocalContextLoader.load(process.cwd());
  const cfg = (local.config as { baseline?: Record<string, unknown> }).baseline ?? {};
  return new KnownBaselineStore(process.cwd(), {
    dir: typeof cfg.dir === 'string' ? cfg.dir : undefined,
    indexPath: typeof cfg.index === 'string' ? cfg.index : undefined,
  });
}

function lessonsFromCwd(): LessonStore {
  const local = LocalContextLoader.load(process.cwd());
  const cfg = (local.config as { lessons?: Record<string, unknown> }).lessons ?? {};
  return new LessonStore(process.cwd(), {
    dir: typeof cfg.dir === 'string' ? cfg.dir : undefined,
    indexPath: typeof cfg.index === 'string' ? cfg.index : undefined,
  });
}

export { isExpired };
