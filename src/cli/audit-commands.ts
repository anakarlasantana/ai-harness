import { execFile, execFileSync } from 'node:child_process';
import fs, { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Command } from 'commander';
import { log } from '../core/logger.js';
import { LocalContextLoader } from '../context/LocalContextLoader.js';
import { resolveAuditContract } from '../audit/AuditContract.js';
import { checkSprintBranch, formatSprintReport } from '../audit/SprintResolver.js';
import {
  analyzeImpact,
  extractTouchedSymbols,
  matchesAnyGlob,
  matchesGlob,
  renderImpactReport,
  type RepoFiles,
  type TouchedSymbol,
} from '../audit/ImpactAnalyzer.js';
import { parseTestPlan, summarizePlan } from '../audit/TestPlanParser.js';
import { formatRepoDecision, resolveDemandRepo, type RepoDecision } from '../audit/RepoResolver.js';
import {
  criteriaFromRequirement,
  evaluatePathCoverage,
  renderPathCoverage,
} from '../audit/PathCoverage.js';
import { evaluateResponseCoverage } from '../audit/ResponseCoverage.js';
import { canRun, describeBudget, parseBudgetLog, recordRun, serializeBudgetLog } from '../audit/RunBudget.js';
import {
  classifyCapture,
  evaluateMatrix,
  parseInspection,
  renderMatrix,
  summarizeMatrix,
  type Capture,
} from '../audit/EvidenceMatrix.js';
import { classifyFinding, decideAudit, type RawFinding } from '../audit/FindingClassifier.js';
import { buildCaseVerdicts } from '../audit/CaseVerdicts.js';
import { evaluateGate, parseWaivers, renderGate } from '../audit/AuditGate.js';
import { buildAuditLaudo, buildCardSummary, buildStateLines, MARCA_LAUDO_HARNESS } from '../audit/AuditLaudo.js';
import { buildQaPackage, evaluatePackageState, type PackageState } from '../audit/QaPackage.js';
import { laudoPath } from '../audit/LaudoPath.js';
import { manualTestingFromTemplate, renderAuditReadme } from '../audit/AuditReadme.js';
import { renderCardComment, renderCardPayload, renderEvidencias, renderPrerequisitos, renderSteps } from '../audit/CardFields.js';
import {
  completenessFor,
  diffRounds,
  readRounds,
  writeRounds,
  type RoundEntry,
  type RoundsState,
} from '../audit/PackageRounds.js';
import { readCostEntries, summarizeCost, writeAuditCost } from '../core/CostReport.js';
import { appendToSection, loadState, readSection, replaceSection, saveState } from '../audit/StateStore.js';
import { deriveStateDecision, type StateDecision } from '../audit/StateDecision.js';
import { compareTouchedWithMap } from '../audit/ImpactCoverage.js';
import { compileRules, evaluateCommand } from '../audit/GuardExpectations.js';
import { readCaseResults, writeCaseResults, resultFor, orphanResults } from '../audit/CaseResults.js';
import { readFindings, findingsFromMeasurements, mergeFindings } from '../audit/FindingsFile.js';
import { readCard, checkCardCoverage, summarizeCardCoverage } from '../audit/CardCoverage.js';
import { evaluateAutonomous, renderAutonomous } from '../audit/AuditAutonomous.js';
import { runCt, type RunnerDeclaration } from '../audit/CtRunner.js';
import { resolveAuthorization } from '../audit/AuthorizationFile.js';
import { autoAllowedBySpec } from '../spec/Autonomy.js';
import { McpRegistry } from '../mcp/McpRegistry.js';
import { McpManager } from '../mcp/McpManager.js';
import { recordFailure, readBugLedger, writeBugLedger, renderBugLedger, retest, markAwaitingRetest, openBugs, syncBugsWithResults } from '../audit/BugLedger.js';
import { contentHash, publishToCard, type CallTool } from '../audit/AzureCards.js';
import { invokeMcp } from '../tools/adapters/CallMcp.js';
import {
  DEFAULT_PIXEL_RULES,
  evaluatePixels,
  measureImage,
  renderPixels,
  type PixelRules,
} from '../audit/PixelInspector.js';
import { loadEnv } from '../config/env.js';
import { ContextAssembler } from '../context/ContextAssembler.js';
import { localProvider } from '../context/LocalContextLoader.js';
import { resolveStageSpecialists } from '../context/resolution.js';
import { STAGE_CONFIG } from '../context/stages.js';
import { createProvider } from '../providers/ProviderFactory.js';
import { Orchestrator } from '../engine/Orchestrator.js';
import { ExecutionMemory } from '../memory/ExecutionMemory.js';
import { createExecutionRecord } from '../core/ExecutionRecord.js';
import {
  appendAuditWindow,
  agentReportsDir,
  buildAuditSpecialists,
  evaluateReview,
  FINDINGS_BLOCK_INSTRUCTION,
  latestAgentReportsDir,
  writeAgentReports,
} from '../audit/AuditFanOut.js';
import { evaluateAuditVerdict, readLaudoDecision, verdictAgrees, VERDICT_AGREEMENT } from '../audit/AuditVerdict.js';
import { evaluateWeakened } from '../audit/WeakenedBar.js';
import { diffAgainstNearestBase, type DiffFile } from '../verify/DiffSource.js';
import { buildDemandContext } from '../spec/DemandContext.js';
import { readKiroSpec } from '../spec/KiroSpec.js';
import { findSpecPath } from '../spec/DemandBriefing.js';
import { EvidenceCollector, type EvidenceItem } from '../engine/EvidenceCollector.js';
import { checkBaseBranches, type BaseBranchReport } from '../engine/BaseBranchCheck.js';
import { changedLines, filterToChanged, parseEslintJson, parseTscOutput, type Finding } from '../engine/ChangedLines.js';
import { parseFailedTestFiles, runOnBaseline, type BaselineResult } from '../engine/BaselineCompare.js';
import { runAutoBaseline, listDiffFiles, expiraEmDias, provaPadrao } from '../audit/AutoBaselineAudit.js';
import { LessonStore } from '../memory/LessonStore.js';
import {
  buildLaudo,
  decide,
  type CriterionVerdict,
  type MissingArtifact,
} from '../spec/LaudoReport.js';
import { harnessSpecDir } from '../spec/SpecPaths.js';
import { readManualSections } from '../audit/ManualSections.js';

const run = promisify(execFile);

/**
 * `ai verify audit <id>` — a parte determinística da auditoria.
 *
 * O que um comando prova, o modelo não precisa reler: testes do escopo, falhas
 * do vitest contra a base, lint e tipos só nas linhas alteradas, estado da
 * branch frente à base e sondas declaradas no contrato. O resultado é um laudo
 * que os agentes de revisão consomem em vez de redescobrir tudo.
 */

interface AuditRepoConfig {
  test?: string;
  baselineTest?: string;
  lintJson?: string;
  typecheck?: string;
}

interface AuditProbe {
  id: string;
  demand?: string;
  repo?: string;
  command: string;
  timeoutMs?: number;
}

interface AuditConfig {
  baseBranches?: string[];
  evidenceCriteria?: Record<string, string[]>;
  repos?: Record<string, AuditRepoConfig>;
  probes?: AuditProbe[];
}

interface ProbeResult {
  criterio: string;
  status: 'pass' | 'fail' | 'nao_verificado';
  evidencia?: string;
  semArtefato?: MissingArtifact;
}

interface ShellResult {
  output: string;
  code: number;
  durationMs: number;
}

const SAFE_PATH = /^[\w./@()[\]-]+$/;

/** Roda um comando de contrato via bash; o contrato é do usuário, os arquivos são validados. */
async function runShell(cwd: string, command: string, timeoutMs: number): Promise<ShellResult> {
  const startedAt = Date.now();
  try {
    const { stdout, stderr } = await run('bash', ['-lc', command], {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 64 * 1024 * 1024,
    });
    return { output: `${stdout}\n${stderr}`, code: 0, durationMs: Date.now() - startedAt };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; code?: number; message: string };
    return {
      output: `${e.stdout ?? ''}\n${e.stderr ?? e.message}`,
      code: typeof e.code === 'number' ? e.code : 1,
      durationMs: Date.now() - startedAt,
    };
  }
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run('git', args, { cwd, timeout: 30_000 });
  return stdout.trim();
}

async function resolveBranch(repoPath: string, demandId: string): Promise<string> {
  const candidate = `feature/${demandId}`;
  try {
    await git(repoPath, ['rev-parse', '--verify', '--quiet', candidate]);
    return candidate;
  } catch {
    return git(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD']);
  }
}

function clip(raw: string, max = 1_500): string {
  // eslint-disable-next-line no-control-regex
  const text = raw.replace(/\u001b\[[0-9;]*m/g, '');
  return text.length > max ? `${text.slice(0, max)}\n… (${text.length - max} caracteres omitidos)` : text;
}

function formatFindings(findings: Finding[]): string {
  if (findings.length === 0) return 'nenhum achado nas linhas alteradas';
  return findings
    .slice(0, 30)
    .map((f) => `${f.file}:${f.line} ${f.rule ?? ''} ${f.message}`.trim())
    .join('\n');
}

function parseProbeOutput(output: string): ProbeResult[] {
  const start = output.indexOf('{');
  const end = output.lastIndexOf('}');
  if (start < 0 || end < start) return [];
  try {
    const parsed = JSON.parse(output.slice(start, end + 1)) as { results?: ProbeResult[] };
    return parsed.results ?? [];
  } catch {
    return [];
  }
}

export function registerAuditCommand(verify: Command): void {
  const audit = verify
    .command('audit <id>')
    .description(
      'Auditoria da demanda: parte determinística por etapa (--impact, --plan, --branch, --run, --visual-matrix, --laudo, --gate)',
    )
    .option('--repo <repo...>', 'repos a verificar (default: os das tasks filhas)')
    .option('--base <ref>', 'base do diff (default: a candidata mais próxima de audit.baseBranches)')
    .option('--fetch', 'faz git fetch antes de medir a base')
    .option('--skip-tests', 'não roda a suíte nem a comparação com a base')
    .option('--skip-probes', 'não roda as sondas declaradas')
    .option('--impact', 'gera o mapa de impacto (diff → rota → tela), sem modelo')
    .option('--plan', 'valida o plano de testes (CT x requisito x impacto x caminho feliz/triste)')
    .option('--materialize', 'com --plan: grava a cópia do plano em .harness/audit/<ID>/ (derivada da spec)')
    .option('--sem-implementacao', 'com --plan: mede o plano mesmo sem implementação detectada (decisão explícita)')
    .option('--pacote', 'monta o pacote de QA (documentos, prints, HTML de evidências), sem modelo')
    .option('--auditar', 'ciclo completo em pacote: plano → execução → matriz → laudo → portão → pacote (qa-harness/pacotes/<ID>/)')
    .option('--branch', 'confere a branch contra a sprint (exit 3 = desatualizada)')
    .option('--iteration <path>', 'Iteration Path do card, para derivar a branch da sprint')
    .option('--run', 'executa os specs com orçamento e isolamento por CT')
    .option('--grep <ct>', 'filtro de CT para a execução')
    .option('--reauditoria <motivo>', 'abre rodada nova de execuções (rework entregue)')
    .option('--visual-matrix', 'confere a matriz de evidência (claro/escuro/largura/inspeção)')
    .option('--laudo', 'gera o laudo consolidado no formato do alvo')
    .option('--gate', 'avalia o portão (exit 1 quando pendente)')
    .option('--state', 'grava o estado da demanda em .harness/state/<ID>.md')
    .option('--migrar-auditoria', 'move a auditoria para qa-harness/auditorias/<ID>/ (fonte única)')
    .option('--publicar-card', 'com --auditar: publica os campos no card (exige autorização e MCP ativo)')
    .option('--autonomous', 'ciclo autônomo: deriva o veredito de 3 estados, a próxima ação e o estado dos bugs (0 crédito)')
    .option('--agentes', 'fan-out multi-perspectiva da auditoria: roda os 4 especialistas (code-reviewer, security-auditor, architecture-reviewer, test-engineer) e grava <persona>.md em qa-harness/laudos/<ID>-agentes-<data>/')
    .option('--timeout-ms <n>', 'com --agentes: tempo máximo por especialista (default: 900000)')
    .option('--retest <bugIds...>', 'com --autonomous: marca o(s) bug(s) como aguardando reteste (para o CtRunner retestar)')
    .option('--limpar-legado', 'com --migrar-auditoria: remove as pastas antigas após conferir a cópia')
    .option('--migrate-state <origem>', 'importa estado legado (nunca sobrescreve)')
    .option('--expectations <command...>', 'julga um comando contra as expectativas do alvo (hook)')
    .option('--authorized <escopo>', 'escopos autorizados vigentes (commit,push,remote-write)');

  audit.action(async (id: string, opts: AuditFlags) => {
    const local = LocalContextLoader.load(process.cwd());
    const cfg = local.config as {
      workspaceRoot?: string;
      demands?: { types?: Record<string, unknown> };
      e2e?: { evidenceDir?: string };
    };
    const auditCfg = resolveAuditContract(local.config.audit);
    const root = cfg.workspaceRoot ?? process.cwd();
    const auditDir = resolverAuditDir(root, id, auditCfg);

    // `--expectations` é a chamada do hook: não depende de demanda.
    if (opts.expectations && opts.expectations.length > 0) {
      runExpectations(opts.expectations.join(' '), opts.authorized, auditCfg);
      return;
    }

    if (opts.migrateState) {
      await runMigrateState(id, root, opts.migrateState, auditCfg);
      return;
    }

    if (opts.migrarAuditoria) {
      runMigrarAuditoria(id, root, auditCfg, opts.limparLegado === true);
      return;
    }

    const specInfo = loadDemand(root, id, cfg, opts.repo?.[0]);
    const repoPath = path.join(root, opts.repo?.[0] ?? specInfo.repo);

    // O repo é impresso SEMPRE: escolher em silêncio foi o defeito que mandou a
    // 71354 para `kiro-squad-sin`. Aqui o usuário vê a fonte da decisão.
    if (specInfo.decision) {
      console.log(`› ${formatRepoDecision(specInfo.decision)}`);
      for (const w of specInfo.decision.warnings) log.warn(w);
    }

    if (opts.branch) {
      await runBranch(repoPath, opts, auditCfg);
      return;
    }
    if (opts.impact) {
      await runImpact(id, root, repoPath, auditDir, opts, auditCfg);
      return;
    }
    if (opts.plan) {
      runPlan(id, root, auditDir, repoPath, auditCfg, opts.materialize, opts.semImplementacao);
      return;
    }
    if (opts.run) {
      await runBudget(id, root, repoPath, auditDir, opts, auditCfg);
      return;
    }
    if (opts.visualMatrix) {
      runVisualMatrix(id, root, auditDir, auditCfg);
      return;
    }
    if (opts.auditar) {
      await runAuditar(id, root, auditDir, repoPath, opts, auditCfg, specInfo.title);
      return;
    }
    if (opts.pacote) {
      runPacote(id, root, auditDir, auditCfg, specInfo.title, opts.repo?.[0] ?? specInfo.repo);
      return;
    }
    if (opts.laudo || opts.gate) {
      runLaudoGate(id, root, auditDir, opts, auditCfg, specInfo.title);
      return;
    }
    if (opts.state) {
      runState(id, root, auditCfg, specInfo.title, auditDir);
      return;
    }

    if (opts.agentes) {
      await runAgentes(id, root, repoPath, opts, auditCfg);
      return;
    }

    if (opts.autonomous) {
      await runAutonomous(id, root, auditDir, repoPath, opts, auditCfg);
      return;
    }

    // ── Fluxo legado DESCONTINUADO (ADR 0003) ────────────────────────────────
    // Ele era um segundo produtor de laudo, em `qa-harness/laudos/`, enquanto o
    // ciclo novo escreve em `qa-harness/auditorias/<ID>/`. Dois laudos para a
    // mesma demanda, com conteúdos diferentes e datas diferentes: ninguém sabia
    // qual era "o" veredito. O laudo tem de ser único e o mais atual possível.
    //
    // Exit 3 (e não 1): é "não é erro, é comando errado" — mesmo código que o
    // `--branch` usa para desatualizada, e o hook do alvo já entende isso.
    log.err(`\`ai verify audit ${id}\` sem etapa foi DESCONTINUADO.`);
    console.log('');
    console.log('  O laudo agora é único e vive na auditoria da demanda:');
    console.log(`    ai verify audit ${id} --auditar     # ciclo completo → qa-harness/auditorias/${id}/`);
    console.log('');
    console.log('  Etapas isoladas continuam disponíveis:');
    console.log(`    --branch · --impact · --plan · --run · --visual-matrix · --laudo · --gate · --state`);
    console.log(`    --migrar-auditoria (centraliza auditoria antiga)`);
    process.exitCode = 3;
  });
}

interface AuditFlags {
  repo?: string[];
  base?: string;
  fetch?: boolean;
  skipTests?: boolean;
  skipProbes?: boolean;
  impact?: boolean;
  plan?: boolean;
  materialize?: boolean;
  semImplementacao?: boolean;
  pacote?: boolean;
  auditar?: boolean;
  branch?: boolean;
  iteration?: string;
  run?: boolean;
  grep?: string;
  reauditoria?: string;
  visualMatrix?: boolean;
  laudo?: boolean;
  gate?: boolean;
  state?: boolean;
  migrateState?: string;
  migrarAuditoria?: boolean;
  publicarCard?: boolean;
  autonomous?: boolean;
  agentes?: boolean;
  timeoutMs?: string;
  retest?: string[];
  limparLegado?: boolean;
  expectations?: string[];
  authorized?: string;
}

type AuditCfg = ReturnType<typeof resolveAuditContract>;

/**
 * Onde a auditoria da demanda mora — **um lugar só** (ADR 0003).
 *
 * `qa-harness/auditorias/<ID>/` é a fonte e o entregável. O caminho é
 * declarável (`audit.auditDir.dir`); o default mantém o molde do time.
 *
 * LEGADO: se a pasta nova ainda não existe mas `.harness/audit/<ID>/` existe,
 * usamos a antiga e avisamos — migrar é ato explícito (`--migrar-auditoria`),
 * não efeito colateral de rodar a auditoria.
 */
function resolverAuditDir(root: string, id: string, auditCfg: AuditCfg): string {
  const novo = path.resolve(root, auditCfg.auditDir.dir.replace(/\{id\}/g, id));
  const legado = path.join(root, '.harness', 'audit', id);

  if (fs.existsSync(novo)) return novo;
  if (fs.existsSync(legado)) {
    log.warn(`auditoria da ${id} ainda em .harness/audit — rode \`ai verify audit ${id} --migrar-auditoria\` para centralizar`);
    return legado;
  }

  return novo;
}

/**
 * Repo e título da demanda — pela declaração da demanda, nunca por sorte.
 *
 * Ver `RepoResolver`: a ordem é `--repo` > filha (`[Frontend]`/`[Backend]`/
 * `[DBA]`) > texto da spec > repo único declarado. Antes daqui, o fallback era
 * o primeiro repo git alfabético e a 71354 foi auditada em `kiro-squad-sin`.
 */
function loadDemand(
  root: string,
  id: string,
  cfg: {
    demands?: { types?: Record<string, unknown>; ado?: { defaultRepoByPrefix?: Record<string, string | null> } };
    audit?: { repos?: Record<string, unknown> };
  },
  repoFlag?: string,
): { repo: string; title?: string; decision: RepoDecision } {
  const specPath = findSpecPath(root, id);
  const specDir = specPath ? path.dirname(path.join(root, specPath)) : null;

  // `readKiroSpec` só lê `requirements.md`; a spec do harness é `requisito.md`.
  // Ler a errada derrubava o comando inteiro com ENOENT.
  const spec =
    specDir && existsSync(path.join(specDir, 'requirements.md')) ? readKiroSpec(specDir) : null;

  const ctx = buildDemandContext({
    workItemType: (spec?.header.demandType as string) ?? 'Desconhecido',
    workItemId: id,
    title: spec?.header.title,
    children: spec?.header.childCards.map((c) => ({ id: c.id, title: `[${c.role}]` })) ?? [],
    config: { types: (cfg.demands?.types ?? {}) as never },
  });

  // Papéis das filhas: da spec do Kiro (`[Frontend]`) e do `requisito.md`
  // (`## Tasks`/`Repos`), porque a spec do harness não tem childCards.
  const papeis = new Set<string>();
  for (const c of spec?.header.childCards ?? []) if (c.role) papeis.add(c.role);

  const decision = resolveDemandRepo({
    root,
    flag: repoFlag,
    defaultRepoByPrefix: cfg.demands?.ado?.defaultRepoByPrefix ?? {},
    declaredRepos: Object.keys(cfg.audit?.repos ?? {}),
    childRoles: [...papeis],
    specDir,
  });

  return {
    repo: decision.repo ?? '',
    title: spec?.header.title,
    decision,
  };
}


/** Filhos diretórios de `root` que são repositórios git (ordem alfabética). */
function listarReposGit(root: string): string[] {
  try {
    return fs
      .readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && fs.existsSync(path.join(root, e.name, '.git')))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

/** `--expectations`: o hook do alvo chama isto antes de executar a tool. */
function runExpectations(command: string, authorized: string | undefined, auditCfg: AuditCfg): void {
  const escopos = (authorized ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const authorization =
    escopos.length > 0
      ? {
          scopes: escopos as ('commit' | 'push' | 'remote-write' | 'db-write' | 'any')[],
          until: Date.now() / 1000 + 60,
        }
      : null;

  const verdict = evaluateCommand({
    command,
    rules: compileRules(auditCfg.expectations.blocked),
    authorization,
  });

  if (verdict.decision === 'block') {
    console.error(`BLOQUEADO: ${verdict.reason}`);
    if (verdict.alternative) console.error(`Como fazer: ${verdict.alternative}`);
    process.exitCode = 2;
    return;
  }
  log.ok(`permitido: ${verdict.reason}`);
}

async function runMigrateState(
  id: string,
  root: string,
  origem: string,
  auditCfg: AuditCfg,
): Promise<void> {
  const { migrateState } = await import('../audit/StateStore.js');
  const r = migrateState(path.resolve(root, origem), path.resolve(root, auditCfg.state.dir), id);
  if (r.migrated) log.ok(`estado importado: ${path.relative(root, r.destination)}`);
  else {
    log.warn(`não migrei: ${r.reason}`);
    process.exitCode = 1;
  }
}

/** `--branch`: branch × sprint, com exit 3 quando bloqueia. */
async function runBranch(repoPath: string, opts: AuditFlags, auditCfg: AuditCfg): Promise<void> {
  const relatorio = await checkSprintBranch(repoPath, auditCfg.sprint, {
    iterationPath: opts.iteration,
    fetch: opts.fetch,
  });
  console.log(formatSprintReport(relatorio));
  for (const c of relatorio.missingCommits) console.log(`    falta: ${c}`);
  if (relatorio.blocks) {
    log.err('branch desatualizada em relação à sprint: não audite antes de atualizar');
    process.exitCode = 3;
  }
}

/** Arquivos de origem do repo, já filtrados pelo `ignore` do alvo. */
function listSourceFiles(repoPath: string, ignore: string[]): string[] {
  const saida: string[] = [];
  const ignorar = (rel: string): boolean => matchesAnyGlob(rel, ignore);

  const andar = (dir: string, profundidade: number): void => {
    if (profundidade > 8) return;
    let entradas: fs.Dirent[];
    try {
      entradas = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entradas) {
      if (['node_modules', '.git', 'dist', 'build', 'coverage', '.harness'].includes(e.name)) continue;
      const abs = path.join(dir, e.name);
      const rel = path.relative(repoPath, abs).split(path.sep).join('/');
      if (e.isDirectory()) {
        andar(abs, profundidade + 1);
        continue;
      }
      if (!/\.(ts|tsx|js|jsx|vue)$/.test(e.name)) continue;
      if (ignorar(rel)) continue;
      saida.push(rel);
    }
  };

  andar(repoPath, 0);
  return saida;
}

/**
 * `--impact`: diff → símbolo → chamador → rota → tela.
 *
 * A BASE IMPORTA MAIS QUE A HEURÍSTICA. Medido no workspace real: contra
 * `develop` o diff tem 295 commits e o mapa sai com 355 áreas; contra a sprint
 * da HU são 2 commits e 3 áreas — as três telas que o laudo de fato tocou.
 * Por isso a base é escolhida por `BaseBranchCheck` (a candidata mais próxima),
 * não pelo primeiro item de `baseBranches`.
 */
/** Seção do relatório que mostra a cobertura do diff. */
function renderCoverageSection(c: ReturnType<typeof compareTouchedWithMap>): string {
  const l: string[] = ['', '## Cobertura do diff', ''];
  l.push(`Arquivos alterados considerados: **${c.total}** · cobertos pelo mapa: **${c.covered}**`);
  l.push('');
  if (c.ok) {
    l.push('✅ Todo arquivo alterado aparece no mapa.');
  } else {
    l.push('⛔ Divergência entre o diff e o mapa:');
    l.push('');
    for (const f of c.missing) l.push(`- **omitido** (alterado, ausente do mapa): \`${f}\``);
  }
  if (c.phantom.length > 0) {
    l.push('');
    for (const f of c.phantom) l.push(`- **fantasma** (no mapa, não alterado): \`${f}\``);
  }
  return l.join('\n') + '\n';
}

async function runImpact(
  id: string,
  root: string,
  repoPath: string,
  auditDir: string,
  opts: AuditFlags,
  auditCfg: AuditCfg,
): Promise<void> {
  const patterns = auditCfg.baseBranches ?? ['develop', 'feature/sprint-*'];
  const branch = await git(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => 'HEAD');
  const baseReport = await checkBaseBranches(repoPath, branch, patterns, {});
  const base = opts.base ?? baseReport.closest ?? patterns[0] ?? 'develop';

  log.info(`base do diff: ${base} (${baseReport.status})`);

  const linhas = await changedLines(repoPath, base).catch(() => new Map<string, Set<number>>());
  const alterados = [...linhas.keys()];
  const arquivos: RepoFiles = {
    all: listSourceFiles(repoPath, auditCfg.impact.ignore ?? []),
    read: (rel) => {
      try {
        return fs.readFileSync(path.join(repoPath, rel), 'utf8');
      } catch {
        return '';
      }
    },
  };

  const simbolos = alterados.flatMap((f) =>
    extractTouchedSymbols(f, arquivos.read(f), linhas.get(f) ?? new Set<number>()),
  );

  // Um diff grande gera milhares de símbolos; o mapa precisa ser útil, não
  // exaustivo. Prioriza classe/componente (o que é injetado/importado) e
  // limita o total — o resto vira aviso, não silêncio.
  const limiteSimbolos = 60;
  const ordenados = [...simbolos].sort((a, b) => {
    const peso = (s: TouchedSymbol): number => (s.kind === 'class' || s.kind === 'component' ? 0 : 1);
    return peso(a) - peso(b);
  });
  const selecionados = ordenados.slice(0, limiteSimbolos);
  const excedentes = ordenados.length - selecionados.length;

  const relatorio = analyzeImpact({
    symbols: selecionados,
    changedFiles: alterados,
    files: arquivos,
    rule: {
      routes: auditCfg.impact.routes,
      symbolCallers: auditCfg.impact.symbolCallers,
      maxAreas: auditCfg.impact.maxAreas,
      controllerGlobs: auditCfg.impact.controllerGlobs,
      pageGlobs: auditCfg.impact.pageGlobs,
      ignore: auditCfg.impact.ignore,
    },
  });

  if (excedentes > 0) {
    relatorio.warnings.push(
      `${excedentes} símbolo(s) não analisado(s) (teto ${limiteSimbolos}): diff muito grande — audite por task`,
    );
  }

  // Confronta o mapa com o diff de verdade (ImpactCoverage). O mapa já errou
  // nas duas direções no 61321: omitiu arquivo alterado e listou arquivo que
  // a demanda não toca. Sem esta medida, "o mapa está completo" é prosa.
  let cobertura: ReturnType<typeof compareTouchedWithMap> | null = null;
  if (auditCfg.impact.requireTouchedFilesInMap) {
    cobertura = compareTouchedWithMap({
      touchedFiles: alterados,
      mappedFiles: relatorio.areas.map((a) => a.source),
      ignore: auditCfg.impact.coverageIgnore,
    });
    for (const f of cobertura.missing) {
      relatorio.warnings.push(`arquivo alterado FORA do mapa: ${f}`);
    }
    for (const f of cobertura.phantom) {
      relatorio.warnings.push(`área no mapa que o diff NÃO toca: ${f}`);
    }
  }

  fs.mkdirSync(auditDir, { recursive: true });
  const destino = path.join(auditDir, 'impacto.md');
  const texto =
    renderImpactReport(relatorio) + (cobertura ? renderCoverageSection(cobertura) : '');
  fs.writeFileSync(destino, texto, 'utf8');
  console.log(texto);

  if (cobertura && !cobertura.ok) {
    log.warn(
      `cobertura do diff incompleta: ${cobertura.missing.length} arquivo(s) alterado(s) fora do mapa`,
    );
  }
  log.ok(`mapa gravado em ${path.relative(root, destino)} (${id})`);
}

/**
 * Onde o plano de testes mora — a **fonte única** (ADR 0001).
 *
 * Ordem: `spec/<ID>-<slug>/plano-de-teste.md` (versionado no repo do produto,
 * guide antes do código) e, se não existir, `.harness/audit/<ID>/plano-testes.md`
 * (compatibilidade com o fluxo antigo). A cópia em `.harness/audit/` nunca é
 * editável à mão quando a de `spec/` existe: duas verdades divergem em silêncio.
 */
function localizarPlano(root: string, auditDir: string, id: string): { arquivo: string; origem: 'spec' | 'audit' } | null {
  const dirSpec = harnessSpecDir(root);
  let candidatos: string[] = [];

  try {
    candidatos = fs
      .readdirSync(dirSpec, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name.startsWith(`${id}-`))
      .map((e) => path.join(dirSpec, e.name, 'plano-de-teste.md'));
  } catch {
    candidatos = [];
  }

  const doSpec = candidatos.find((p) => fs.existsSync(p));
  if (doSpec) return { arquivo: doSpec, origem: 'spec' };

  const doAudit = path.join(auditDir, 'plano-testes.md');
  if (fs.existsSync(doAudit)) return { arquivo: doAudit, origem: 'audit' };

  return null;
}

/**
 * O plano só se executa **depois da implementação** (decisão de 09/12/2026).
 *
 * O plano de teste é o roteiro da auditoria de algo que **já existe no código**.
 * Rodá-lo contra uma spec ainda não implementada produz duas saídas ruins: um
 * relatório de lacunas que não são lacunas, ou um PASS sobre código inexistente.
 *
 * Sinal de implementação, em ordem do mais barato ao mais caro:
 *   1. `resultado-ct.json` / `execucoes.log` — alguém já executou algo;
 *   2. diff com arquivos de produto (não-spec, não-teste) contra a base;
 *   3. tarefas da spec marcadas como feitas.
 */
export function detectarImplementacao(
  root: string,
  auditDir: string,
  repoPath: string,
  baseBranches: string[],
): { implementado: boolean; sinais: string[]; motivo: string } {
  const sinais: string[] = [];

  for (const arquivo of ['resultado-ct.json', 'execucoes.log']) {
    if (fs.existsSync(path.join(auditDir, arquivo))) sinais.push(`execução registrada (${arquivo})`);
  }

  if (sinais.length === 0) {
    const base = baseBranches[0];
    if (base) {
      try {
        const diff = execFileSync('git', ['diff', '--name-only', `${base}...HEAD`], {
          cwd: repoPath,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        const produto = diff
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l !== '' && !/\.(spec|test)\.(ts|js|tsx|vue)$/.test(l) && !/^spec\//.test(l));
        if (produto.length > 0) sinais.push(`diff contra ${base}: ${produto.length} arquivo(s) de produto`);
      } catch {
        // sem git ou sem base: não é sinal, é ausência de sinal
      }
    }
  }

  const implementado = sinais.length > 0;
  return {
    implementado,
    sinais,
    motivo: implementado
      ? sinais.join('; ')
      : 'sem execução registrada e sem diff de produto: a feature ainda não está no código',
  };
}

/** `--plan`: valida o plano do alvo (formato + caminho feliz/triste). */
function runPlan(
  id: string,
  root: string,
  auditDir: string,
  repoPath: string,
  auditCfg: AuditCfg,
  materialize = false,
  assumirSemImplementacao = false,
): void {
  const localizado = localizarPlano(root, auditDir, id);

  if (!localizado) {
    log.err(`plano ausente: nem spec/${id}-*/plano-de-teste.md nem ${path.relative(root, path.join(auditDir, 'plano-testes.md'))}`);
    log.info(`crie o plano em spec/${id}-*/plano-de-teste.md (ou \`.harness/audit/${id}/plano-testes.md\`) e preencha depois de implementar`);
    process.exitCode = 1;
    return;
  }

  const arquivo = localizado.arquivo;
  const texto = fs.readFileSync(arquivo, 'utf8');
  const plano = parseTestPlan(texto, auditCfg.plan.ctIdPattern);

  log.info(`plano: ${path.relative(root, arquivo)} (fonte: ${localizado.origem})`);
  for (const e of plano.errors) log.err(e);
  for (const w of plano.warnings) log.warn(w);
  console.log(summarizePlan(plano));

  // ── O plano se executa depois da implementação ──────────────────────────────
  // Sem código implementado, medir caminho triste é medir ficção. A checagem é
  // aviso + exit 1, não erro: quem está só preenchendo o plano pode usar
  // `--sem-implementacao` e assumir a decisão.
  const impl = detectarImplementacao(root, auditDir, repoPath, auditCfg.baseBranches ?? []);
  if (impl.implementado) {
    log.info(`implementação detectada: ${impl.motivo}`);
  } else if (assumirSemImplementacao) {
    log.warn(`sem implementação detectada (${impl.motivo}) — medindo o plano por decisão explícita`);
  } else {
    log.err(`plano não executado: ${impl.motivo}`);
    log.info('o plano de teste audita código que já existe. Depois de implementar, rode de novo (ou use --sem-implementacao).');
    process.exitCode = 1;
    return;
  }

  // ── Caminho feliz × triste (o sensor do ADR 0001) ────────────────────────────
  // As dispensas (`n/a caminho:<categoria>: <motivo>`) podem estar no plano OU
  // no laudo. Ler só o laudo fazia o `--plan` reprovar uma dispensa que o autor
  // já tinha declarado no próprio plano — e a única saída seria duplicar texto.
  const criteria = auditCfg.plan.criteriaFrom === 'spec' ? readCriteriaDeSpec(root, id) : [];
  const dispensas = [
    ...parseWaivers(texto),
    ...(fs.existsSync(path.join(auditDir, 'laudo.md'))
      ? parseWaivers(fs.readFileSync(path.join(auditDir, 'laudo.md'), 'utf8'))
      : []),
  ];
  const caminho = evaluatePathCoverage(plano, {
    requirePathCoverage: auditCfg.plan.requirePathCoverage,
    requiredSadPaths: auditCfg.plan.requiredSadPaths,
    criteria,
    waived: dispensas,
  });
  console.log(renderPathCoverage(caminho));

  // ── Cobertura de respostas do fluxo (regra 17 / responseFamilies) ────────────
  // O `--plan` também mede as OPÇÕES de resposta: família ativa quando o diff
  // toca QUALQUER arquivo do fluxo (detect em lista) — não só o conversor.
  const famResposta = auditCfg.plan.responseFamilies ?? {};
  const diffPlan: string[] = [];
  const repoNome = path.basename(repoPath);
  for (const base of auditCfg.baseBranches ?? ['develop']) {
    const files = listDiffFiles(repoPath, base);
    if (files.length > 0) {
      for (const f of files) diffPlan.push(repoNome + '/' + f.split('\\').join('/'));
      break;
    }
  }
  const coberturaResposta = evaluateResponseCoverage(plano, {
    families: famResposta,
    diff: diffPlan,
    waived: dispensas,
  });
  if (Object.keys(famResposta).length > 0 && diffPlan.length > 0) {
    if (coberturaResposta.activeFamilies.length > 0) {
      console.log(
        `── Cobertura de resposta (fluxo): famílias ativas ${coberturaResposta.activeFamilies.join(', ')} · ` +
          `${coberturaResposta.covered.length} classe(s) coberta(s)` +
          (coberturaResposta.gaps.length > 0 ? ` · ⛔ ${coberturaResposta.gaps.length} lacuna(s)` : ' · ok'),
      );
      for (const g of coberturaResposta.gaps) console.log(`  ✗ ${g.subject}: ${g.detail}`);
    } else {
      console.log('── Cobertura de resposta (fluxo): nenhuma família ativa no diff');
    }
  }

  // A cópia em `.harness/audit/` é derivada: gravar quando pedido evita que o
  // fluxo antigo (que lia só dali) fique sem plano.
  if (materialize && localizado.origem === 'spec') {
    const destino = path.join(auditDir, 'plano-testes.md');
    fs.mkdirSync(auditDir, { recursive: true });
    fs.writeFileSync(
      destino,
      `<!-- cópia gerada de ${path.relative(root, arquivo)} por \`ai verify audit ${id} --plan --materialize\`; edite a de spec/ -->\n${texto}`,
      'utf8',
    );
    log.ok(`cópia em ${path.relative(root, destino)}`);
  }

  if (plano.errors.length > 0 || caminho.gaps.length > 0 || coberturaResposta.gaps.length > 0) process.exitCode = 1;
}

/** Critérios (`CA-n`) do `requisito.md` da spec, com o texto (para negativos). */
function readCriteriaDeSpec(root: string, id: string): { id: string; texto: string }[] {
  const dirSpec = harnessSpecDir(root);

  try {
    const pasta = fs
      .readdirSync(dirSpec, { withFileTypes: true })
      .find((e) => e.isDirectory() && e.name.startsWith(`${id}-`));
    if (!pasta) return [];

    const requisito = path.join(dirSpec, pasta.name, 'requisito.md');
    if (!fs.existsSync(requisito)) return [];

    // `- **CA-1** — texto` até a linha seguinte que comece outro CA ou seção.
    const texto = fs.readFileSync(requisito, 'utf8');
    const encontrados: { id: string; texto: string }[] = [];

    for (const m of texto.matchAll(/^-?\s*\*?\*?((?:CA|AC)-?\d+)\*?\*?\s*[—–-]\s*(.+)$/gm)) {
      if (m[1] && m[2]) encontrados.push({ id: m[1], texto: m[2].trim() });
    }

    return encontrados;
  } catch {
    return [];
  }
}


/** `--run`: executa com orçamento por rodada. */
async function runBudget(
  id: string,
  root: string,
  repoPath: string,
  auditDir: string,
  opts: AuditFlags,
  auditCfg: AuditCfg,
): Promise<void> {
  const logPath = path.join(auditDir, auditCfg.budget.log);
  fs.mkdirSync(auditDir, { recursive: true });
  const atual = parseBudgetLog(fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '');
  const permitido = canRun(atual, auditCfg.budget.runsPerRound, { reauditoria: opts.reauditoria });

  if (!permitido.allowed) {
    log.err(permitido.reason);
    process.exitCode = 4;
    return;
  }
  if (!auditCfg.budget.command) {
    log.err('o alvo não declarou `audit.budget.command` em .harness/context.json');
    process.exitCode = 1;
    return;
  }

  // `{id}` / `<ID>` no comando: o alvo declara `HU=<ID> ./scripts/rodar-auditoria.sh <ID>`
  // e o harness substitui pelo id da demanda (mesmo princípio de `{ct}` em testCommands).
  const comandoBase = auditCfg.budget.command
    .replace(/\{id\}/g, id)
    .replace(/<ID>/g, id);
  const comando = opts.grep ? `${comandoBase} --grep "${opts.grep}"` : comandoBase;
  log.info(`execução ${permitido.used + 1}/${auditCfg.budget.runsPerRound}: ${comando}`);

  const inicio = new Date().toISOString();
  const res = await runShell(repoPath, comando, 1_500_000);
  const passed = /(\d+)\s+passed/.exec(res.output);
  const total = passed?.[1] ? Number(passed[1]) : 0;

  const gravado = recordRun(
    atual,
    { startedAt: inicio, filter: opts.grep ?? '', totalTests: total, exitCode: res.code },
    { reauditoria: opts.reauditoria },
  );
  fs.writeFileSync(logPath, serializeBudgetLog(gravado.log), 'utf8');

  console.log(res.output.split('\n').slice(-25).join('\n'));
  console.log(describeBudget(gravado.log, auditCfg.budget.runsPerRound));
  log.info(`demanda ${id} · ${gravado.counted ? 'execução contada' : 'execução NÃO contada (sem teste)'}`);

  // 2.1 auto-baseline: a execução falhou E o comando é de teste → compara a
  // saída com a worktree da base e grava o KB do que JÁ falha na base.
  // 0 crédito (é comparação de texto) e só grava o que a base também falha.
  if (res.code !== 0 && auditCfg.autoBaseline.enabled) {
    const repo = path.basename(repoPath);
    const declarado = auditCfg.repos?.[repo];
    const baselineCommand = declarado?.baselineTest ?? null;
    if (!baselineCommand) {
      log.info('  auto-baseline: repo sem `audit.repos.<repo>.baselineTest` — comparação com a base pulada');
    } else {
      const patterns = auditCfg.baseBranches ?? ['develop', 'feature/sprint-*'];
      const branchAtual = await git(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => 'HEAD');
      const relBase = await checkBaseBranches(repoPath, branchAtual, patterns, {}).catch(() => ({ closest: undefined }));
      const baseRef = opts.base ?? relBase.closest ?? patterns[0] ?? 'develop';
      const r = await runAutoBaseline({
        root,
        repoPath,
        repo,
        ferramenta: 'test',
        output: res.output,
        baselineCommand,
        baseRef,
        prova: provaPadrao(path.relative(root, auditDir)),
        expiraEm: expiraEmDias(auditCfg.autoBaseline.expiraDias),
        diffFiles: listDiffFiles(repoPath, baseRef),
        escopo: auditCfg.autoBaseline.escopo ?? baseRef,
        maxPerRun: auditCfg.autoBaseline.maxPerRun,
      });
      if (r.motivo) log.info(`  auto-baseline: ${r.motivo}`);
    }
  }

  if (res.code !== 0) process.exitCode = res.code;
}

/** Lê as capturas da pasta de evidência do alvo. */
function lerCapturas(dir: string): Capture[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && /\.(png|jpe?g|webp)$/i.test(e.name))
    .map((e) => classifyCapture(e.name, fs.statSync(path.join(dir, e.name)).size));
}

interface Artefatos {
  plano: ReturnType<typeof parseTestPlan> | null;
  capturas: Capture[];
  matrix: ReturnType<typeof evaluateMatrix>;
  laudoExistente: string;
}

/** Junta plano, capturas e inspeção — o que laudo, gate e matriz precisam. */
function coletarArtefatos(
  root: string,
  auditDir: string,
  auditCfg: AuditCfg,
  cfg: { e2e?: { evidenceDir?: string } },
  id?: string,
): Artefatos {
  // FONTE ÚNICA (ADR 0001): `spec/<ID>-<slug>/plano-de-teste.md` quando existe;
  // `.harness/audit/<ID>/plano-testes.md` é compatibilidade/cópia derivada.
  //
  // O bug que isto corrige: `--auditar` achava o plano em `spec/`, o gate
  // usava, mas o laudo e o pacote liam só `.harness/audit/` — saíam com
  // "plano ausente" enquanto o arquivo estava copiado ao lado.
  const localizado = id ? localizarPlano(root, auditDir, id) : null;
  const plano = localizado
    ? parseTestPlan(fs.readFileSync(localizado.arquivo, 'utf8'), auditCfg.plan.ctIdPattern)
    : null;

  // A pasta de capturas segue esta ordem: `e2e.evidenceDir` do alvo; senão
  // a pasta de evidência DENTRO da auditoria; senão `.harness/<visual.dir>`.
  // Já errei o caminho relativo aqui — por isso o fallback é explícito e o
  // teste do CLI confere que a captura é encontrada.
  // A pasta da AUDITORIA vem primeiro: é onde o `--auditar` grava as capturas
  // e o `inspecao.md` da demanda. `e2e.evidenceDir` é a pasta global de
  // capturas e só serve de fallback — usá-la como primeira fazia o gate ler
  // inspeção de outra demanda e acusar captura "não descrita".
  const candidatos = [
    path.join(auditDir, auditCfg.visual.dir),
    cfg.e2e?.evidenceDir ? path.resolve(root, cfg.e2e.evidenceDir) : null,
    path.join(root, '.harness', auditCfg.visual.dir),
  ].filter((p): p is string => p !== null);

  const dirEvid = candidatos.find((p) => fs.existsSync(p)) ?? candidatos[candidatos.length - 1] ?? root;
  const capturas = lerCapturas(dirEvid);
  const arquivoInspecao = path.join(dirEvid, auditCfg.visual.inspection.file);
  const inspecao = fs.existsSync(arquivoInspecao)
    ? parseInspection(fs.readFileSync(arquivoInspecao, 'utf8'), auditCfg.visual.inspection.minChars)
    : [];

  const uiCases = (plano?.cases ?? []).filter((c) => c.type === 'ui').map((c) => c.id);
  const matrix = evaluateMatrix(capturas, inspecao, {
    uiCases,
    themes: auditCfg.visual.themes,
    widths: auditCfg.visual.widths,
    minChars: auditCfg.visual.inspection.minChars,
  });

  const laudoArquivo = path.join(auditDir, 'laudo.md');
  const laudoExistente = fs.existsSync(laudoArquivo) ? fs.readFileSync(laudoArquivo, 'utf8') : '';

  return { plano, capturas, matrix, laudoExistente };
}

/** `--visual-matrix`: matriz de evidência + medição de pixel (quando ligada). */
function runVisualMatrix(id: string, root: string, auditDir: string, auditCfg: AuditCfg): void {
  const art = coletarArtefatos(root, auditDir, auditCfg, {}, id);
  const pixel = medirPixels(root, auditDir, auditCfg, art.capturas);

  // A medição complementa a matriz: largura REAL lida do PNG vale mesmo que o
  // nome do arquivo não repita "1366". Sem isso, o relatório da linha de
  // comando acusaria o que o portão já considera cumprido — duas verdades.
  const larguras = new Set(pixel.measured.filter((m) => m.status === 'ok').map((m) => m.width));
  const matriz = {
    ...art.matrix,
    gaps: art.matrix.gaps.filter((g) => {
      if (g.kind !== 'width-missing') return true;
      const alvo = Number((/(\d+)/.exec(g.subject) ?? [])[1]);
      if (!Number.isFinite(alvo)) return true;
      for (const l of larguras) if (typeof l === 'number' && Math.abs(l - alvo) <= 2) return false;
      return true;
    }),
  };

  console.log(renderMatrix(matriz));
  console.log(`\n${summarizeMatrix(matriz)}`);
  if (pixel.enabled) console.log(`\n${renderPixels(pixel)}`);

  log.info(`demanda ${id}`);
  if (matriz.gaps.length > 0 || pixel.gaps.length > 0) process.exitCode = 1;
}

/** Mede as capturas conforme `visual.pixels` (desligado = não faz nada). */
function medirPixels(
  root: string,
  auditDir: string,
  auditCfg: AuditCfg,
  capturas: Capture[],
): ReturnType<typeof evaluatePixels> {
  const cfg = auditCfg.visual.pixels;
  if (!cfg?.enabled) return evaluatePixels([], { ...DEFAULT_PIXEL_RULES, enabled: false });

  const dirEvid = pastaDeEvidencia(root, auditDir, auditCfg);
  const regras: PixelRules = {
    enabled: true,
    darkMaxLuminance: cfg.darkMaxLuminance,
    lightMinLuminance: cfg.lightMinLuminance,
    themeDeltaMin: cfg.themeDeltaMin,
    regions: cfg.regions ?? {},
  };

  const medidas = capturas.map((c) => measureImage(c.file, path.join(dirEvid, c.file), regras));
  return evaluatePixels(medidas, regras);
}

/** Pasta onde as capturas estão (mesma ordem de `coletarArtefatos`). */
function pastaDeEvidencia(root: string, auditDir: string, auditCfg: AuditCfg): string {
  const candidatos = [
    path.join(auditDir, auditCfg.visual.dir),
    path.join(root, '.harness', auditCfg.visual.dir),
  ];
  return candidatos.find((p) => fs.existsSync(p)) ?? candidatos[candidatos.length - 1] ?? root;
}

/**
 * Arquivos do diff para a cobertura de resposta (regra 17).
 *
 * Tenta cada base declarada em `audit.baseBranches` e retorna o primeiro diff
 * não-vazio — o mesmo princípio do `--impact` (base mais próxima). Sem diff
 * (repo ausente ou não-git), retorna `[]` e nenhuma família fica ativa.
 */
function resolverDiffDoGate(root: string, auditCfg: AuditCfg, opts: AuditFlags): string[] {
  const repoNames = opts.repo?.length ? opts.repo : Object.keys(auditCfg.repos ?? {});
  const bases = auditCfg.baseBranches ?? ['develop'];
  for (const repo of repoNames) {
    const repoPath = path.join(root, repo);
    if (!fs.existsSync(repoPath)) continue;
    for (const base of bases) {
      const files = listDiffFiles(repoPath, base);
      if (files.length > 0) return files.map((f) => `${repo}/${f.replace(/\\/g, '/')}`);
    }
  }
  return [];
}

/** `--laudo` e `--gate`: agregam o que foi medido e decidem. */
function runLaudoGate(
  id: string,
  root: string,
  auditDir: string,
  opts: AuditFlags,
  auditCfg: AuditCfg,
  titulo?: string,
  /** `so-resumo`: grava só o `resumo-card.md` (usado pelo `--pacote`); não toca no laudo nem exige o pacote. */
  modo: 'normal' | 'so-resumo' = 'normal',
): void {
  // Pacote exigido pelo alvo: com `--laudo`, monta antes de medir o portão (senão o próprio
  // laudo nasceria com a pendência "pacote ausente"); sem `--laudo`, só mede.
  const exigePacote = auditCfg.package.required && modo === 'normal';
  if (exigePacote && opts.laudo && estadoDoPacote(root, auditDir, id, auditCfg).state !== 'ok') {
    log.info('pacote de QA exigido pelo alvo: montando antes do portão (0 crédito)...');
    runPacote(id, root, auditDir, auditCfg, titulo, undefined, true);
  }

  const art = coletarArtefatos(root, auditDir, auditCfg, {}, id);

  // ── P2: resultado REAL por CT (nunca inferido do texto do laudo) ──────────
  const resultados = readCaseResults(auditDir, auditCfg.run?.resultsFile ?? 'resultado-ct.json');
  for (const w of resultados.warnings) log.warn(`resultado: ${w}`);

  const idsDoPlano = (art.plano?.cases ?? []).map((c) => c.id);
  const orfaos = orphanResults(idsDoPlano, resultados);
  for (const o of orfaos) log.warn(`resultado de "${o}" sem caso no plano (órfão)`);

  // ── P1: achados REAIS (arquivo + o que a medição produziu) ────────────────
  const achadosArquivo = readFindings(auditDir, auditCfg.run?.findingsFile ?? 'achados.json');
  for (const w of achadosArquivo.warnings) log.warn(`achados: ${w}`);

  // ── P3: o CARD é a fonte; critério sem CT no plano é pendência ────────────
  const card = readCard(auditDir, auditCfg.run?.cardFile ?? 'card.json');
  for (const w of card.warnings) log.warn(`card: ${w}`);
  const copiaDoCard = checkCardCoverage(art.plano, card);
  for (const g of copiaDoCard.gaps) log.warn(`card: ${g.detail}`);

  const pixel = medirPixels(root, auditDir, auditCfg, art.capturas);

  // Caminho feliz × triste: o sensor do ADR 0001 entra no portão como família
  // própria. Ele lê o plano que o `--plan` já validou (mesma fonte, sem
  // duplicar caminho de arquivo).
  const criteriosDaSpec = auditCfg.plan.criteriaFrom === 'spec' ? readCriteriaDeSpec(root, id) : [];
  // Dispensas do plano E do laudo, como no `--plan`: sem as duas fontes o
  // `--auditar` reprovava o que o `--plan` já tinha aceitado.
  // Seções manuais (`secoes/*.md`) são fonte das dispensas tanto quanto o laudo: o `--laudo`
  // regenera o laudo e não pode fazer dispensa sumir (Improvement 73700).
  const manuais = readManualSections(auditDir);
  // Com `secoes/`, o laudo antigo deixa de ser fonte: ele só repete as dispensas que o próprio `--laudo`
  // escreveu, e uma dispensa apagada da fonte nunca sumia (o laudo se perpetuava).
  const dispensasLaudo = (manuais.names.length > 0 ? parseWaivers(manuais.text) : parseWaivers(art.laudoExistente))
    .filter((w, i, todas) => todas.findIndex((o) => o.item === w.item) === i);
  const arquivoDoPlano = localizarPlano(root, auditDir, id);
  const dispensasDoPlano = arquivoDoPlano ? parseWaivers(fs.readFileSync(arquivoDoPlano.arquivo, 'utf8')) : [];

  const coberturaCaminho = evaluatePathCoverage(art.plano, {
    requirePathCoverage: auditCfg.plan.requirePathCoverage,
    requiredSadPaths: auditCfg.plan.requiredSadPaths,
    criteria: criteriosDaSpec,
    waived: [...dispensasDoPlano, ...dispensasLaudo],
  });

  // Cobertura de respostas do fluxo (regra 17 / responseFamilies): as OPÇÕES
  // de resposta que o portão de feliz/triste não mede. Ativa só quando o diff
  // toca o arquivo de `detect` de alguma família.
  const familiasResposta = auditCfg.plan.responseFamilies ?? {};
  const diffDoGate = resolverDiffDoGate(root, auditCfg, opts);
  const coberturaResposta = art.plano
    ? evaluateResponseCoverage(art.plano, {
        families: familiasResposta,
        diff: diffDoGate,
        waived: [...dispensasDoPlano, ...dispensasLaudo],
      })
    : { gaps: [] };

  const medição = findingsFromMeasurements({ pixelGaps: pixel.gaps, matrixGaps: art.matrix.gaps });
  const achados = mergeFindings(achadosArquivo.findings, medição);

  // Veredito de cada CT em passagem única: achados ligados ao caso (por menção
  // do id) + a nota do executor como cobertura indireta. Duas passagens
  // descartavam a nota do executor (v.notes vazio) e geravam "dívida" falso.
  const veredictosComAchado = buildCaseVerdicts(art.plano?.cases ?? [], resultados.byCase, achados);
  const decisaoBase = decideAudit(veredictosComAchado, achados, auditCfg.decide);

  const portao = evaluateGate({
    plan: art.plano,
    weakenedGaps: barraAfrouxada(root, auditDir, id, auditCfg, opts, art.plano?.cases.map((c) => c.id) ?? []),
    verdictGate: concordanciaDoVeredito(auditCfg, art.plano?.cases ?? [], resultados.byCase, achados, opts.laudo ? decisaoBase.decision : readLaudoDecision(art.laudoExistente)),
    reviewGaps: evaluateReview(latestAgentReportsDir(root, id), auditCfg.review),
    laudo: art.laudoExistente,
    matrix: art.matrix,
    reportedCases: idsDoPlano.filter((ct) => resultados.byCase.has(ct)),
    requiredSections: auditCfg.laudo.sections ?? [],
    executed: fs.existsSync(path.join(auditDir, auditCfg.budget.log)),
    uiCases: (art.plano?.cases ?? []).filter((c) => c.type === 'ui').map((c) => c.id),
    waived: dispensasLaudo,
    pixelGaps: pixel.gaps,
    cardGaps: copiaDoCard.gaps,
    impactRequired: auditCfg.impact.required,
    impactGenerated: fs.existsSync(path.join(auditDir, 'impacto.md')),
    packageGate: { required: exigePacote, ...estadoDoPacote(root, auditDir, id, auditCfg) },
    pathGaps: coberturaCaminho.gaps,
    responseGaps: coberturaResposta.gaps,
    measuredWidths: pixel.measured
      .filter((m) => m.status === 'ok' && typeof m.width === 'number')
      .map((m) => m.width as number),
  });


  // ORDEM IMPORTA: a decisão incorpora o portão. Laudo que diz "approved" com
  // 28 pendências abertas é o defeito que este projeto existe para impedir —
  // o veredito não pode passar por cima da verificação.
  const decisao = portao.ok
    ? decisaoBase
    : {
        decision: 'changes_required' as const,
        // O motivo do portão vem PRIMEIRO e substitui o da base: dizer
        // "todos os casos pass" ao lado de "changes_required" é contraditório.
        reason:
          `${portao.gaps.length} pendência(s) no portão` +
          (portao.gaps.length > 0 ? ` (primeira: ${portao.gaps[0]?.kind})` : ''),
      };

  if (opts.gate) {
    console.log(renderGate(portao));
    if (!portao.ok) process.exitCode = 1;
  }

  if (opts.laudo) {
    const entrada = {
      demandId: id,
      title: titulo,
      decision: decisao.decision,
      decisionReason: decisao.reason,
      plan: art.plano,
      veredictos: veredictosComAchado,
      findings: achados,
      gate: portao,
      matrix: art.matrix,
      acceptances: Object.fromEntries(
        [...resultados.byCase.values()].filter((e) => e.acceptance?.by).map((e) => [e.ct, `${e.acceptance?.by} em ${e.acceptance?.date}`]),
      ),
      // As seções que o alvo declarou: o laudo precisa TÊ-LAS todas, mesmo as
      // que o harness não mede (Consumo, Status por etapa). Sem isto, o alvo
      // reprovaria o próprio laudo que o harness gerou.
      sections: {
        ...manuais.bodies,
        __declaradas__: [
          ...(auditCfg.laudo.sections ?? []),
          ...manuais.names.filter((n) => !(auditCfg.laudo.sections ?? []).some((d) => d.replace(/^#+\s*/, '').trim() === n)),
        ],
      },
    };
    fs.mkdirSync(auditDir, { recursive: true });
    const destinoLaudo = path.join(auditDir, 'laudo.md');
    if (modo === 'so-resumo') {
      fs.writeFileSync(path.join(auditDir, 'resumo-card.md'), buildCardSummary(entrada), 'utf8');
      log.ok(`resumo para o card em ${path.relative(root, path.join(auditDir, 'resumo-card.md'))} (laudo existente preservado)`);
      return;
    }
    preservarLaudoManual(auditDir, destinoLaudo);
    fs.writeFileSync(destinoLaudo, buildAuditLaudo(entrada), 'utf8');
    fs.writeFileSync(path.join(auditDir, 'resumo-card.md'), buildCardSummary(entrada), 'utf8');
    log.ok(`laudo em ${path.relative(root, destinoLaudo)}`);
    log.info(`decisão: ${decisao.decision} (${decisao.reason})`);

    // O pacote copia o laudo: com o laudo recém-gravado, renova a cópia (0 crédito).
    if (exigePacote) runPacote(id, root, auditDir, auditCfg, titulo, undefined, true);
  }
}

/**
 * Laudo que o harness não escreveu (feito à mão ou por outra ferramenta) nunca é perdido em silêncio.
 *
 * Origem: na HU 70691 o `--autonomous` regenerou o `laudo.md` por cima do laudo da auditoria. Antes de
 * gravar, se o arquivo existe e não traz a marca do harness, a cópia vai para `laudo.manual.md` (uma só,
 * a primeira: regenerações seguintes não apagam o original humano).
 */
function preservarLaudoManual(auditDir: string, destinoLaudo: string): void {
  if (!fs.existsSync(destinoLaudo)) return;

  const atual = fs.readFileSync(destinoLaudo, 'utf8');
  if (atual.includes(MARCA_LAUDO_HARNESS)) return;

  const copia = path.join(auditDir, 'laudo.manual.md');
  if (fs.existsSync(copia)) return;

  fs.copyFileSync(destinoLaudo, copia);
  log.warn(`laudo existente não é do harness: cópia preservada em ${path.relative(path.dirname(auditDir), copia)}`);
}

/**
 * Barra afrouxada (`audit.weakened`): lê o diff de cada repo contra a base mais próxima
 * (árvore de trabalho incluída) e mede o que a demanda desligou.
 */
function barraAfrouxada(
  root: string,
  auditDir: string,
  id: string,
  auditCfg: AuditCfg,
  opts: AuditFlags,
  casosAtuais: string[],
): { subject: string; detail: string; fix?: string }[] {
  if (!auditCfg.weakened.enabled) return [];

  const repos = opts.repo?.length ? opts.repo : Object.keys(auditCfg.repos ?? {});
  const arquivos: DiffFile[] = [];
  for (const repo of repos) {
    const repoPath = path.isAbsolute(repo) ? repo : path.join(root, repo);
    if (!fs.existsSync(path.join(repoPath, '.git'))) continue;
    const { files } = diffAgainstNearestBase(repoPath, auditCfg.baseBranches ?? ['develop']);
    const nome = path.relative(root, repoPath) || path.basename(repoPath);
    arquivos.push(...files.map((f) => ({ ...f, path: `${nome}/${f.path}` })));
  }

  const ultima = readRounds(auditDir, id).rounds.at(-1);
  return evaluateWeakened({
    files: arquivos,
    policy: auditCfg.weakened,
    plan: ultima ? { previous: ultima.cases.map((c) => c.id), current: casosAtuais } : undefined,
  });
}

/** Decisão do laudo × veredito de 3 estados dos artefatos (`audit.decide.requireVerdictAgreement`). */
function concordanciaDoVeredito(
  auditCfg: AuditCfg,
  casos: { id: string }[],
  resultados: Map<string, { status: string }>,
  achados: { priority: string }[],
  decisao: ReturnType<typeof readLaudoDecision>,
): { required: boolean; agrees: boolean; detail: string } {
  if (!auditCfg.decide.requireVerdictAgreement) return { required: false, agrees: true, detail: '' };
  if (!decisao) return { required: true, agrees: false, detail: 'o laudo não declara a decisão (`approved`, `approved_with_restrictions` ou `changes_required`)' };

  const veredito = evaluateAuditVerdict({
    planCases: casos.map((c) => ({ ct: c.id, status: (resultados.get(c.id)?.status ?? null) as never })),
    findingPriorities: achados.map((a) => a.priority),
    blockedPriorities: auditCfg.decide.blockedPriorities,
    unverifiedBlocksApproval: auditCfg.decide.unverifiedBlocksApproval,
  });
  const concorda = verdictAgrees(decisao, veredito.state);

  return {
    required: true,
    agrees: concorda,
    detail: concorda
      ? ''
      : `laudo diz \`${decisao}\` (aceita ${VERDICT_AGREEMENT[decisao].join('/')}), artefatos dizem ${veredito.state}: ${veredito.reason}`,
  };
}

/**
 * PR(s) da branch da demanda, registrados por quem abriu o PR: `pull-request.json` na pasta da
 * auditoria, objeto ou array `{ repo, id, url, target? }`. Ausente = lista vazia (o card avisa).
 */
function lerPullRequests(auditDir: string): { repo: string; id: number | string; url: string; target?: string }[] {
  const arquivo = path.join(auditDir, 'pull-request.json');
  if (!fs.existsSync(arquivo)) return [];
  try {
    const bruto = JSON.parse(fs.readFileSync(arquivo, 'utf8')) as unknown;
    const lista = Array.isArray(bruto) ? bruto : [bruto];
    return lista.filter(
      (p): p is { repo: string; id: number | string; url: string; target?: string } =>
        typeof p === 'object' && p !== null && typeof (p as { url?: unknown }).url === 'string' && typeof (p as { repo?: unknown }).repo === 'string',
    );
  } catch {
    log.warn('pull-request.json inválido: o card sairá sem o link do PR');
    return [];
  }
}

/** Onde o pacote de QA mora e como se chama o HTML (uma conta só, para gerar e para medir). */
function destinosDoPacote(root: string, auditDir: string, id: string, auditCfg: AuditCfg): { dir: string; html: string } {
  const cfg = auditCfg.package;
  const dir = path.resolve(root, cfg.dir.replace(/\{audit\}/g, path.relative(root, auditDir)).replace(/\{id\}/g, id));

  return { dir, html: cfg.html.replace(/\{id\}/g, id) };
}

/** O pacote existe e está em dia com as evidências (resultado, achados, plano)? */
function estadoDoPacote(root: string, auditDir: string, id: string, auditCfg: AuditCfg): PackageState {
  const { dir, html } = destinosDoPacote(root, auditDir, id, auditCfg);
  const plano = localizarPlano(root, auditDir, id);
  const fontes = [
    path.join(auditDir, auditCfg.run?.resultsFile ?? 'resultado-ct.json'),
    path.join(auditDir, auditCfg.run?.findingsFile ?? 'achados.json'),
    ...(plano ? [plano.arquivo] : []),
  ];

  return evaluatePackageState(path.join(dir, html), fontes);
}

/**
 * `--auditar`: o ciclo completo em **um** comando, com o resultado em pacote.
 *
 * É o fluxo que o mantenedor pediu: rodar o plano de teste e receber a
 * auditoria inteira em `qa-harness/pacotes/<ID>/` — documentos, prints e
 * evidências, no molde do pacote de QA do time.
 *
 * Ordem (cada etapa alimenta a seguinte, e nenhuma chama modelo):
 *   1. `--plan`      valida o plano (exige implementação) e mede o caminho;
 *   2. `--run`       executa os specs com orçamento (se `budget.command` existe);
 *   3. `--visual-matrix`  matriz de evidência (tema/largura/inspeção/pixel);
 *   4. `--laudo`/`--gate` laudo + portão;
 *   5. `--pacote`    empacota tudo em `qa-harness/pacotes/<ID>/`.
 *
 * Sai com 1 quando o portão reprova: pacote bonito não substitui veredito.
 */
async function runAuditar(
  id: string,
  root: string,
  auditDir: string,
  repoPath: string,
  opts: AuditFlags,
  auditCfg: AuditCfg,
  titulo?: string,
): Promise<void> {
  log.info(`auditoria de ${id} em pacote: plano → execução → matriz → laudo → portão → pacote`);

  // ── 1. plano ───────────────────────────────────────────────────────────────
  const localizado = localizarPlano(root, auditDir, id);
  if (!localizado) {
    log.err(`plano ausente: nem spec/${id}-*/plano-de-teste.md nem .harness/audit/${id}/plano-testes.md`);
    log.info('crie com `ai spec new` e preencha depois da implementação');
    process.exitCode = 1;
    return;
  }

  const impl = detectarImplementacao(root, auditDir, repoPath, auditCfg.baseBranches ?? []);
  if (!impl.implementado && !opts.semImplementacao && auditCfg.plan.requireImplementation) {
    log.err(`auditoria não executada: ${impl.motivo}`);
    log.info('o plano audita código que já existe. Implemente, ou use --sem-implementacao.');
    process.exitCode = 1;
    return;
  }
  if (impl.implementado) log.info(`implementação detectada: ${impl.motivo}`);

  // O relatório do plano mostra a cobertura JÁ com as dispensas declaradas no
  // próprio plano — imprimir os gaps dispensados confundiria quem lê.
  const textoDoPlano = fs.readFileSync(localizado.arquivo, 'utf8');
  console.log(
    renderPathCoverage(
      evaluatePathCoverage(parseTestPlan(textoDoPlano, auditCfg.plan.ctIdPattern), {
        requirePathCoverage: auditCfg.plan.requirePathCoverage,
        requiredSadPaths: auditCfg.plan.requiredSadPaths,
        criteria: auditCfg.plan.criteriaFrom === 'spec' ? readCriteriaDeSpec(root, id) : [],
        waived: parseWaivers(textoDoPlano),
      }),
    ),
  );

  // ── 2. execução (só quando o alvo declarou o comando) ──────────────────────
  if (auditCfg.budget.command && !opts.skipTests) {
    await runBudget(id, root, repoPath, auditDir, opts, auditCfg);
  } else if (!auditCfg.budget.command) {
    log.warn('o alvo não declarou `audit.budget.command`: execução pulada (o laudo registra)');
  }

  // ── 3. matriz de evidência ────────────────────────────────────────────────
  const artefatos = coletarArtefatos(root, auditDir, auditCfg, {}, id);
  const pixel = medirPixels(root, auditDir, auditCfg, artefatos.capturas);
  console.log(renderMatrix(artefatos.matrix));
  console.log(summarizeMatrix(artefatos.matrix));

  // ── 4. laudo + portão ─────────────────────────────────────────────────────
  runLaudoGate(id, root, auditDir, { ...opts, laudo: true, gate: true }, auditCfg, titulo);
  const portaoOk = process.exitCode !== 1;

  // ── 4.1 rodada: registra, compara com a anterior e alimenta o pacote ──────
  const estadoRodadas = registrarRodada(id, root, auditDir, opts.reauditoria);
  const diff = diffRounds(estadoRodadas.rounds[estadoRodadas.rounds.length - 2], estadoRodadas.rounds.at(-1)!);
  const completude = completenessFor(estadoRodadas);

  console.log(`\n── Rodada ${estadoRodadas.rounds.at(-1)?.index ?? 1} · completude: ${completude.label}`);
  for (const c of diff.closed) console.log(`  ✅ fechada: ${c}`);
  for (const o of diff.opened) console.log(`  ⚠ nova: ${o}`);
  for (const r of diff.regressedCases) console.log(`  ❌ voltou a falhar: ${r}`);

  // ── 5. pacote (sempre: o pacote documenta, inclusive a reprovação) ────────
  // Custo medido desta demanda: spec/implementação vêm dos registros de
  // execução (.harness/tasks); a auditoria em si custa 0 crédito de modelo e
  // o que consumiu é execução + capturas.
  const raizDoWorkspace = root;
  const doSpecEImplementacao = readCostEntries(raizDoWorkspace, id);
  const fases = {
    spec: doSpecEImplementacao.filter((e) => ['spec', 'plan', 'review'].includes(e.stage)),
    implementacao: doSpecEImplementacao.filter((e) => ['code', 'qa', 'rework', 'simplify', 'sync', 'debug'].includes(e.stage)),
    auditoria: [],
  };
  writeAuditCost(auditDir, id, fases);

  // Cobertura de caminho para o README (mesma regra do --plan).
  const coberturaCaminho = evaluatePathCoverage(artefatos.plano, {
    requirePathCoverage: auditCfg.plan.requirePathCoverage,
    requiredSadPaths: auditCfg.plan.requiredSadPaths,
    criteria: auditCfg.plan.criteriaFrom === 'spec' ? readCriteriaDeSpec(root, id) : [],
    waived: [
      ...(localizado ? parseWaivers(fs.readFileSync(localizado.arquivo, 'utf8')) : []),
      ...(fs.existsSync(path.join(auditDir, 'laudo.md'))
        ? parseWaivers(fs.readFileSync(path.join(auditDir, 'laudo.md'), 'utf8'))
        : []),
    ],
  });

  const custo = summarizeCost(doSpecEImplementacao);
  runPacote(id, root, auditDir, auditCfg, titulo, repoPath, true, {
    round: estadoRodadas.rounds.at(-1)?.index ?? 1,
    roundsState: estadoRodadas,
    costLines: [
      `- custo medido (spec + implementação): ${custo.total.toFixed(2)} crédito(s)`,
      `- auditoria: 0 crédito de modelo (${artefatos.capturas.length} captura(s), execução por script)`,
      `- ${completude.label}`,
    ],
  });

  // ── 6. README da auditoria: o guia legível por qualquer pessoa ────────────
  // Gerado com os números reais da rodada; a parte "como testar à mão" vem do
  // template do alvo (conhecimento do time, não muda por demanda).
  const relatorioCaminho = path.join(auditDir, 'laudo.md');
  const decisao = fs.existsSync(relatorioCaminho)
    ? (/## Decisão:\s*`([^`]+)`/.exec(fs.readFileSync(relatorioCaminho, 'utf8'))?.[1] ?? 'pendente')
    : 'pendente';

  fs.writeFileSync(
    path.join(auditDir, 'README.md'),
    renderAuditReadme({
      id,
      title: titulo,
      auditDir,
      plan: artefatos.plano,
      pathCoverage: coberturaCaminho,
      matrix: artefatos.matrix,
      rounds: estadoRodadas,
      decision: decisao,
      gaps: estadoRodadas.rounds.at(-1)?.gaps ?? [],
      files: doSpecEImplementacao.length > 0 ? [] : [],
      cost: {
        total: custo.total,
        fases: Object.fromEntries(
          Object.entries(fases).map(([f, e]) => [f, { entradas: e.length, total: summarizeCost(e).total }]),
        ),
      },
      manual: manualTestingFromTemplate(root),
      branch: undefined,
    }),
    'utf8',
  );
  log.ok(`guia da auditoria em ${path.relative(root, path.join(auditDir, 'README.md'))}`);

  // ── 7. Campos de QA do card (formato do time) ─────────────────────────────
  // Gera os 3 campos do `preencher-subtask-qa.md` + a lista de anexos. O
  // harness NÃO publica: `--publicar-card` é explícito e ainda depende do MCP.
  const resultadosCt = readCaseResults(auditDir, auditCfg.run?.resultsFile ?? 'resultado-ct.json');
  const entradasCard = {
    id,
    title: titulo,
    plan: artefatos.plano,
    pathCoverage: coberturaCaminho,
    results: [...resultadosCt.byCase.entries()].map(([ct, r]) => ({
      id: ct,
      result: r.status,
      evidence: r.note,
    })),
    files: [],
    repos: [{ repo: path.basename(repoPath) }],
    captures: artefatos.capturas.map((c) => c.file),
    profiles: [],
    gaps: estadoRodadas.rounds.at(-1)?.gaps ?? [],
    dataNeeds: [],
    dependencies: [],
  };

  const dirCard = path.join(auditDir, 'card');
  fs.mkdirSync(dirCard, { recursive: true });
  fs.writeFileSync(path.join(dirCard, 'pre-requisitos.html'), renderPrerequisitos(entradasCard), 'utf8');
  fs.writeFileSync(path.join(dirCard, 'passos-teste.html'), renderSteps(entradasCard), 'utf8');
  fs.writeFileSync(path.join(dirCard, 'evidencias.html'), renderEvidencias(entradasCard), 'utf8');
  fs.writeFileSync(
    path.join(dirCard, 'payload-update.json'),
    JSON.stringify(renderCardPayload(entradasCard), null, 2),
    'utf8',
  );
  fs.writeFileSync(
    path.join(auditDir, 'pacote', 'documentos', 'comentario-card.md'),
    renderCardComment(entradasCard),
    'utf8',
  );
  log.ok(`campos do card em ${path.relative(root, dirCard)}/ (payload-update.json pronto)`);
  if (!opts.publicarCard) {
    log.info('não publicado: use `--publicar-card` com autorização (o harness não escreve no Azure sozinho)');
  }

  const destino = path.resolve(
    root,
    auditCfg.package.dir.replace(/\{audit\}/g, path.relative(root, auditDir)).replace(/\{id\}/g, id),
  );
  log.ok(`auditoria de ${id} em ${path.relative(root, destino)}`);
  if (!portaoOk) {
    log.warn('portão pendente: o pacote registra as pendências, não as esconde');
    process.exitCode = 1;
  }
  if (completude.complete) log.ok(`demanda ${id} 100% completa na rodada ${estadoRodadas.rounds.at(-1)?.index ?? 1}`);
}

/**
 * Registra a rodada corrente no estado da demanda e devolve o histórico.
 *
 * A rodada 2+ **exige motivo** (mesma regra do `RunBudget`): sem motivo, o
 * número não avança. "Rodar até passar" disfarçado de reauditoria é o que o
 * motivo impede — e ele fica escrito no `reauditoria.md`.
 */
function registrarRodada(id: string, root: string, auditDir: string, motivo?: string): RoundsState {
  const estado = readRounds(auditDir, id);
  const anterior = estado.rounds.at(-1);
  const numero = (anterior?.index ?? 0) + 1;

  const portao = fs.existsSync(path.join(auditDir, 'laudo.md'))
    ? fs.readFileSync(path.join(auditDir, 'laudo.md'), 'utf8')
    : '';
  const decisao = /## Decisão:\s*`([^`]+)`/.exec(portao)?.[1] ?? 'sem-laudo';

  // Pendências do portão: linhas `- [tipo] ...` do bloco de portão do laudo.
  const gaps = [...portao.matchAll(/^\s*-\s*\[[a-z-]+\]\s*(.+)$/gm)].map((m) => (m[1] ?? '').trim());

  const resultados = readCaseResults(auditDir, 'resultado-ct.json');
  const cases = [...resultados.byCase.entries()].map(([ct, r]) => ({ id: ct, result: r.status }));

  if (numero > 1 && (!motivo || motivo.trim().length < 3)) {
    log.warn(`rodada ${numero} sem --reauditoria "<motivo>": registrada como continuação da rodada ${anterior?.index}`);
  }

  const entrada: RoundEntry = {
    index: numero > 1 && !motivo ? (anterior?.index ?? 1) : numero,
    at: new Date().toISOString(),
    reason: motivo,
    decision: decisao,
    gaps,
    findings: [],
    cases,
  };

  // Rodada repetida (sem motivo) substitui a última em vez de duplicar.
  const repetida = entrada.index === anterior?.index;
  const rounds = repetida
    ? [...estado.rounds.slice(0, -1), entrada]
    : [...estado.rounds, entrada];

  const atualizado: RoundsState = { id, rounds };
  writeRounds(auditDir, atualizado);
  return atualizado;
}

/**
 * `--migrar-auditoria`: move a auditoria para o lugar único (ADR 0003).
 *
 * Junta as duas pastas que existiam:
 *   `.harness/audit/<ID>/*`      → fonte (plano, laudo, resultados, evidências)
 *   `qa-harness/pacotes/<ID>/*`  → entregável antigo
 * para `qa-harness/auditorias/<ID>/`, com o pacote em `pacote/`.
 *
 * SEGURANÇA: nunca apaga nada antes de copiar e conferir a contagem. A pasta
 * antiga recebe um `MIGRADO.md` apontando para o novo lugar; a remoção é
 * decisão do time (ou `--limpar-legado`, explícito).
 */
function runMigrarAuditoria(
  id: string,
  root: string,
  auditCfg: AuditCfg,
  limparLegado: boolean,
): void {
  const destino = path.resolve(root, auditCfg.auditDir.dir.replace(/\{id\}/g, id));
  const legado = path.join(root, '.harness', 'audit', id);
  const pacoteAntigo = path.join(root, 'qa-harness', 'pacotes', id);

  const origens = [legado, pacoteAntigo].filter((p) => fs.existsSync(p));
  if (origens.length === 0) {
    log.err(`nada para migrar: nem ${path.relative(root, legado)} nem ${path.relative(root, pacoteAntigo)} existem`);
    process.exitCode = 1;
    return;
  }

  const contar = (dir: string): number => {
    let total = 0;
    for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
      total += entrada.isDirectory() ? contar(path.join(dir, entrada.name)) : 1;
    }
    return total;
  };

  const antes = origens.reduce((acc, p) => acc + contar(p), 0);
  fs.mkdirSync(destino, { recursive: true });

  // 1. a fonte da auditoria vem primeiro (não sobrescreve o que o pacote trouxe)
  if (fs.existsSync(legado)) {
    fs.cpSync(legado, destino, { recursive: true, force: true });
    log.ok(`fonte copiada: ${path.relative(root, legado)} → ${path.relative(root, destino)}`);
  }

  // 2. o pacote antigo vai para `pacote/` (é o formato declarado agora)
  if (fs.existsSync(pacoteAntigo)) {
    const pacoteDestino = path.join(destino, 'pacote');
    fs.mkdirSync(pacoteDestino, { recursive: true });
    fs.cpSync(pacoteAntigo, pacoteDestino, { recursive: true, force: true });
    log.ok(`pacote copiado: ${path.relative(root, pacoteAntigo)} → ${path.relative(root, pacoteDestino)}`);
  }

  const depois = contar(destino);
  if (depois < antes) {
    log.err(`cópia incompleta: ${depois} arquivo(s) no destino, ${antes} na origem — NADA foi apagado`);
    process.exitCode = 1;
    return;
  }

  fs.writeFileSync(
    path.join(destino, 'MIGRACAO.md'),
    [
      `# Migração da auditoria ${id}`,
      '',
      `- destino: \`${path.relative(root, destino)}\``,
      `- origens: ${origens.map((p) => `\`${path.relative(root, p)}\``).join(', ')}`,
      `- arquivos conferidos: ${depois}`,
      `- data: ${new Date().toISOString()}`,
      '',
      'Esta pasta é a **fonte única** da auditoria. O pacote de QA está em `pacote/`.',
      '',
    ].join('\n'),
    'utf8',
  );

  // 3. marca o legado (não apaga por omissão)
  for (const origem of origens) {
    if (!limparLegado) {
      fs.writeFileSync(
        path.join(origem, 'MIGRADO.md'),
        `Movido para \`${path.relative(root, destino)}\`. Não edite aqui: esta pasta é legado.\n`,
        'utf8',
      );
    }
  }

  if (limparLegado) {
    for (const origem of origens) fs.rmSync(origem, { recursive: true, force: true });
    log.ok(`legado removido: ${origens.map((p) => path.relative(root, p)).join(', ')}`);
  } else {
    log.info(`legado preservado com MIGRADO.md — remova com --limpar-legado quando conferir`);
  }

  log.ok(`${id}: auditoria centralizada em ${path.relative(root, destino)} (${depois} arquivo(s))`);
}

/** `--pacote`: monta o pacote de QA (documentos, prints, HTML). Zero crédito. */
function runPacote(
  id: string,
  root: string,
  auditDir: string,
  auditCfg: AuditCfg,
  titulo?: string,
  repo?: string,
  forcado = false,
  extras: { round?: number; roundsState?: RoundsState; costLines?: string[] } = {},
): void {
  const art = coletarArtefatos(root, auditDir, auditCfg, {}, id);
  const localizado = localizarPlano(root, auditDir, id);
  const criterios = auditCfg.plan.criteriaFrom === 'spec' ? readCriteriaDeSpec(root, id) : [];

  // Mesma regra do `--plan`: pacote de QA é o resultado de auditar algo que já
  // foi implementado. Empacotar uma spec não implementada produz um dossiê de
  // capturas que não existem.
  // `repo` pode vir absoluto (de `--auditar`) ou relativo (de `--pacote`);
  // `path.join(root, absoluto)` duplicava o caminho e a detecção falhava.
  const repoAbs = repo ? (path.isAbsolute(repo) ? repo : path.join(root, repo)) : root;
  const impl = detectarImplementacao(root, auditDir, repoAbs, auditCfg.baseBranches ?? []);
  if (impl.implementado) {
    log.info(`implementação detectada: ${impl.motivo}`);
  } else if (forcado) {
    // Vem de `--auditar`: a decisão já foi tomada acima e o pacote documenta
    // o que existe, inclusive a ausência.
    log.warn(`sem implementação detectada (${impl.motivo}) — pacote gerado dentro de --auditar`);
  } else if (auditCfg.package.requireImplementation) {
    log.err(`pacote não gerado: ${impl.motivo}`);
    log.info('o pacote documenta uma auditoria de código que já existe.');
    process.exitCode = 1;
    return;
  } else {
    log.warn(`sem implementação detectada (${impl.motivo}) — gerando o pacote por configuração do alvo`);
  }

  const cobertura = evaluatePathCoverage(art.plano, {
    requirePathCoverage: auditCfg.plan.requirePathCoverage,
    requiredSadPaths: auditCfg.plan.requiredSadPaths,
    criteria: criterios,
    // Mesma fonte do `--plan`: sem isto o pacote imprimia como lacuna o que o
    // próprio plano já havia dispensado com motivo.
    waived: [
      ...(localizado ? parseWaivers(fs.readFileSync(localizado.arquivo, 'utf8')) : []),
      ...parseWaivers(art.laudoExistente),
    ],
  });

  const cfg = auditCfg.package;
  // `{audit}` é a pasta da auditoria (um lugar só); `{id}` continua aceito
  // para o alvo que preferir um caminho fixo.
  const { dir, html } = destinosDoPacote(root, auditDir, id, auditCfg);

  // O rascunho do comentário do card vem do `resumo-card.md`, que só o `--laudo` gravava.
  // Auditoria com laudo escrito à mão ficava sem ele. Gera só o resumo, sem tocar no laudo.
  if (!fs.existsSync(path.join(auditDir, 'resumo-card.md')) && fs.existsSync(path.join(auditDir, 'laudo.md'))) {
    runLaudoGate(id, root, auditDir, { laudo: true } as AuditFlags, auditCfg, titulo, 'so-resumo');
  }

  const resultado = buildQaPackage({
    id,
    title: titulo,
    root,
    auditDir,
    layout: {
      dir,
      prints: path.join(dir, cfg.prints),
      documents: path.join(dir, cfg.documents),
      html: path.join(dir, html),
      readme: path.join(dir, 'LEIA-ME.md'),
    },
    evidenceDir: pastaDeEvidencia(root, auditDir, auditCfg),
    plan: art.plano,
    planFile: localizado?.arquivo ?? null,
    pathCoverage: cobertura,
    matrix: art.matrix,
    embedImages: cfg.embedImages,
    readme: cfg.readme,
    round: extras.round,
    roundsState: extras.roundsState,
    costLines: extras.costLines,
  });

  console.log(renderPathCoverage(cobertura));
  log.ok(`pacote em ${path.relative(root, resultado.dir)}`);
  log.info(
    `${resultado.prints.length} print(s) · ${resultado.documents.length} documento(s) · HTML ${path.basename(resultado.html)}`,
  );
  for (const m of resultado.missing) log.warn(`sem documento: ${m}`);

  // O pacote é derivado do laudo: se o laudo não existe, o pacote mostra o que
  // falta em vez de "passar". Saída 1 só quando o plano não foi medido — isso é
  // defeito, não pendência de conteúdo.
  if (!art.plano) {
    log.err('plano ausente: o pacote saiu sem resultado por caso');
    process.exitCode = 1;
  } else if (cobertura.gaps.length > 0) {
    log.warn(`${cobertura.gaps.length} lacuna(s) de caminho: o pacote registra, o portão reprova`);
  }
}

/** `--state`: grava o estado da demanda, usando o template do alvo quando houver. */
/**
 * Lê o veredito do laudo da demanda, se existir.
 *
 * O laudo é a fonte do veredito (é o que o humano lê). Sem ele, `runState`
 * calcularia das regras — e nunca deve inventar `pendente`, que não é decisão.
 */
function lerDecisaoDoLaudo(auditDir: string): StateDecision | null {
  const arquivo = path.join(auditDir, 'laudo.md');
  if (!fs.existsSync(arquivo)) return null;
  const texto = fs.readFileSync(arquivo, 'utf8');
  // Procura a decisão na seção `## Decisão` (o laudo do IN tem essa seção).
  const secao = /##\s*Decis[aã]o\s*\n([\s\S]{0,1200})/i.exec(texto)?.[1] ?? texto.slice(0, 4000);
  for (const d of ['approved_with_restrictions', 'changes_required', 'approved'] as const) {
    if (new RegExp(`\b${d}\b`).test(secao)) return d;
  }
  return null;
}

/**
 * Quantas capturas foram inspecionadas de fato.
 *
 * Lê a matriz de evidência (`evidencias/inspecao.md` × arquivos) pela mesma
 * regra do `--visual-matrix`. Devolve 0 quando não há como medir — e 0 é
 * honesto, porque significa "nada inspecionado", não "35 por omissão".
 */
function contarCapturasInspecionadas(auditDir: string, auditCfg: AuditCfg): number {
  const dirEvid = path.join(auditDir, auditCfg.visual?.dir ?? 'evidencias');
  if (!fs.existsSync(dirEvid)) return 0;
  const inspecao = path.join(dirEvid, auditCfg.visual?.inspection?.file ?? 'inspecao.md');
  if (!fs.existsSync(inspecao)) return 0;
  const descritas = new Set(
    fs
      .readFileSync(inspecao, 'utf8')
      .split('\n')
      .map((l) => /^[-*]\s*([^\s:]+\.(?:png|jpe?g|webp))|^\|\s*`([^`]+\.(?:png|jpe?g|webp))`/i.exec(l))
      .filter((m): m is RegExpExecArray => Boolean(m))
      .map((m) => (m[1] ?? m[2] ?? '').toLowerCase())
      .filter((f) => f.length > 0),
  );
  return fs
    .readdirSync(dirEvid)
    .filter((f) => /\.(png|jpe?g|webp)$/i.test(f) && descritas.has(f.toLowerCase())).length;
}

function runState(id: string, root: string, auditCfg: AuditCfg, titulo?: string, auditDir?: string): void {
  const stateDir = path.resolve(root, auditCfg.state.dir);

  // Template do alvo deixa o arquivo com as seções do time (Decisões, Pendências,
  // Última execução) em vez de um cabeçalho vazio. Os placeholders do template
  // (`<ID>`, `<título>`) são preenchidos: template que vira arquivo com
  // `<placeholder>` é pior que arquivo vazio.
  let template = '';
  const caminhoTemplate = auditCfg.state.template
    ? path.resolve(root, auditCfg.state.template)
    : path.join(root, '.harness', 'templates', 'state.md');
  if (fs.existsSync(caminhoTemplate)) {
    template = fs
      .readFileSync(caminhoTemplate, 'utf8')
      .replace(/\{id\}/g, id)
      .replace(/<ID>/g, id)
      .replace(/<título[^>]*>/g, (titulo ?? 'demanda').trim())
      // Template serve de ESTRUTURA, não de conteúdo: linha com placeholder de
      // exemplo (`<...>`) é removida — sobra o cabeçalho de cada seção para a
      // pessoa (ou o agente) preencher com o que é verdade.
      .split('\n')
      .filter((l) => !/^>/.test(l) && !/<[^>]+>/.test(l) && !/^<!--/.test(l))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n');
  }

  const { state, existed } = loadState(stateDir, id, template);
  const comTitulo = !existed && titulo ? { ...state, title: `${id} — ${titulo}` } : state;

  // A decisão vem de ARTEFATO, nunca de constante. O `--state` gravava
  // `pendente · 0/0 capturas` mesmo num laudo `changes_required` com 35
  // capturas (auditoria do 61321) — e o `59076.md` ficou contaminado assim.
  const dirDemanda = auditDir ?? path.resolve(root, 'qa-harness', 'auditorias', id);
  const resultados = readCaseResults(dirDemanda, auditCfg.run?.resultsFile ?? 'resultado-ct.json');
  const casos = [...resultados.byCase.values()].map((c) => ({ ct: c.ct, status: c.status }));

  const derivada = deriveStateDecision({
    cases: casos,
    laudoDecision: lerDecisaoDoLaudo(dirDemanda),
    inspectedCaptures: contarCapturasInspecionadas(dirDemanda, auditCfg),
    blockedPriorities: auditCfg.decide?.blockedPriorities,
    unverifiedBlocksApproval: auditCfg.decide?.unverifiedBlocksApproval,
  });

  if (!derivada.hasEvidence) {
    log.warn(`estado sem veredito: ${derivada.missing.join('; ')}`);
  }

  const linhas = buildStateLines({
    demandId: id,
    decision: derivada.decision,
    decisionReason: derivada.reason,
    plan: null,
    veredictos: [],
    findings: [],
    gate: { ok: derivada.hasEvidence, gaps: [], waived: [], summary: derivada.reason },
    matrix: {
      totalCaptures: derivada.inspectedCaptures,
      inspected: derivada.inspectedCaptures,
      gaps: [],
      warnings: [],
      attributions: [],
    },
  });

  // `--state` repetido não pode empilhar linha contraditória: substitui a
  // seção `Auditorias` em vez de acrescentar histórico enganoso ao lado.
  const anterior = readSection(comTitulo, 'Auditorias').split('\n').filter((l) => l.trim());
  const atualizado = replaceSection(comTitulo, 'Auditorias', [...anterior, ...linhas]);
  const destino = saveState(stateDir, id, atualizado);
  log.ok(`estado ${existed ? 'atualizado' : 'criado'}: ${path.relative(root, destino)}`);
}









/**
 * `ai verify audit <ID> --agentes` — o fan-out multi-perspectiva da auditoria.
 *
 * DEFEITO QUE ORIGINOU (US 70691, 16/12/2026): os 4 especialistas rodavam via
 * `kiro-cli chat --agent ...` em `shell`, sem modelo próprio e sem metering.
 * Aqui eles rodam pelo `Orchestrator.runFanOut` do harness: cada persona no seu
 * modelo (`agents.byStage.audit.specialists[]`), em paralelo, e cada saída vira
 * `<persona>.md` em `qa-harness/laudos/<ID>-agentes-<data>/`.
 *
 * O fan-out NÃO substitui o ciclo determinístico (`--auditar`); é o julgamento
 * multi-perspectiva anexo. Falha de um especialista não derruba os demais.
 */
async function runAgentes(
  id: string,
  root: string,
  repoPath: string,
  opts: AuditFlags,
  _auditCfg: AuditCfg,
): Promise<void> {
  const local = LocalContextLoader.load(process.cwd());
  const stageCfg = STAGE_CONFIG.audit;
  const env = loadEnv(root);
  const fromContext = localProvider(local);
  const provider = createProvider(env, {
    fromLocalContext: fromContext && fromContext !== 'auto' ? fromContext : undefined,
  });
  const assembler = new ContextAssembler({ local });
  const memory = new ExecutionMemory(root);
  const registry = McpRegistry.load({ cwd: root, localServers: local.config.mcpServers });
  const mcp = new McpManager(registry);

  const allocSpecialists = resolveStageSpecialists('audit', local.config, undefined);
  const specialists = buildAuditSpecialists(
    stageCfg.specialists ?? [],
    allocSpecialists,
    (agentPath) => assembler.buildSpecialistPrompt(agentPath),
    assembler.getCorePrompt(),
  );
  const dir = agentReportsDir(root, id);
  const timeoutMs = opts.timeoutMs ? Number(opts.timeoutMs) : 900000;
  const inicio = new Date().toISOString();

  log.info(`auditoria ${id}: fan-out de ${specialists.length} especialista(s) — ${path.relative(root, dir)}`);
  if (specialists.length === 0) {
    log.err('nenhum especialista declarado em STAGE_CONFIG.audit.specialists');
    process.exitCode = 1;
    return;
  }

  const task = createExecutionRecord(`audit-${id}`, `auditoria ${id}`);
  const systemPrompt = assembler.buildSystemPrompt('audit', task, {
    hasTools: true,
    objective: `auditoria da demanda ${id} ${repoPath}`,
  });
  const runOpts = {
    provider,
    systemPrompt,
    userTask: `Auditoria da demanda ${id}. Repo: ${repoPath}. Responda em pt-BR com achados Crítico/Importante/Sugestão e arquivo:linha. ${FINDINGS_BLOCK_INSTRUCTION}`,
    persona: 'audit',
    stage: 'audit' as const,
    taskMemory: memory,
    task,
    mcp,
    registry,
    enableTools: true,
  };

  const orch = new Orchestrator();
  const t0 = Date.now();
  // `runSpecialists` roda os 4 em paralelo (teto `HARNESS_FANOUT_MAX`), com o
  // modelo próprio de cada persona e falha isolada (timeout/erro não derruba).
  const brutos = await Promise.race([
    orch.runSpecialists(runOpts, specialists, false),
    new Promise<never>((_, rej) =>
      setTimeout(() => rej(new Error(`timeout de ${timeoutMs}ms`)), timeoutMs).unref?.(),
    ),
  ]);
  const outcomes = brutos.map((b) => ({
    persona: b.persona,
    model: b.model,
    status: b.error ? ('erro' as const) : ('ok' as const),
    texto: b.error ? `Erro no especialista: ${b.error}` : (b.result?.finalText ?? ''),
    duracaoMs: Date.now() - t0,
  }));
  const escritos = writeAgentReports(dir, id, outcomes);
  const fin = new Date().toISOString();
  appendAuditWindow(root, { etapa: 'audit', persona: 'audit', inicio, fim: fin });

  const oks = outcomes.filter((o) => o.status === 'ok').length;
  log.ok(`auditoria ${id}: ${oks}/${outcomes.length} especialista(s) ok · ${escritos.length} relatório(s) em ${path.relative(root, dir)}`);
  for (const o of outcomes.filter((x) => x.status === 'erro')) {
    log.warn(`${o.persona}: erro — ${o.texto}`);
  }
  if (oks === 0) process.exitCode = 1;
}

/**
 * `ai verify audit <ID> --autonomous` — o ciclo autônomo de auditoria.
 *
 * Lê os artefatos (plano, resultado-ct, bugs, laudo, impacto), deriva o
 * veredito de 3 estados + a próxima ação, e registra o estado da autonomia.
 * NÃO executa teste (isso é do runner do alvo: `audit.budget.command`) — mas
 * diz EXATAMENTE o que falta e o que está bloqueado, em vez de devolver
 * "continue" para o usuário (missão §2, §4.1, §6).
 *
 * Exit: 0 quando APROVADA; 1 quando REPROVADA/PENDENTE (o ciclo não terminou).
 */
async function runAutonomous(
  id: string,
  root: string,
  auditDir: string,
  repoPath: string,
  opts: AuditFlags,
  auditCfg: AuditCfg,
): Promise<void> {
  const cfgCardDummy = {} as { e2e?: { evidenceDir?: string } };
  const localConfig = LocalContextLoader.load(root).config as { mcpServers?: Record<string, unknown> };

  // 1. Plano → casos obrigatórios (o universo).
  const localizado = localizarPlano(root, auditDir, id);
  const plano = localizado
    ? parseTestPlan(fs.readFileSync(localizado.arquivo, 'utf8'), auditCfg.plan.ctIdPattern)
    : null;

  // 1.0 `--retest BUG-xxx`: marca o bug como AGUARDANDO RETESTE ANTES de
  // executar (senão o CtRunner não sabe que aquele CT precisa re-rodar).
  if (opts.retest && opts.retest.length > 0) {
    let l = readBugLedger(auditDir, id);
    for (const bugId of opts.retest) {
      const alvo = bugId === 'all' ? l.bugs.map((b) => b.id) : [bugId];
      for (const bId of alvo) {
        if (l.bugs.some((b) => b.id === bId && !['reteste-passou', 'descartado'].includes(b.status))) {
          l = markAwaitingRetest(l, bId);
          log.info(`bug ${bId}: marcado como aguardando reteste`);
        }
      }
    }
    writeBugLedger(auditDir, l);
  }

  // 1.1 Execução autônoma: CT obrigatório sem resultado vira `run` aqui.
  // Usa o que o ALVO declara (`audit.ctTests` / `audit.testCommands` /
  // `audit.repos.<repo>.test`). Sem comando declarado => inconclusivo honesto.
  if (plano && plano.cases.length > 0 && !opts.skipTests) {
    const declaracao: RunnerDeclaration = {
      ctTests: (auditCfg as unknown as { ctTests?: RunnerDeclaration['ctTests'] }).ctTests,
      testCommands: (auditCfg as unknown as { testCommands?: RunnerDeclaration['testCommands'] }).testCommands,
      repos: auditCfg.repos,
      defaultRepo: path.basename(repoPath),
    };
    const resultadosAtuais = readCaseResults(auditDir, auditCfg.run?.resultsFile ?? 'resultado-ct.json');
    const jaExecutados = new Set(resultadosAtuais.byCase.keys());
    // CTs a executar: os sem resultado + os de bugs em RETESTE (re-executa e
    // substitui o resultado, para o sync fechar/reabrir com evidência).
    const ctsDeReteste = new Set(
      readBugLedger(auditDir, id)
        .bugs.filter((b) => b.status === 'aguardando-reteste' && b.ct)
        .map((b) => b.ct as string),
    );
    const pendentes = plano.cases.filter((c) => !jaExecutados.has(c.id) || ctsDeReteste.has(c.id));
    if (pendentes.length > 0) {
      log.info(`executando ${pendentes.length} CT(s) (sem resultado ou em reteste; por CT, comando do alvo)...`);
      const entradas: { ct: string; status: string; evidence?: string; note?: string }[] = [];
      for (const c of pendentes) {
        const r = runCt(
          { id: c.id, title: (c as { title?: string }).title, module: (c as { module?: string }).module },
          declaracao,
          { cwd: root, baseDir: root },
        );
        entradas.push({ ct: r.ct, status: r.status, evidence: r.evidence, note: r.note });
        const icone = r.status === 'pass' ? '✅' : r.status === 'fail' ? '❌' : '⏭️';
        log.info(`  ${icone} ${c.id}: ${r.status}${r.note ? ` (${r.note.slice(0, 60)})` : ''}`);
      }
      // Preserva os já existentes EXCETO os retestados (substitui).
      const reexecutados = new Set(entradas.map((e) => e.ct));
      const existentes = [...jaExecutados]
        .filter((ct) => !reexecutados.has(ct))
        .map((ct) => {
          const e = resultFor(ct, resultadosAtuais);
          return { ct: e.ct, status: e.status, evidence: e.evidence, note: e.note };
        });
      writeCaseResults(
        auditDir,
        [...existentes, ...entradas] as Parameters<typeof writeCaseResults>[1],
        auditCfg.run?.resultsFile ?? 'resultado-ct.json',
      );
    }
  }

  // 2. Resultado por CT (nunca presumido: ausência = não executado).
  const resultados = readCaseResults(auditDir, auditCfg.run?.resultsFile ?? 'resultado-ct.json');
  const cases = (plano?.cases ?? []).map((c) => {
    const executado = resultados.byCase.has(c.id);
    const r = resultFor(c.id, resultados);
    return {
      ct: c.id,
      status: executado ? (r.status as 'pass' | 'fail' | 'inconclusivo' | 'bloqueado-por-dado') : null,
      requirement: c.requirements?.[0],
      requirements: c.requirements ?? [],
    };
  });
  const requirements = [...new Set((plano?.cases ?? []).flatMap((c) => c.requirements ?? []))];

  // 3. Achados (prioridade) → bloqueio.
  const achados = readFindings(auditDir, auditCfg.run?.findingsFile ?? 'achados.json');
  const findingPriorities = achados.findings.map((f) => f.priority);

  // 4. Liga resultados ao ledger de bugs: `fail` novo vira bug COM a fila da
  // task filha do card (rótulo de papel: `[Backend]` → `Backend`); bug em
  // `aguardando-reteste` cujo CT agora passou (com evidência) fecha via
  // RETESTE; se ainda falha, reabre. Elo `fail → bug → fila → reteste` (§4.8/4.9).
  const specPathParaFila = findSpecPath(root, id);
  const specDirParaFila = specPathParaFila ? path.dirname(path.join(root, specPathParaFila)) : null;
  // `readKiroSpec` só lê `requirements.md`; a spec do harness é `requisito.md`.
  // Sem o guard, um alvo com spec do harness derrubava o `--autonomous` (ENOENT).
  const specParaFila =
    specDirParaFila && existsSync(path.join(specDirParaFila, 'requirements.md'))
      ? readKiroSpec(specDirParaFila)
      : null;
  const papeis = (specParaFila?.header.childCards ?? []).map((c) => c.role).filter(Boolean);
  const queueFor = (ct: string): string | undefined => {
    const caso = plano?.cases.find((c) => c.id === ct) as { module?: string; type?: string } | undefined;
    const texto = `${caso?.module ?? ''} ${caso?.type ?? ''}`.toLowerCase();
    for (const papel of papeis) {
      if (texto.includes(papel.toLowerCase())) return papel;
    }
    if (papeis.length === 1) return papeis[0];
    return undefined;
  };

  const ledgerAntes = readBugLedger(auditDir, id);
  const syncBugs = syncBugsWithResults(
    ledgerAntes,
    cases.map((c) => ({
      ct: c.ct,
      status: c.status,
      evidence: resultFor(c.ct, resultados).evidence,
      note: resultFor(c.ct, resultados).note,
    })),
    { queueFor },
  );
  for (const ch of syncBugs.changes) log.info(`bug ${ch.bug} (${ch.ct}): ${ch.transition}`);
  const bugs = syncBugs.ledger;
  writeBugLedger(auditDir, bugs);

  // 4.1 Lição-candidata automática: bug que fechou por reteste é um defeito
  // que já foi corrigido — vira lição `incompleta` (sem prevenção) e entra na
  // fila do `ai ops lessons improve` para virar check. 0 crédito.
  // Só cria se não existir lição com a mesma causa (o `capture` deduplica).
  for (const ch of syncBugs.changes) {
    if (!/reteste-passou/i.test(ch.transition)) continue;
    const bug = bugs.bugs.find((b) => b.id === ch.bug);
    if (!bug || bug.origin === 'ambiente' || bug.origin === 'dado') continue;
    try {
      const store = new LessonStore(root);
      const r = store.capture({
        sintoma: bug.title,
        causaRaiz: bug.rootCause ?? bug.title,
        origem: `${id}/${bug.id}`,
        arquivos: bug.where ? [bug.where] : [],
        tags: ['bug', 'reteste-passou'],
      });
      log.info(`  lição candidata: ${r.id}${r.repetida ? ' (ocorrência++)' : ''} — corrija a causa e rode \`ai ops lessons improve\``);
    } catch (err) {
      log.warn(`  lição candidata falhou (${bug.id}): ${(err as Error).message}`);
    }
  }

  // 5. Veredito de 3 estados + próxima ação (derivados de artefato).
  const avaliar = () =>
    evaluateAutonomous({
      id,
      auditDir,
      cases,
      requirements,
      findingPriorities,
      blockedPriorities: auditCfg.decide.blockedPriorities,
      unverifiedBlocksApproval: auditCfg.decide.unverifiedBlocksApproval,
      packageRequired: auditCfg.package.required,
      packageFresh: estadoDoPacote(root, auditDir, id, auditCfg).state === 'ok',
    });
  let snap = avaliar();

  // 5.0 Ação `package`: o alvo exige o pacote de QA e ele falta ou está velho. Monta (0 crédito).
  if (snap.decision.action === 'package') {
    log.info('montando o pacote de QA exigido pelo alvo (0 crédito)...');
    runPacote(id, root, auditDir, auditCfg, undefined, undefined, true);
    snap = avaliar();
  }

  // 5.1 Ação `laudo`: gera o laudo (veredito de 3 estados + matriz + bugs) a
  // partir dos artefatos e reavalia — o `--autonomous` não fica só apontando
  // "laudo pendente"; ele faz o que a próxima ação manda quando o harness tem
  // como (0 crédito). A ação `publish` continua exigindo autorização.
  if (snap.decision.action === 'laudo' || snap.decision.action === 'gate') {
    // `laudo` e `gate` regeneram o laudo: ele carrega a decisão do portão.
    // Sem isto, uma correção na causa (ex.: waiver no plano) nunca saía de
    // `gate` na mesma execução — o `--autonomous` ficaria apontando para sempre.
    log.info(
      snap.decision.action === 'laudo'
        ? 'gerando o laudo a partir do veredito (0 crédito)...'
        : 'reavaliando o portão (gera o laudo com a decisão do portão)...',
    );
    runLaudoGate(id, root, auditDir, { ...opts, laudo: true, gate: false }, auditCfg);
    snap = avaliar();
  }

  console.log(renderAutonomous(snap));

  // 6. Persiste o estado da autonomia (rodada/histórico).
  const autonomyPath = path.join(auditDir, 'autonomy.json');
  const estado = snap.decision.action === 'done' ? snap : snap;
  fs.mkdirSync(auditDir, { recursive: true });
  const historico = fs.existsSync(autonomyPath)
    ? ((JSON.parse(fs.readFileSync(autonomyPath, 'utf8')) as { history?: unknown[] }).history ?? [])
    : [];
  fs.writeFileSync(
    autonomyPath,
    JSON.stringify(
      {
        id,
        // A rodada avanca quando a acao executou algo (nao `done`): e o que
        // faz o teto `maxRounds` valer (round nunca subia = loop infinito).
        round: snap.decision.action === 'done' ? snap.round : snap.round + 1,
        history: [...historico, { round: snap.round, action: snap.decision.action, at: new Date().toISOString() }],
        ...(snap.decision.stop ? { stop: snap.decision.stop } : {}),
        updatedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
    'utf8',
  );

  // 6.1 Campos de QA do card (missão §10.2): gera os 3 HTML + payload +
  // comentário a partir dos artefatos (plano, resultado-ct, cobertura), mesmo
  // que o estado não seja APROVADA — o QA precisa das informações reais. 0 crédito.
  const artCard = coletarArtefatos(root, auditDir, auditCfg, cfgCardDummy, id);
  const resultadosCard = readCaseResults(auditDir, auditCfg.run?.resultsFile ?? 'resultado-ct.json');
  const coberturaCard = evaluatePathCoverage(artCard.plano, {
    requirePathCoverage: auditCfg.plan.requirePathCoverage,
    requiredSadPaths: auditCfg.plan.requiredSadPaths,
    criteria: auditCfg.plan.criteriaFrom === 'spec' ? readCriteriaDeSpec(root, id) : [],
    waived: [],
  });
  const entradasCardAuto = {
    id,
    title: undefined,
    plan: artCard.plano,
    pathCoverage: coberturaCard,
    results: [...resultadosCard.byCase.entries()].map(([ct, r]) => ({
      id: ct,
      result: r.status,
      evidence: r.evidence,
    })),
    files: [],
    repos: [{ repo: path.basename(repoPath) }],
    captures: artCard.capturas.map((c) => c.file),
    profiles: [],
    gaps: snap.verdict.blockers,
    dataNeeds: [],
    dependencies: [],
    pullRequests: lerPullRequests(auditDir),
  };
  const dirCardAuto = path.join(auditDir, 'card');
  fs.mkdirSync(dirCardAuto, { recursive: true });
  fs.writeFileSync(path.join(dirCardAuto, 'pre-requisitos.html'), renderPrerequisitos(entradasCardAuto), 'utf8');
  fs.writeFileSync(path.join(dirCardAuto, 'passos-teste.html'), renderSteps(entradasCardAuto), 'utf8');
  fs.writeFileSync(path.join(dirCardAuto, 'evidencias.html'), renderEvidencias(entradasCardAuto), 'utf8');
  fs.writeFileSync(
    path.join(dirCardAuto, 'payload-update.json'),
    JSON.stringify(renderCardPayload(entradasCardAuto), null, 2),
    'utf8',
  );
  fs.mkdirSync(path.join(auditDir, 'pacote', 'documentos'), { recursive: true });
  fs.writeFileSync(
    path.join(auditDir, 'pacote', 'documentos', 'comentario-card.md'),
    renderCardComment(entradasCardAuto),
    'utf8',
  );
  log.info(`campos de QA do card em ${path.relative(root, dirCardAuto)}/ (payload-update.json pronto)`);

  // 7. APROVADA + --publicar-card: publica (idempotente, exige autorização).
  if (snap.verdict.state === 'APROVADA' && opts.publicarCard) {
    const laudoTxt = fs.existsSync(path.join(auditDir, 'laudo.md'))
      ? fs.readFileSync(path.join(auditDir, 'laudo.md'), 'utf8')
      : '';
    // Autorização VEM DO USUÁRIO: arquivo que o hook gravou da frase dele
    // (`.harness/state/autorizacao`) — ou a flag `--authorized` só em TTY
    // humano. O agente não se autoriza (mistério §12 / AGENTS.md).
    const stateDir = path.resolve(root, auditCfg.state.dir);
    const auth = resolveAuthorization({
      stateDir,
      scope: 'remote-write',
      authorizedFlag: opts.authorized,
      specApproved: autoAllowedBySpec(root, id),
    });
    const autorizado = auth.source !== 'ausente';
    // MCP REAL: sobe o servidor que o alvo declara (ex.: azure-devops) via
    // McpRegistry/McpManager e chama as tools de work item de verdade.
    const registry = McpRegistry.load({
      cwd: root,
      fromKiro: true,
      localServers: (localConfig as { mcpServers?: Record<string, unknown> }).mcpServers,
    });
    const mcpPub = new McpManager(registry);
    try {
      await mcpPub.start();
    } catch (err) {
      log.warn(`MCP não subiu (${(err as Error).message}) — publish vai registrar pendência`);
    }
    const callTool: CallTool = (server, tool, args) => invokeMcp(mcpPub, server, tool, args);
    // Publica os campos de QA REAIS (os 3 do CardFields), o comentário técnico
    // e os anexos (laudo + evidencias.html). Anexos idempotentes pelo hash.
    const payloadCard = renderCardPayload(entradasCardAuto) as { fields?: Record<string, unknown> };
    const anexos: { path: string; name: string }[] = [];
    const laudoAnexo = path.join(auditDir, 'laudo.md');
    if (fs.existsSync(laudoAnexo)) anexos.push({ path: laudoAnexo, name: 'laudo.md' });

    const pub = await publishToCard(auditDir, callTool, {
      workItemId: id,
      comment: renderCardComment(entradasCardAuto),
      fields: payloadCard.fields ?? {},
      attachments: anexos,
      contentHash: contentHash(laudoTxt, snap.round),
      authorized: autorizado,
    });
    if (pub.needsAuthorization) log.warn(`${pub.problems.join('; ')} (autorização: ${auth.source})`);
    else if (pub.skipped) log.info('card já publicado com este conteúdo (idempotente)');
    else if (pub.published) log.ok(`card publicado (${pub.calls.join(', ')})`);
    else for (const pb of pub.problems) log.warn(pb);
    await mcpPub.killAll();
  }

  if (snap.verdict.state !== 'APROVADA') process.exitCode = 1;
}
