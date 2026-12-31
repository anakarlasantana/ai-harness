import type { Command } from 'commander';
import { log } from '../core/logger.js';
import { LocalContextLoader } from '../context/LocalContextLoader.js';
import { LessonStore } from '../memory/LessonStore.js';
import { LessonRetriever } from '../memory/LessonRetriever.js';
import { LessonPromoter, buildLessonsDocPatch } from '../memory/LessonPromoter.js';
import { planImprovements, renderImprovements } from '../memory/LessonImprover.js';
import { ProseAuditor } from '../context/ProseAuditor.js';
import { AgentAllocator, type AgentsConfig } from '../context/AgentAllocator.js';
import { buildFanOutPlan } from '../context/FanOutPlan.js';
import { STAGE_CONFIG, type StageName } from '../context/stages.js';
import { laudoPath } from '../audit/LaudoPath.js';
import { atribuirEtapa, lerTurnos, loadWindows, renderUsoKiro, resumirUso } from '../core/KiroUsage.js';
import {
  expectedConfigCost,
  readCostEntries,
  renderCost,
  renderExpectedCost,
  summarizeCost,
} from '../core/CostReport.js';
import { KiroAgentSync, validateKiroAgents } from '../context/KiroAgentSync.js';
import {
  ClineAgentSync,
  mergeOrchestratorBlock,
  renderOrchestratorBlock,
  validateClineAgents,
} from '../context/ClineAgentSync.js';
import { buildDemandContext } from '../spec/DemandContext.js';
import { readDemandSpec } from '../spec/SpecDocument.js';
import { buildDemandBriefing, findSpecPath } from '../spec/DemandBriefing.js';
import { EvidenceCollector } from '../engine/EvidenceCollector.js';
import { buildLaudo, type CriterionVerdict } from '../spec/LaudoReport.js';
import { homedir } from 'node:os';
import type { KiroDemandType } from '../spec/KiroSpec.js';
import fs from 'node:fs';
import path from 'node:path';
import { harnessSpecDirRel } from '../spec/SpecPaths.js';

/**
 * Comandos da memória de erros (`ai ops lessons`).
 *
 * Os comandos **leem** o contrato do alvo (`.harness/context.json → lessons`)
 * e nunca promovem regra sozinhos: `promote` apenas sugere o diff. Regra que o
 * agente edita não é regra.
 */
export function registerLessonsCommands(ops: Command): void {
  const lessons = ops
    .command('lessons')
    .description('Memória de erros: lista, captura, promove e audita as lições aprendidas');

  lessons
    .command('list')
    .description('Lista as lições (estado, ocorrências, prevenção)')
    .option('--state <state>', 'filtra por estado (incompleta|ativa|promovida|aposentada)')
    .option('--tag <tag>', 'filtra por tag')
    .option('--json', 'saída em JSON')
    .action((opts: { state?: string; tag?: string; json?: boolean }) => {
      const store = storeFromCwd();
      let itens = store.all().map((l) => l.front);

      if (opts.state) itens = itens.filter((l) => l.estado === opts.state);
      if (opts.tag) itens = itens.filter((l) => l.tags.includes(opts.tag as string));

      if (opts.json) {
        process.stdout.write(`${JSON.stringify(itens, null, 2)}\n`);
        return;
      }

      if (itens.length === 0) {
        log.info('Nenhuma lição registrada.');
        return;
      }

      log.info(`${itens.length} lição(ões) — índice em ${store.indexFile}`);
      for (const l of itens) {
        const prevencao = l.prevencao
          ? `${l.prevencao.tipo}:${l.prevencao.referencia}`
          : 'SEM PREVENÇÃO';
        log.info(`  ${l.id} · ${l.estado} · x${l.ocorrencias} · ${prevencao}`);
        log.debug(`     ${l.sintoma}`);
      }
    });

  lessons
    .command('capture')
    .description('Registra uma lição a partir de um achado (rework, QA ou auditoria)')
    .option('--origem <id>', 'origem do achado (RW-2026-001, 59151, task)')
    .option('--sintoma <texto>', 'o que se observa quando o erro acontece')
    .option('--causa <texto>', 'a causa raiz (não o lugar)')
    .option('--arquivo <path...>', 'arquivos que participam do erro')
    .option('--tag <tag...>', 'tags para recuperação')
    .option('--prevencao-tipo <tipo>', 'teste | regra | guard | tipo')
    .option('--prevencao-ref <ref>', 'arquivo:linha, teste ou chave da regra')
    .action(
      (opts: {
        origem?: string;
        sintoma?: string;
        causa?: string;
        arquivo?: string[];
        tag?: string[];
        prevencaoTipo?: string;
        prevencaoRef?: string;
      }) => {
        if (!opts.sintoma || !opts.causa) {
          log.err('Informe --sintoma e --causa.');
          process.exitCode = 1;
          return;
        }

        const prevencao =
          opts.prevencaoTipo && opts.prevencaoRef
            ? {
                tipo: opts.prevencaoTipo as 'teste' | 'regra' | 'guard' | 'tipo',
                referencia: opts.prevencaoRef,
              }
            : undefined;

        const resultado = storeFromCwd().capture({
          sintoma: opts.sintoma,
          causaRaiz: opts.causa,
          origem: opts.origem,
          arquivos: opts.arquivo ?? [],
          tags: opts.tag ?? [],
          prevencao,
        });

        if (resultado.repetida) {
          log.warn(`${resultado.id}: causa já registrada — ocorrências incrementadas.`);
        } else {
          log.ok(`${resultado.id}: lição capturada (${resultado.estado}).`);
        }

        if (resultado.estado === 'incompleta') {
          log.warn(
            'Sem prevenção: a lição NÃO será injetada no contexto até apontar o que impede a repetição.',
          );
        }
      },
    );

  lessons
    .command('promote <id>')
    .description('Transforma a lição em artefato executável (teste, lint, guard ou tipo)')
    .option('--emit', 'escreve o artefato no alvo (default: só mostra)')
    .option('--to-repo', 'gera o patch de docs/ai/LESSONS.md (memória durável no repo)')
    .action((id: string, opts: { emit?: boolean; toRepo?: boolean }) => {
      const store = storeFromCwd();
      const licao = store.all().find((l) => l.front.id === id);

      if (!licao) {
        log.err(`Lição ${id} não encontrada.`);
        process.exitCode = 1;
        return;
      }

      try {
        const promoter = new LessonPromoter({ targetRoot: process.cwd() });
        const artefatos = promoter.promote(licao.front);

        if (opts.toRepo) {
          artefatos.push(buildLessonsDocPatch(store.active().map((l) => l.front)));
        }

        for (const artefato of artefatos) {
          log.info(`
── ${artefato.kind} → ${artefato.path}`);
          log.debug(artefato.rationale);
          process.stdout.write(`${artefato.content}
`);

          if (opts.emit) {
            const destino = path.join(process.cwd(), artefato.path);
            fs.mkdirSync(path.dirname(destino), { recursive: true });

            if (fs.existsSync(destino) && artefato.merge) {
              log.warn(`${artefato.path} já existe — mescle o bloco acima à mão.`);
            } else {
              fs.writeFileSync(destino, artefato.content, 'utf8');
              log.ok(`${artefato.path} escrito.`);
            }
          }
        }

        if (!opts.emit) {
          log.warn('Nada foi escrito. Use --emit para gravar ou --to-repo para o patch de LESSONS.md.');
        }
      } catch (err) {
        log.err((err as Error).message);
        process.exitCode = 1;
      }
    });

  lessons
    .command('audit')
    .description('Aponta lições incompletas, repetidas e candidatas a promoção')
    .action(() => {
      const store = storeFromCwd();
      const todas = store.all().map((l) => l.front);
      const incompletas = todas.filter((l) => l.estado === 'incompleta');
      const candidatas = store.promotionCandidates();

      log.info(
        `${todas.length} lição(ões) · ${incompletas.length} incompleta(s) · ${candidatas.length} candidata(s) a promoção`,
      );

      for (const l of incompletas) log.warn(`  incompleta: ${l.id} — ${l.sintoma}`);
      for (const l of candidatas) log.warn(`  promover: ${l.id} (x${l.ocorrencias})`);

      if (incompletas.length > 0 || candidatas.length > 0) process.exitCode = 1;
    });

  lessons
    .command('improve')
    .description('Fila de melhoria: lição repetida sem prevenção vira sugestão de check (Tan 2:58)')
    .option('--min <n>', 'ocorrências mínimas para entrar na fila (default: 2)')
    .option('--max <n>', 'teto de itens no relatório (default: 20)')
    .option('--strict', 'sai com código 1 quando há lição acionável (gate de CI)')
    .action((opts: { min?: string; max?: string; strict?: boolean }) => {
      const store = storeFromCwd();
      const todas = store.all().map((l) => l.front);
      const fila = planImprovements(todas, {
        minOccurrences: opts.min ? Number(opts.min) : undefined,
        maxItems: opts.max ? Number(opts.max) : undefined,
      });

      console.log(renderImprovements(fila));

      const acionaveis = fila.filter((f) => !f.hasPrevention && f.suggestion);
      log.info(
        `${fila.length} analisada(s) · ${acionaveis.length} acionável(is) · ${fila.filter((f) => f.hasPrevention).length} já com prevenção`,
      );

      if (opts.strict && acionaveis.length > 0) process.exitCode = 1;
    });

  lessons
    .command('relevant <objetivo>')
    .description('Mostra o bloco de lições que seria injetado para um objetivo')
    .option('--arquivo <path...>', 'arquivos da task')
    .action((objetivo: string, opts: { arquivo?: string[] }) => {
      const bloco = new LessonRetriever(storeFromCwd()).blockFor(objetivo, opts.arquivo ?? []);
      process.stdout.write(bloco ? `${bloco}\n` : '(nenhuma lição relevante — nada seria injetado)\n');
    });

  const demand = ops
    .command('demand')
    .description('Demanda do Azure DevOps: briefing de validação e coleta de evidência');

  demand
    .command('briefing <id>')
    .description('Monta o briefing: tipo, filhas→repo, critérios e prova exigida')
    .option('--spec <path>', 'caminho da spec (default: procura em demands.specDir e em .kiro/specs)')
    .option('--json', 'saída em JSON')
    .action((id: string, opts: { spec?: string; json?: boolean }) => {
      const local = LocalContextLoader.load(process.cwd());
      const cfg = local.config as {
        workspaceRoot?: string;
        demands?: { types?: Record<string, unknown>; ado?: Record<string, unknown> };
      };
      const raiz = cfg.workspaceRoot ?? process.cwd();

      const specPath = opts.spec ?? findSpecPath(raiz, id);
      const spec = specPath ? readDemandSpec(path.dirname(path.join(raiz, specPath))) : null;

      const ctx = buildDemandContext({
        workItemType: (spec?.header.demandType as string) ?? 'Desconhecido',
        workItemId: id,
        title: spec?.header.title,
        children: spec?.header.childCards.map((c) => ({ id: c.id, title: `[${c.role}]` })) ?? [],
        config: { types: (cfg.demands?.types ?? {}) as never, ado: (cfg.demands?.ado ?? {}) as never },
      });

      if (!spec) {
        log.warn(`Nenhuma spec encontrada para ${id} em ${harnessSpecDirRel(raiz)}/ ou .kiro/specs — briefing parcial.`);
      }

      const briefing = buildDemandBriefing({ demand: ctx, criterios: spec?.criterios ?? [], specPath: specPath ?? undefined });

      if (opts.json) {
        process.stdout.write(`${JSON.stringify({ demand: ctx, briefing }, null, 2)}
`);
        return;
      }

      process.stdout.write(`${briefing.texto}
`);
      if (briefing.semProva.length > 0) {
        log.warn(`${briefing.semProva.length} critério(s) sem \`prova:\` declarada.`);
      }
    });

  demand
    .command('validate <id>')
    .description('Coleta a evidência (diff, testes) e grava o laudo — não julga sozinho')
    .option('--repo <repo...>', 'repos a verificar (default: os das tasks filhas)')
    .option('--base <branch>', 'branch base do diff', 'develop')
    .option('--skip-tests', 'só coleta o diff')
    .action(async (id: string, opts: { repo?: string[]; base: string; skipTests?: boolean }) => {
      const local = LocalContextLoader.load(process.cwd());
      const cfg = local.config as {
        workspaceRoot?: string;
        demands?: { types?: Record<string, unknown>; ado?: Record<string, unknown> };
        e2e?: { evidenceDir?: string };
      };
      const raiz = cfg.workspaceRoot ?? process.cwd();

      const specPath = findSpecPath(raiz, id);
      const spec = specPath ? readDemandSpec(path.dirname(path.join(raiz, specPath))) : null;
      const repos = opts.repo ?? (cfg.demands ? [] : []);

      const ctx = buildDemandContext({
        workItemType: (spec?.header.demandType as string) ?? 'Desconhecido',
        workItemId: id,
        title: spec?.header.title,
        children: spec?.header.childCards.map((c) => ({ id: c.id, title: `[${c.role}]` })) ?? [],
        config: { types: (cfg.demands?.types ?? {}) as never, ado: (cfg.demands?.ado ?? {}) as never },
      });

      const alvos = repos.length > 0
        ? repos
        : [...new Set(ctx.children.map((c) => c.repo).filter((r): r is string => Boolean(r)))];

      if (alvos.length === 0) {
        log.err('Nenhum repo identificado. Use --repo <repo> (os repos vêm das tasks filhas ou do contrato).');
        process.exitCode = 1;
        return;
      }

      log.info(`coletando evidência de ${id} em ${alvos.join(', ')}`);

      const collector = new EvidenceCollector({
        workspaceRoot: raiz,
        evidenceDir: cfg.e2e?.evidenceDir ?? 'qa-harness/evidencias',
        repos: alvos,
        baseBranch: opts.base,
        demandId: id,
      });

      const evidencias = await collector.collectDiff();

      if (!opts.skipTests) {
        for (const repo of alvos) {
          // Comandos vêm do contrato do alvo (`audit.repos`), não de nome de repo
          // embutido: o harness não conhece produto.
          const declarado = local.config.audit?.repos?.[repo];
          const cmds: [string, string][] = [];
          if (declarado?.typecheck) cmds.push([declarado.typecheck, 'compila e tipa']);
          if (declarado?.test) cmds.push([declarado.test, 'testes unitários']);

          if (cmds.length === 0) {
            log.warn(`  ${repo}: sem comando declarado em audit.repos — declare para coletar prova`);
          }
          for (const [cmd, prova] of cmds) {
            log.info(`  ${repo}: ${cmd}`);
            evidencias.push(await collector.collectCommand(repo, cmd, prova));
          }
        }
      }

      const veredictos: CriterionVerdict[] = (spec?.criterios ?? []).map((c) => ({
        criterio: c,
        status: 'nao_verificado' as const,
        evidencia: c.prova ? `prova declarada: ${c.prova}` : '',
      }));

      const laudo = buildLaudo({ demand: ctx, evidencias, veredictos });
      // Laudo único na auditoria da demanda (ADR 0003): antes este ponto
      // escrevia em `qa-harness/laudos/laudo-<ID>.md`, fora da auditoria.
      const destino = laudoPath(raiz, id, 'qa-harness/auditorias/{id}', 'evidencias');
      fs.mkdirSync(path.dirname(destino), { recursive: true });
      fs.writeFileSync(destino, laudo, 'utf8');

      const falhas = evidencias.filter((e) => e.ok === false).length;
      log.ok(`laudo em ${path.relative(raiz, destino)}`);
      log.info(`${evidencias.length} evidência(s) · ${falhas} falha(s) · ${veredictos.length} critério(s) aguardando verificação humana`);
    });

  const kiro = ops
    .command('kiro')
    .description('Integração com o Kiro: gera os agentes a partir do contrato');

  kiro
    .command('sync-agents')
    .description('Gera os agentes do Kiro com o modelo de cada etapa (default: só mostra)')
    .option('--emit', 'grava em <workspaceRoot>/.kiro/agents/ (ou em --dir)')
    .option('--dir <path>', 'diretório de destino (default: .kiro/agents do workspace)')
    .action((opts: { emit?: boolean; dir?: string }) => {
      const local = LocalContextLoader.load(process.cwd());
      const cfg = local.config as {
        agents?: AgentsConfig;
        workspaceRoot?: string;
        lessons?: { index?: string };
      };

      if (!cfg.agents?.byStage) {
        log.err('Nenhum bloco `agents.byStage` declarado em .harness/context.json.');
        process.exitCode = 1;
        return;
      }

      const raiz = cfg.workspaceRoot ?? process.cwd();
      const destinoBase = opts.dir ?? path.join(raiz, '.kiro', 'agents');
      const lessons = path.join(process.cwd(), cfg.lessons?.index ?? '.harness/memory/LESSONS.md');
      const knowledge = path.join(raiz, '.harness', 'knowledge', 'index.json');
      const baseline = path.join(process.cwd(), '.harness', 'memory', 'KNOWN-BASELINE.md');
      const sync = new KiroAgentSync(cfg.agents, {
        workspaceRoot: raiz,
        lessonFiles: [lessons],
        knowledgeFiles: [knowledge],
        baselineFiles: [baseline],
      });
      const arquivos = sync.plan();

      const problemas = validateKiroAgents(arquivos, cfg.agents.catalog);
      for (const p of problemas) log.warn(p);

      log.info(`${arquivos.length} agente(s) para o Kiro`);

      for (const f of arquivos) {
        log.info(`  ${f.content.model.padEnd(20)} ${f.name}`);
        if (!opts.emit) {
          log.debug(JSON.stringify(f.content, null, 2).split('\n').slice(0, 6).join('\n'));
          continue;
        }

        const destino = path.join(destinoBase, f.path);
        fs.mkdirSync(path.dirname(destino), { recursive: true });
        // MON-007: os hooks do agente são do `ai ops umbrella sync`; regenerar o
        // agente não pode apagá-los (senão o chat volta a não acionar o harness).
        let hooksAtuais: unknown;
        try {
          hooksAtuais = (JSON.parse(fs.readFileSync(destino, 'utf8')) as { hooks?: unknown }).hooks;
        } catch {
          hooksAtuais = undefined;
        }
        const conteudo = hooksAtuais ? { ...f.content, hooks: hooksAtuais } : f.content;
        fs.writeFileSync(destino, `${JSON.stringify(conteudo, null, 2)}
`, 'utf8');
        log.ok(`gravado ${destino}`);

        if (f.promptFile) {
          const promptDestino = path.join(destinoBase, f.promptFile.path);
          fs.mkdirSync(path.dirname(promptDestino), { recursive: true });
          fs.writeFileSync(promptDestino, f.promptFile.content, 'utf8');
        }
      }

      if (!opts.emit) {
        log.warn('Nada foi escrito. Use --emit para gravar em .kiro/agents/ do workspace.');
      }
    });

  kiro
    .command('check-agents')
    .description('Valida os agentes do workspace: toda etapa tem agente, nenhum em "auto" (gate)')
    .option('--dir <path>', 'diretório dos agentes (default: .kiro/agents do workspace)')
    .option('--json', 'saída em JSON')
    .action((opts: { dir?: string; json?: boolean }) => {
      const local = LocalContextLoader.load(process.cwd());
      const cfg = local.config as { agents?: AgentsConfig; workspaceRoot?: string };
      const raiz = cfg.workspaceRoot ?? process.cwd();
      const dir = opts.dir ?? path.join(raiz, '.kiro', 'agents');
      const etapas = Object.keys(cfg.agents?.byStage ?? {});

      const problemas: string[] = [];

      if (etapas.length === 0) {
        problemas.push('agents.byStage não declarado no contrato');
      }

      // Cada etapa precisa de um agente gravado E com modelo próprio (não `auto`).
      // O chat do Kiro em `auto` é onde 87% do crédito real foi gasto.
      for (const etapa of etapas) {
        const arquivo = path.join(dir, `harness-${etapa}.json`);
        if (!fs.existsSync(arquivo)) {
          problemas.push(`etapa "${etapa}" sem agente harness-${etapa}.json em ${path.relative(raiz, dir)}`);
          continue;
        }
        try {
          const agente = JSON.parse(fs.readFileSync(arquivo, 'utf8')) as { model?: string; tools?: string[] };
          if (!agente.model || agente.model === 'auto') {
            problemas.push(`agente harness-${etapa} usa model "${agente.model ?? '-'}" (deveria ser o da etapa)`);
          }
          if (!Array.isArray(agente.tools) || agente.tools.length === 0) {
            problemas.push(`agente harness-${etapa} sem tools`);
          }
          // AUD-002: etapa com especialistas (fan-out) precisa poder delegar.
          const esp = (STAGE_CONFIG as unknown as Record<string, { specialists?: string[] }>)[etapa]?.specialists ?? [];
          if (esp.length > 0) {
            const a = agente as { tools?: string[]; toolsSettings?: { subagent?: { availableAgents?: string[] } } };
            if (!Array.isArray(a.tools) || !a.tools.includes('subagent')) {
              problemas.push(`agente harness-${etapa} sem "subagent" em tools — a etapa tem ${esp.length} especialista(s) e não delega`);
            }
            const av = a.toolsSettings?.subagent?.availableAgents ?? [];
            for (const p of esp) {
              const nome = p.split('/').pop()?.replace(/\.json$/, '') ?? p;
              if (!av.includes(nome)) {
                problemas.push(`agente harness-${etapa} não lista o especialista "${nome}" em availableAgents`);
              }
              if (!fs.existsSync(path.join(dir, `${nome}.json`))) {
                problemas.push(`especialista ${nome}.json ausente em ${path.relative(raiz, dir)} (fan-out da etapa ${etapa})`);
              }
            }
          }
        } catch (err) {
          problemas.push(arquivo + ': JSON inválido (' + (err as Error).message + ')');
        }
      }

      // O orquestrador existe e delega.
      const orq = path.join(dir, 'harness-orchestrator.json');
      if (!fs.existsSync(orq)) {
        problemas.push('harness-orchestrator.json ausente (sem orquestrador, o chat usa "auto")');
      } else {
        try {
          const o = JSON.parse(fs.readFileSync(orq, 'utf8')) as { tools?: string[] };
          if (!Array.isArray(o.tools) || !o.tools.includes('subagent')) {
            problemas.push('harness-orchestrator.json sem "subagent" em tools — não delega');
          }
        } catch {
          problemas.push('harness-orchestrator.json inválido');
        }
      }

      if (opts.json) {
        process.stdout.write(`${JSON.stringify({ ok: problemas.length === 0, etapas, problemas }, null, 2)}\n`);
      } else if (problemas.length === 0) {
        log.ok(`agentes do Kiro ok (${etapas.length} etapa(s), nenhum em auto)`);
      } else {
        for (const p of problemas) log.err(p);
        log.info('Corrija com `ai ops kiro sync-agents --emit`.');
      }

      if (problemas.length > 0) process.exitCode = 1;
    });

  kiro
    .command('command <etapa>')
    .description('Imprime o comando kiro-cli com agente, modelo e effort da etapa')
    .option('--demand <tipo>', 'tipo de demanda')
    .argument('[instrucao]', 'instrução a passar ao agente', '')
    .action((etapa: string, instrucao: string, opts: { demand?: string }) => {
      const local = LocalContextLoader.load(process.cwd());
      const cfg = local.config as {
        agents?: AgentsConfig;
        models?: Record<string, string>;
        defaultModel?: string;
      };

      if (!cfg.agents) {
        log.err('Nenhum bloco `agents` declarado em .harness/context.json.');
        process.exitCode = 1;
        return;
      }

      const store = storeFromCwd();
      const incompletas = store.all().filter((l) => l.front.estado === 'incompleta').length;
      const allocator = new AgentAllocator(cfg.agents, cfg.models ?? {}, cfg.defaultModel);
      const alocacao = allocator.allocate(etapa as never, opts.demand as never, {
        incompleteLessons: incompletas,
      });

      const partes = ['kiro-cli', 'chat'];
      if (alocacao.agent) partes.push('--agent', `harness-${alocacao.stage}`);
      if (alocacao.model) partes.push('--model', alocacao.model);
      if (alocacao.effort) partes.push('--effort', alocacao.effort);
      if (instrucao) partes.push(JSON.stringify(instrucao));

      process.stdout.write(`${partes.join(' ')}
`);
      if (alocacao.adjusted) log.warn(`trava: ${alocacao.adjusted}`);
    });

  // ── CLN-001: orquestrador do harness no chat do Cline ─────────────────────
  // O Cline não tem `chat.defaultAgent` (o Kiro tem). Aqui o chat recebe o
  // system prompt (`.clinerules`, custo 0) que manda delegar ANTES de
  // responder, e os agentes configurados em `.cline/agents/*.yaml` viram tools
  // (`harness-<etapa>`) com providerId/modelId PRÓPRIOS.
  const cline = ops
    .command('cline')
    .description('Integração com o Cline: agentes de etapa com provedor e modelo (CLN-001)');

  cline
    .command('sync-agents')
    .description('Gera .cline/agents/harness-<etapa>.yaml + o bloco ORQUESTRADOR no .clinerules (default: só mostra)')
    .option('--emit', 'grava em <workspaceRoot>/.cline/agents/ e em .clinerules/harness-roteamento.md')
    .option('--dir <path>', 'diretório de destino dos agentes (default: <raiz>/.cline/agents)')
    .action((opts: { emit?: boolean; dir?: string }) => {
      const local = LocalContextLoader.load(process.cwd());
      const cfg = local.config as {
        agents?: AgentsConfig;
        workspaceRoot?: string;
        clineProviderByStage?: Record<string, string>;
        clineModelByStage?: Record<string, string>;
      };
      if (!cfg.agents?.byStage) {
        log.err('Nenhum bloco `agents.byStage` declarado em .harness/context.json.');
        process.exitCode = 1;
        return;
      }
      const raiz = cfg.workspaceRoot ?? process.cwd();
      const destinoBase = opts.dir ?? path.join(raiz, '.cline', 'agents');
      const providers = cfg.clineProviderByStage ?? {};
      const sync = new ClineAgentSync(cfg.agents, providers, { workspaceRoot: raiz, ...(cfg.clineModelByStage ? { models: cfg.clineModelByStage } : {}) });
      const arquivos = sync.plan();

      for (const p of validateClineAgents(arquivos, providers)) log.warn(p);
      log.info(`${arquivos.length} agente(s) para o Cline`);

      for (const f of arquivos) {
        const provider = /providerId: (\S+)/.exec(f.content)?.[1] ?? '(herda)';
        const modelo = /modelId: (\S+)/.exec(f.content)?.[1] ?? '-';
        log.info(`  ${f.name.padEnd(24)} ${provider.padEnd(20)} ${modelo}`);
        if (!opts.emit) {
          log.debug(f.content.split('\n').slice(0, 8).join('\n'));
          continue;
        }
        const destino = path.join(destinoBase, path.basename(f.path));
        fs.mkdirSync(path.dirname(destino), { recursive: true });
        fs.writeFileSync(destino, f.content, 'utf8');
        log.ok(`gravado ${destino}`);
      }

      // O bloco ORQUESTRADOR no arquivo que o Cline injeta no system prompt.
      const regra = path.join(raiz, '.clinerules', 'harness-roteamento.md');
      const existente = fs.existsSync(regra) ? fs.readFileSync(regra, 'utf8') : null;
      const bloco = renderOrchestratorBlock(sync);
      const merged = mergeOrchestratorBlock(existente, bloco);
      if (opts.emit) {
        fs.mkdirSync(path.dirname(regra), { recursive: true });
        fs.writeFileSync(regra, merged, 'utf8');
        log.ok(`bloco ORQUESTRADOR em ${regra}`);
      } else {
        log.info('  bloco ORQUESTRADOR seria mesclado em .clinerules/harness-roteamento.md');
      }

      if (!opts.emit) log.warn('Nada foi escrito. Use --emit para gravar.');
    });

  cline
    .command('check-agents')
    .description('Gate: cada etapa tem YAML com provider/model e o bloco ORQUESTRADOR está no .clinerules')
    .option('--dir <path>', 'diretório dos agentes (default: <raiz>/.cline/agents)')
    .option('--json', 'saída em JSON')
    .action((opts: { dir?: string; json?: boolean }) => {
      const local = LocalContextLoader.load(process.cwd());
      const cfg = local.config as {
        agents?: AgentsConfig;
        workspaceRoot?: string;
        clineProviderByStage?: Record<string, string>;
        clineModelByStage?: Record<string, string>;
      };
      const raiz = cfg.workspaceRoot ?? process.cwd();
      const dir = opts.dir ?? path.join(raiz, '.cline', 'agents');
      const etapas = Object.keys(cfg.agents?.byStage ?? {});
      const providers = cfg.clineProviderByStage ?? {};
      const problemas: string[] = [];

      if (etapas.length === 0) problemas.push('agents.byStage não declarado no contrato');

      for (const etapa of etapas) {
        const arquivo = path.join(dir, `harness-${etapa}.yaml`);
        if (!fs.existsSync(arquivo)) {
          problemas.push(`etapa "${etapa}" sem agente harness-${etapa}.yaml em ${path.relative(raiz, dir)}`);
          continue;
        }
        const texto = fs.readFileSync(arquivo, 'utf8');
        const modelId = /\nmodelId: (\S+)/.exec(texto)?.[1];
        if (!modelId) problemas.push(`harness-${etapa}.yaml sem modelId (ou vazio)`);
        const byStageModel = (cfg.agents?.byStage as Record<string, { model?: string } | undefined> | undefined)?.[etapa]?.model;
        const esperadoModelo = (cfg.clineModelByStage?.[etapa] ?? byStageModel) as string | undefined;
        if (modelId && esperadoModelo && modelId !== esperadoModelo) {
          const origemModelo = cfg.clineModelByStage?.[etapa] ? 'clineModelByStage' : 'agents.byStage';
          problemas.push(`harness-${etapa}.yaml: modelId "${modelId}" ≠ ${origemModelo}.${etapa}="${esperadoModelo}"`);
        }
        const providerId = /\nproviderId: (\S+)/.exec(texto)?.[1];
        const esperado = providers[etapa];
        if (esperado && providerId !== esperado) {
          problemas.push(`harness-${etapa}.yaml: providerId "${providerId ?? '-'}" ≠ clineProviderByStage.${etapa}="${esperado}"`);
        }
      }

      // O orquestrador e o bloco que o chat lê no system prompt.
      if (!fs.existsSync(path.join(dir, 'harness-orchestrator.yaml'))) {
        problemas.push('harness-orchestrator.yaml ausente');
      }
      const regra = path.join(raiz, '.clinerules', 'harness-roteamento.md');
      if (!fs.existsSync(regra)) {
        problemas.push('.clinerules/harness-roteamento.md ausente — o chat não recebe o orquestrador');
      } else {
        const texto = fs.readFileSync(regra, 'utf8');
        if (!texto.includes('harness:orchestrator:start')) {
          problemas.push('.clinerules/harness-roteamento.md sem o bloco ORQUESTRADOR (rode ai ops cline sync-agents --emit)');
        } else if (!/delegue/i.test(texto)) {
          problemas.push('bloco ORQUESTRADOR sem a instrução de delegar antes de responder');
        }
      }

      if (opts.json) {
        process.stdout.write(`${JSON.stringify({ ok: problemas.length === 0, etapas, problemas }, null, 2)}\n`);
      } else if (problemas.length === 0) {
        log.ok(`agentes do Cline ok (${etapas.length} etapa(s), com o bloco ORQUESTRADOR)`);
      } else {
        for (const p of problemas) log.err(p);
        log.info('Corrija com `ai ops cline sync-agents --emit`.');
      }
      if (problemas.length > 0) process.exitCode = 1;
    });

  cline
    .command('orchestrator-prompt')
    .description('Imprime o prompt do orquestrador (para usar com `cline -s "$(...)"`)')
    .action(() => {
      const local = LocalContextLoader.load(process.cwd());
      const cfg = local.config as {
        agents?: AgentsConfig;
        workspaceRoot?: string;
        clineProviderByStage?: Record<string, string>;
        clineModelByStage?: Record<string, string>;
      };
      if (!cfg.agents?.byStage) {
        log.err('Nenhum bloco `agents.byStage` declarado em .harness/context.json.');
        process.exitCode = 1;
        return;
      }
      const sync = new ClineAgentSync(cfg.agents, cfg.clineProviderByStage ?? {}, {
        workspaceRoot: cfg.workspaceRoot ?? process.cwd(),
      });
      process.stdout.write(`${sync.orchestratorPrompt()}`);
    });

  ops
    .command('alloc')
    .description('Mostra a alocação de agente e modelo por etapa (economia com trava de qualidade)')
    .option('--demand <tipo>', 'tipo de demanda (Improvement|User Story|Ticket|Incident)')
    .action((opts: { demand?: string }) => {
      const local = LocalContextLoader.load(process.cwd());
      const cfg = local.config as {
        agents?: AgentsConfig;
        models?: Record<string, string>;
        defaultModel?: string;
      };

      if (!cfg.agents || Object.keys(cfg.agents.byStage ?? {}).length === 0) {
        log.err('Nenhum bloco `agents` declarado em .harness/context.json.');
        process.exitCode = 1;
        return;
      }

      const store = storeFromCwd();
      const incompletas = store.all().filter((l) => l.front.estado === 'incompleta').length;
      const allocator = new AgentAllocator(cfg.agents, cfg.models ?? {}, cfg.defaultModel);
      const demand = (opts.demand ?? undefined) as KiroDemandType | undefined;
      const linhas = allocator.table(demand, incompletas);

      log.info(`alocação${demand ? ` · demanda=${demand}` : ''}${incompletas > 0 ? ` · ${incompletas} lição(ões) incompleta(s)` : ''}`);
      log.info('  etapa        agente                      modelo               tier       effort   origem     fan-out');

      for (const l of linhas) {
        const fan = buildFanOutPlan(l.stage as StageName, { agent: l.agent, model: l.model }, {});
        const fanCol = fan.specialists.length === 0 ? '-' : `${fan.specialists.length} esp. (${fan.parallel ? 'paralelo' : 'sequencial'})`;
        const linha =
          `  ${l.stage.padEnd(12)} ${(l.agent ?? '-').padEnd(27)} ${(l.model ?? '-').padEnd(20)} ` +
          `${l.tier.padEnd(10)} ${(l.effort ?? '-').padEnd(8)} ${l.source.padEnd(10)} ${fanCol}`;
        log.info(linha);
        if (l.adjusted) log.warn(`      trava: ${l.adjusted}`);
        for (const aviso of allocator.vocationWarnings(l)) log.warn(`      vocação: ${aviso}`);
        if (!allocator.isKnownModel(l.model)) {
          log.warn(`      ${l.model} não está no catálogo declarado`);
        }
      }

      const baratos = linhas.filter((l) => l.tier !== 'strong').length;
      log.info(`
${baratos}/${linhas.length} etapa(s) em perfil econômico; as de julgamento seguem no modelo forte.`);
    });

  ops
    .command('cost')
    .description('Custo por etapa: esperado da configuração (0 crédito) e o real medido')
    .option('--id <id>', 'filtra pelos registros de uma demanda')
    .option('--kiro', 'custo REAL do Kiro (metering_usage), por etapa, persona, modelo e subpasta')
    .option('--sub <pasta>', 'com --kiro: limita a uma subpasta do workspace (ex.: meu-repo)')
    .option('--desde <data>', 'com --kiro: turnos com fim a partir desta data (YYYY-MM-DD)')
    .option('--demanda <id>', 'com --kiro: só sessões cujo título cita a demanda (ex.: 59151, RW-2026-001)')
    .option('--json', 'saída em JSON')
    .action((opts: { id?: string; json?: boolean; kiro?: boolean; sub?: string; desde?: string; demanda?: string }) => {
      const local = LocalContextLoader.load(process.cwd());
      const esperado = expectedConfigCost(local.config);

      // ── Custo REAL do Kiro (metering_usage) ────────────────────────────────
      // O credito por turno e medido pelo proprio Kiro em ~/.kiro/sessions.
      // Antes o harness dizia que isso nao existia e estimava por multiplicador.
      if (opts.kiro) {
        const raizWorkspace = local.dir ? path.dirname(local.dir) : process.cwd();
        const prefixo = opts.sub ? path.join(raizWorkspace, opts.sub) : raizWorkspace;
        // U6: IDs que o alvo declara em `.harness/context.json` `cost.excludeIds`
        // não viram demanda (viram `sem-id`) — evita IDs falsos no custo.
        const excludeIds = (local.config as { cost?: { excludeIds?: string[] } }).cost?.excludeIds ?? [];
        const lidos = lerTurnos({ workspacePrefixo: prefixo, desde: opts.desde, excludeIds });
        const janelas = loadWindows(raizWorkspace);
        const atribuidos = atribuirEtapa(lidos.turnos, janelas);
        const turnos = opts.demanda
          ? atribuidos.filter((t) => t.demanda === opts.demanda)
          : atribuidos;
        const uso = resumirUso(turnos, { ...lidos, workspacePrefixo: prefixo });

        if (opts.json) {
          console.log(JSON.stringify(uso, null, 2));
          return;
        }

        const escopoDemanda = opts.demanda ? ` · demanda ${opts.demanda}` : '';
        console.log(
          renderUsoKiro(
            uso,
            (opts.sub ? `subpasta ${opts.sub}` : `workspace ${path.basename(raizWorkspace)} (raiz + subpastas)`) + escopoDemanda,
          ),
        );
        return;
      }

      // `dir` é `<workspace>/.harness`; a raiz da demanda é a pasta acima.
      const raiz = local.dir ? path.dirname(local.dir) : process.cwd();
      const medido = summarizeCost(readCostEntries(raiz, opts.id));

      if (opts.json) {
        console.log(JSON.stringify({ esperado, medido }, null, 2));
        return;
      }

      log.info('custo — sem crédito de modelo: lê a tabela `agents` do alvo e os registros locais');
      console.log(renderExpectedCost(local.config));

      // Custo da demanda: lê `custo.json` da auditoria (fonte única, ADR 0003)
      // e, quando não existe, cai nos registros de execução.
      if (opts.id) {
        const dirAuditoria = path.resolve(raiz, `qa-harness/auditorias/${opts.id}`);
        const arquivo = path.join(dirAuditoria, 'custo.json');
        if (fs.existsSync(arquivo)) {
          const c = JSON.parse(fs.readFileSync(arquivo, 'utf8')) as {
            total?: number;
            fases?: Record<string, { entradas?: number; total?: number }>;
          };
          log.info(`demanda ${opts.id} — custo medido: ${(c.total ?? 0).toFixed(2)} crédito(s)`);
          for (const [fase, v] of Object.entries(c.fases ?? {})) {
            log.info(`  ${fase.padEnd(14)} ${String(v.entradas ?? 0).padStart(3)} entrada(s) = ${(v.total ?? 0).toFixed(2)}`);
          }
          console.log(renderCost(medido));
          return;
        }
        log.warn(`sem custo.json em ${path.relative(raiz, dirAuditoria)} — usando os registros de execução`);
      }

      console.log(renderCost(medido));

      // A pergunta de controle: alguma etapa declarada está cara por acidente?
      const caras = esperado.filter((e) => /^(code|simplify|sync)$/.test(e.stage) && e.credits > 0.5);
      for (const c of caras) {
        log.warn(`${c.stage} está em ${c.model} (${c.credits.toFixed(2)}x) — etapa mecânica custando como julgamento`);
      }
    });

  ops
    .command('audit-prose')
    .description('Mede a dívida de prosa: regras que deveriam ser lint (pirâmide da confiança)')
    .option('--file <path>', 'arquivo de regras em prosa', 'docs/ai/AGENTS_RULES.md')
    .action((opts: { file: string }) => {
      const alvo = resolveTargetPath(opts.file);

      if (!alvo) {
        log.err(
          `${opts.file} não encontrado. Procurei no diretório atual e em workspaceRoot.`,
        );
        process.exitCode = 1;
        return;
      }

      const relatorio = ProseAuditor.auditar(fs.readFileSync(alvo, 'utf8'), opts.file);

      log.info(`${relatorio.arquivo} · ${relatorio.total} regra(s) em prosa`);
      log.info(`  lint já existe: ${relatorio.lintExistente.length} · lint a criar: ${relatorio.lintNova.length} · julgamento: ${relatorio.julgamento.length}`);

      for (const r of [...relatorio.lintExistente, ...relatorio.lintNova]) {
        log.warn(`  → ${r.lintRule}: ${r.texto.slice(0, 88)}`);
        log.debug(`     ${r.origem}`);
      }

      const convertivel = relatorio.lintExistente.length + relatorio.lintNova.length;
      if (convertivel > 0) {
        log.info(`\n${convertivel} regra(s) podem sair da prosa para o lint — camada 1 da pirâmide.`);
      }
    });
}

/**
 * Resolve o caminho de um arquivo do alvo.
 *
 * Tentativa em ordem: absoluto, relativo ao cwd, relativo ao `workspaceRoot`
 * declarado no contrato. Assim o comando funciona tanto de dentro do repositório
 * quanto da pasta de configuração do harness.
 */
function resolveTargetPath(arquivo: string): string | null {
  const candidatos = [arquivo];

  if (!path.isAbsolute(arquivo)) {
    candidatos.push(path.join(process.cwd(), arquivo));

    const local = LocalContextLoader.load(process.cwd());
    const raiz = (local.config as { workspaceRoot?: string }).workspaceRoot;
    if (raiz) candidatos.push(path.join(raiz, arquivo));
  }

  return candidatos.find((c) => fs.existsSync(c)) ?? null;
}

/** Instancia o store respeitando o que o alvo declarou em `lessons`. */
function storeFromCwd(): LessonStore {
  const local = LocalContextLoader.load(process.cwd());
  const cfg = (local.config as { lessons?: Record<string, unknown> }).lessons ?? {};

  return new LessonStore(process.cwd(), {
    dir: typeof cfg.dir === 'string' ? cfg.dir : undefined,
    indexPath: typeof cfg.index === 'string' ? cfg.index : undefined,
    promoteAfterOccurrences:
      typeof cfg.promoteAfterOccurrences === 'number' ? cfg.promoteAfterOccurrences : undefined,
  });
}
