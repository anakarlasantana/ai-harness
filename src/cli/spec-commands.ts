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

