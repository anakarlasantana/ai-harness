import fs from 'node:fs';
import path from 'node:path';
import type { Command } from 'commander';
import type { AppEnv } from '../config/env.js';
import { log } from '../core/logger.js';
import { evaluateSpecReadiness, MAX_CRITERIA } from '../spec/SpecReadiness.js';
import {
  applyApproval,
  applyAutoApproval,
  applyRejection,
  environmentGuards,
  identity,
  askDecision,
} from '../spec/HumanApproval.js';
import { criteriaSha, findSpec, listSpecs, openSpec, slugify, type SpecDocument } from '../spec/SpecDocument.js';
import { LocalContextLoader } from '../context/LocalContextLoader.js';
import { KnowledgeRouter, type KnowledgeConfig } from '../context/KnowledgeRouter.js';
import { renderTestPlan } from '../spec/TestPlanScaffold.js';
import { SAD_CATEGORIES, type SadCategory } from '../audit/PathCoverage.js';
import { autoAllowed } from '../spec/Autonomy.js';
import { emitStageEvent } from '../core/AgentEvent.js';
import { harnessSpecDir } from '../spec/SpecPaths.js';
import { buildDemandContext } from '../spec/DemandContext.js';
import { buildDemandBriefing } from '../spec/DemandBriefing.js';
import { LessonStore } from '../memory/LessonStore.js';
import { LessonRetriever } from '../memory/LessonRetriever.js';
import { KnownBaselineStore } from '../memory/KnownBaseline.js';


/**
 * `ai spec` — levantar, revisar e **aprovar** uma spec.
 *
 * `approve` é uma pausa: mostra o veredito do DoR, pergunta e só grava se o
 * humano responder `a`. Sem TTY (agente/CI) não aprova — de propósito.
 */
interface SpecFlags {
  json?: boolean;
  dir?: string;
  por?: string;
  auto?: boolean;
  tipo?: string;
  tristes?: string;
  semPlano?: boolean;
  card?: string;
}

export function registerSpecCommand(parent: Command, env: AppEnv): Command {
  const spec = parent
    .command('spec')
    .description('Levantamento: requisitos, critérios e aprovação (gate humano)');

  spec
    .command('list')
    .description('Lista as specs do alvo (id, estado, pasta)')
    .option('--json', 'saída em JSON')
    .option('--dir <path>', 'diretório do repositório (default: cwd)')
    .action((opts: SpecFlags) => {
      const cwd = resolveDir(opts, env);
      const specs = listSpecs(cwd);

      if (opts.json) {
        console.log(JSON.stringify({ specs }, null, 2));
        return;
      }

      if (specs.length === 0) {
        console.log('Nenhuma spec em spec/. Crie com `ai spec new <ID> "<título>"`.');
        return;
      }

      for (const s of specs) console.log(`${s.id.padEnd(10)} ${s.estado.padEnd(12)} ${s.slug}`);
    });

  spec
    .command('new')
    .argument('<id>', 'id da spec (ex.: RV-042, FEAT-001)')
    .argument('<titulo...>', 'título da feature')
    .description('Abre uma spec em skeleton (<specDir>/<ID>-<slug>/requisito.md + plano-de-teste.md; padrão spec/)')
    .option('--dir <path>', 'diretório do repositório (default: cwd)')
    .option('--tipo <tipo>', 'tipo da demanda (Improvement, User Story, Ticket…)')
    .option(
      '--tristes <lista>',
      `categorias tristes exigidas, separadas por vírgula (default: ${SAD_CATEGORIES.slice(0, 5).join(',')})`,
    )
    .option('--sem-plano', 'não cria o plano de teste (só o requisito)')
    .option('--card <id>', 'anexa o briefing do card (tipo, filhas→repo, critérios) + lições + baseline ao requisito (0 crédito)')
    .action((id: string, titulo: string[], opts: SpecFlags) => {
      const cwd = resolveDir(opts, env);
      const nome = titulo.join(' ');
      const pasta = path.join(harnessSpecDir(cwd), `${id}-${slugify(nome)}`);

      if (fs.existsSync(path.join(pasta, 'requisito.md'))) {
        throw new Error(`spec ${id} já existe em ${path.relative(cwd, pasta)}`);
      }

      fs.mkdirSync(pasta, { recursive: true });
      const requisito = path.join(pasta, 'requisito.md');
      fs.writeFileSync(requisito, skeleton(id, nome, opts.tipo), 'utf8');

      log.ok(`${id}: skeleton em ${path.relative(cwd, requisito)}`);

      // ── Contexto direcional (0 crédito) ────────────────────────────────────
      // Anexa o recorte do mapa direcional + arquivos candidatos ao requisito,
      // para a spec nascer com "onde atua" em vez de obrigar o modelo a ler o
      // repositório para descobrir. É otimização: sem knowledge, não anexa.
      const contexto = contextoDirecional(cwd, nome);
      if (contexto) {
        fs.appendFileSync(requisito, contexto, 'utf8');
        log.ok(`${id}: contexto direcional anexado ao requisito`);
      }

      // OFF-003 CA-1: `--card <n>` anexa o briefing do card + lições + baseline
      // (determinístico, 0 crédito) — a spec nasce com a demanda real.
      if (opts.card) {
        const bloco = contextoDoCard(cwd, opts.card, nome);
        if (bloco) {
          fs.appendFileSync(requisito, bloco, 'utf8');
          log.ok(`${id}: briefing do card ${opts.card} (lições + baseline) anexado ao requisito`);
        } else {
          log.warn(`${id}: card ${opts.card} sem dado legível (.harness/cards/${opts.card}.json) — briefing não anexado`);
        }
      }

      // ── O plano de teste nasce junto (ADR 0001) ─────────────────────────────
      // Guide antes do código; o sensor é o `ai verify audit --plan`. A leitura
      // dos critérios é do ARQUIVO recém-escrito: zero crédito de modelo.
      if (!opts.semPlano) {
        const plano = path.join(pasta, 'plano-de-teste.md');
        const criterios = openSpec(cwd, pasta).criterios.map((c) => ({ id: c.id, texto: c.texto }));
        const tristes = (opts.tristes ? opts.tristes.split(',') : SAD_CATEGORIES.slice(0, 5))
          .map((t) => t.trim())
          .filter((t) => (SAD_CATEGORIES as string[]).includes(t)) as SadCategory[];

        fs.writeFileSync(
          plano,
          renderTestPlan({
            id,
            titulo: nome,
            tipo: opts.tipo,
            criteria: criterios,
            requiredSadPaths: tristes,
            templatePath: path.join(cwd, '.harness', 'templates', 'plano-de-teste.md'),
          }),
          'utf8',
        );

        log.ok(`${id}: plano de teste em ${path.relative(cwd, plano)} (esqueleto vazio)`);
        console.log(
          `  preencha depois da implementação · ${criterios.length} critério(s) a cobrir · categorias tristes: ${tristes.join(', ')}`,
        );
        console.log('  o plano é executado na auditoria: `ai verify audit <ID> --plan` (recusa sem implementação)');
      }

      console.log(`  próximo: preencha os CA-n com \`prova:\` e rode \`ai spec review ${id}\``);
    });


  spec
    .command('review')
    .argument('<id>')
    .description('Laudo de lacunas (DoR) — advisory, não decide')
    .option('--json', 'saída em JSON')
    .option('--dir <path>', 'diretório do repositório (default: cwd)')
    .action((id: string, opts: SpecFlags) => {
      const cwd = resolveDir(opts, env);
      const registro = findSpec(cwd, id);
      const dor = evaluateSpecReadiness(registro, cwd);

      if (opts.json) {
        console.log(JSON.stringify({ id: registro.front.id, sha: registro.sha, ...dor }, null, 2));
        return;
      }

      console.log(report(registro, dor));

      if (
        registro.front.estado === 'aprovado' &&
        registro.front.aprovado_sha &&
        registro.front.aprovado_sha !== registro.sha
      ) {
        log.warn(
          `critérios mudaram depois da aprovação (sha ${registro.front.aprovado_sha.slice(0, 12)} → ${registro.sha.slice(0, 12)}): re-aprovar.`,
        );
      }
    });

  spec
    .command('approve')
    .argument('<id>')
    .description('Pausa e registra a aprovação (identity automática + hash dos critérios)')
    .option('--por <nome>', 'aprovar em nome de alguém (registrado como "declarado")')
    .option('--auto', 'aprovação automática pelo gate de máquina (exige autonomy.enabled no alvo)')
    .option('--json', 'saída em JSON')
    .option('--dir <path>', 'diretório do repositório (default: cwd)')
    .action(async (id: string, opts: SpecFlags) => {
      const cwd = resolveDir(opts, env);
      const registro = findSpec(cwd, id);
      const dor = evaluateSpecReadiness(registro, cwd);

      // AUD-008: com `--auto` o gate de máquina decide; sem ele, exige TTY humano.
      if (opts.auto) {
        const permitido = autoAllowed(cwd, opts.auto);
        if (!permitido.ok) throw new Error(`auto-aprovação bloqueada: ${permitido.motivo}`);
        if (dor.bloqueios.length > 0) {
          console.log(report(registro, dor));
          throw new Error(`${dor.bloqueios.length} bloqueio(s) de DoR — corrija antes. Nada foi aprovado.`);
        }
        applyAutoApproval(registro, { motivo: 'DoR de máquina verde' });
        log.ok(`${registro.front.id}: APROVADO (auto) · sha ${registro.sha.slice(0, 12)}`);
        // MON-004: gate G1 "autenticado" pelo gate de máquina (sem LLM).
        emitStageEvent(cwd, {
          traceId: registro.front.id ?? id,
          from: 'spec',
          to: 'spec',
          state: 'approved',
          actor: 'harness',
          approvedBy: 'gate de máquina (--auto)',
        });
        return;
      }

      const guardas = environmentGuards();

      if (!guardas.ok && !opts.por) {
        for (const motivo of guardas.motivos) log.err(motivo);
        throw new Error(
          'aprovação não registrada: rode `ai spec approve` num terminal humano (ou --por, registrado como declarado).',
        );
      }

      if (dor.bloqueios.length > 0) {
        console.log(report(registro, dor));
        throw new Error(
          `${dor.bloqueios.length} bloqueio(s) de DoR — corrija e rode de novo. Nada foi aprovado.`,
        );
      }

      console.log(report(registro, dor));

      const quem = identity(cwd, opts.por);

      if (!opts.por) {
        const { decisao, motivo } = await askDecision();

        if (decisao === 's') {
          console.log('  nada registrado.');
          return;
        }

        if (decisao === 'e') {
          console.log(`  edite ${path.relative(cwd, registro.arquivo)} e rode de novo. Nada registrado.`);
          process.exitCode = 3;
          return;
        }

        if (decisao === 'r') {
          applyRejection(registro, { identity: quem, motivo });
          log.warn(`${registro.front.id}: rejeitado${motivo ? ` (${motivo})` : ''}`);
          return;
        }
      }

      applyApproval(registro, {
        identity: quem,
        avisos: dor.avisos,
        terminal: !opts.por && guardas.ok,
      });
      // PHASE-01B U5: a aprovação no terminal gera o REGISTRO ASSINADO (Ed25519)
      // que o CodeGateCheck (G1) exige. Só assina quando é terminal humano.
      try {
        if (!opts.por && guardas.ok) {
          const AS = await import('../security/ApprovalService.js');
          AS.sign(
            AS.buildPayload({
              target: AS.targetHash(cwd),
              kind: 'spec',
              id: registro.front.id ?? id,
              criteriaSha: registro.sha,
              planSha: null,
              scopes: [],
              by: quem.por,
              oneShot: false,
            }),
          );
        }
      } catch {
        // falha ao assinar não impede a aprovação (o gate dirá que falta o registro)
      }
      // MON-004: gate G1 "autenticado" — aprovação da spec pelo humano.
      emitStageEvent(cwd, {
        traceId: registro.front.id ?? id,
        from: 'spec',
        to: 'spec',
        state: 'approved',
        actor: 'human',
        approvedBy: quem.por,
      });

      if (opts.json) {
        console.log(
          JSON.stringify(
            { id: registro.front.id, estado: 'aprovado', sha: registro.sha, aprovado_por: quem.por },
            null,
            2,
          ),
        );
        return;
      }

      log.ok(
        `${registro.front.id}: APROVADO por ${quem.por} (${quem.origem}) · sha ${registro.sha.slice(0, 12)}`,
      );
    });

  spec
    .command('reapprove')
    .description('Reaprovação em lote (TTY): assina uma por uma as specs aprovadas (H14)')
    .option('--all', 'reassina todas as specs com estado aprovado')
    .option('--por <nome>', 'aprovar em nome de alguém (registrado como declarado)')
    .option('--dir <path>', 'diretório do repositório (default: cwd)')
    .action(async (opts: { all?: boolean; por?: string; dir?: string }) => {
      const cwd = resolveDir(opts as SpecFlags, env);
      const guardas = environmentGuards();
      if (!guardas.ok && !opts.por) {
        for (const motivo of guardas.motivos) log.err(motivo);
        throw new Error('reaprovação exige terminal humano (ou --por, registrado como declarado).');
      }
      const AS = await import('../security/ApprovalService.js');
      const ASinit = AS.initKeys(opts.por ?? undefined);
      if (!ASinit.ok) throw new Error(`falha ao iniciar chave: ${ASinit.reason}`);
      const quem = identity(cwd, opts.por);
      const alvos = listSpecs(cwd).filter((s) => s.estado === 'aprovado');
      if (alvos.length === 0) {
        log.info('nenhuma spec aprovada para reaprovar.');
        return;
      }
      let assinadas = 0;
      for (const s of alvos) {
        try {
          const registro = findSpec(cwd, s.id);
          if (!opts.all) {
            // mostra critérios e sha (APV-11) antes de assinar
            log.info(`${s.id}: sha ${registro.sha.slice(0, 12)} · ${registro.criterios.length} critério(s)`);
          }
          const r = AS.sign(
            AS.buildPayload({
              target: AS.targetHash(cwd),
              kind: 'spec',
              id: registro.front.id ?? s.id,
              criteriaSha: registro.sha,
              planSha: null,
              scopes: [],
              by: quem.por,
              oneShot: false,
            }),
          );
          if (r.ok) {
            assinadas++;
            log.ok(`${s.id}: reassinada (sha ${registro.sha.slice(0, 12)})`);
          } else {
            log.warn(`${s.id}: não assinou — ${r.reason}`);
          }
        } catch (e) {
          log.warn(`${s.id}: falha (${(e as Error).message})`);
        }
      }
      log.ok(`reaprovação: ${assinadas}/${alvos.length} spec(s) assinada(s)`);
    });

  return spec;
}

function resolveDir(opts: SpecFlags, env: AppEnv): string {
  return opts.dir ? path.resolve(opts.dir) : env.cwd;
}

function report(spec: SpecDocument, dor: { bloqueios: string[]; avisos: string[] }): string {
  const linhas: string[] = [];

  linhas.push('');
  linhas.push(`── ${spec.front.id ?? '?'} · ${spec.front.titulo ?? '(sem título)'}`);
  linhas.push(
    `   ${spec.criterios.length} critério(s) (teto ${MAX_CRITERIA}) · estado ${
      spec.front.estado ?? 'skeleton'
    } · sha ${spec.sha.slice(0, 12)}`,
  );

  for (const b of dor.bloqueios) linhas.push(`  ✗ ${b}`);
  for (const a of dor.avisos) linhas.push(`  ! ${a}`);

  if (dor.bloqueios.length === 0) {
    linhas.push('  ok pode aprovar');
    linhas.push('  a existência da prova (arquivo/jornada) é conferida depois, em `ai verify proofs`');
  }

  linhas.push('');
  return linhas.join('\n');
}

/**
 * Recorte "onde atua" para o requisito nascer com mapa (0 crédito).
 * Usa o mapa direcional do alvo (`.harness/knowledge`), se existir; sem ele
 * devolve '' e o skeleton fica como antes.
 */
function contextoDirecional(cwd: string, titulo: string): string {
  try {
    const local = LocalContextLoader.load(cwd);
    const cfg = (local.config as { knowledge?: KnowledgeConfig }).knowledge ?? {};
    if (cfg.enabled === false) return '';
    const bloco = new KnowledgeRouter(cwd, cfg).blockFor(titulo);
    if (!bloco) return '';
    return `\n## Contexto (mapa direcional — gerado por \`ai ops knowledge build\`)\n\n${bloco}\n`;
  } catch {
    return '';
  }
}

interface CardFixture {
  id?: string;
  type?: string;
  title?: string;
  children?: { id: string; title: string }[];
  tags?: string[];
  areaPath?: string;
  iterationPath?: string;
  criterios?: { id: string; texto: string; prova?: string }[];
}

/**
 * OFF-003 CA-1: briefing do card + lições + baseline (determinístico, 0 crédito).
 *
 * Lê `.harness/cards/<id>.json` (card do alvo, forma simples: type/title/children/
 * tags/areaPath/iterationPath) — se não existir, devolve ''. Monta o `DemandContext`
 * + `buildDemandBriefing` e anexa as lições (`LESSONS.md`) e o baseline do alvo.
 * Nunca chama modelo; sem card legível não anexa nada.
 */
function contextoDoCard(cwd: string, cardId: string, titulo: string): string {
  try {
    const arquivo = path.join(cwd, '.harness', 'cards', `${cardId}.json`);
    if (!fs.existsSync(arquivo)) return '';
    const card = JSON.parse(fs.readFileSync(arquivo, 'utf8')) as CardFixture;

    const local = LocalContextLoader.load(cwd);
    const cfg = local.config as {
      demands?: { types?: Record<string, unknown>; ado?: Record<string, unknown> };
      lessons?: { dir?: string; index?: string; maxPerPrompt?: number; maxTokens?: number };
      baseline?: { dir?: string; index?: string; maxTokens?: number };
    };

    const ctx = buildDemandContext({
      workItemType: card.type ?? 'Desconhecido',
      workItemId: cardId,
      title: card.title ?? titulo,
      tags: card.tags,
      areaPath: card.areaPath,
      iterationPath: card.iterationPath,
      children: card.children ?? [],
      config: { types: (cfg.demands?.types ?? {}) as never, ado: (cfg.demands?.ado ?? {}) as never },
    });
    const briefing = buildDemandBriefing({ demand: ctx, criterios: (card.criterios ?? []) as never });

    const partes: string[] = [`\n## Contexto do card (${cardId})\n\n${briefing.texto.trim()}\n`];

    try {
      const store = new LessonStore(cwd, { dir: cfg.lessons?.dir, indexPath: cfg.lessons?.index });
      const retriever = new LessonRetriever(store, { maxPerPrompt: cfg.lessons?.maxPerPrompt, maxTokens: cfg.lessons?.maxTokens });
      const bloco = retriever.blockFor(`${titulo} ${ctx.type}`);
      if (bloco) partes.push(`\n### Lições (relevantes)\n\n${bloco}\n`);
    } catch {
      // sem lições legíveis: segue sem o bloco
    }

    try {
      const store = new KnownBaselineStore(cwd, { dir: cfg.baseline?.dir, indexPath: cfg.baseline?.index });
      const bloco = store.blockFor(undefined, `${titulo} ${ctx.type}`, cfg.baseline?.maxTokens);
      if (bloco) partes.push(`\n### Baseline (o que já falha e não revalidar)\n\n${bloco}\n`);
    } catch {
      // sem baseline legível: segue sem o bloco
    }

    return partes.join('');
  } catch {
    return '';
  }
}

function skeleton(id: string, titulo: string, tipo?: string): string {
  return `---
id: ${id}
titulo: ${titulo}
tipo: ${tipo ?? 'User Story'}
persona: cliente
prioridade: MEDIA
origem:
estado: skeleton
---

## História

Como …, quero …, para ….

## Regras de negócio

- …

## Critérios de aceite

- **CA-1** — When …, the sistema shall ….
  prova: \`unit:backend/src/…/__tests__/….spec.ts\`
- **CA-2** — If …, the sistema shall ….
  prova: \`unit:backend/src/…/__tests__/….spec.ts\`

## Não-objetivos

- …
`;
}

