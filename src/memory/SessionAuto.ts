import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { BaselineTool } from './KnownBaseline.js';
import { extractSignatures } from './AutoBaseline.js';

/**
 * SessionAuto — memória automática por sessão (hook `Stop`), 0 crédito no
 * caminho comum.
 *
 * PROBLEMA (HU 70154): o usuário concluiu duas lições no chat e nada foi
 * gravado — o harness só grava memória quando ALGUÉM roda `ai verify audit`
 * ou um comando manual. No `kiro-cli chat` (como ele usa) nada é automático.
 *
 * SOLUÇÃO: no fim do turno (hook `Stop`) o harness lê os ARTEFATOS da auditoria
 * (laudo, resultado-ct, achados, instrumentacao, impacto — o que o agente já
 * escreveu) e grava:
 *   1. lição candidata de achado com `rootCause` (origin=produto)  → LessonStore
 *   2. lição candidata de bug fechado (`reteste-passou`)            → LessonStore
 *   3. (opcional) debrief do modelo barato do projeto               → LessonStore / KnownBaseline
 *
 * IDEMPOTÊNCIA: guarda um hash dos artefatos em `.harness/state/memory-auto.json`.
 * Turno sem mudança nos artefatos → não faz nada (0 crédito, 0 escrita).
 *
 * NUNCA bloqueia o turno; NUNCA edita regra do projeto (AGENTS/steering).
 */

export interface AutoSessionState {
  id: string;
  /** Hash dos artefatos processados (muda → há novidade para gravar). */
  hashArtefatos: string;
  ultimaExecucao: string;
}

const ESTADO_ARQ = path.join('.harness', 'state', 'memory-auto.json');

/** Artefatos da auditoria que o hash cobre (o que o agente escreve). */
function arquivosDeArtefato(auditDir: string): string[] {
  const nomes = ['laudo.md', 'achados.json', 'resultado-ct.json', 'instrumentacao.md', 'impacto.md', 'resumo-card.md'];
  const fixos = nomes.map((n) => path.join(auditDir, n)).filter((p) => fs.existsSync(p));
  // Saídas de ferramenta salvas na auditoria (snyk-*.txt, typecheck-*.txt, lint-*.txt):
  // é onde o `snyk` da implementação guarda o erro pré-existente (ex.: pdfmake).
  let saidas: string[] = [];
  try {
    saidas = fs
      .readdirSync(auditDir)
      .filter((f) => /^(snyk|typecheck|lint|test|e2e|build).*\.txt$/i.test(f))
      .sort()
      .map((f) => path.join(auditDir, f))
      .filter((p) => fs.existsSync(p));
  } catch {
    saidas = [];
  }
  return [...fixos, ...saidas];
}

/** Hash estável do conteúdo dos artefatos (o que muda quando há novidade). */
export function hashArtefatos(auditDir: string): string {
  const h = createHash('sha1');
  for (const p of arquivosDeArtefato(auditDir).sort()) {
    h.update(path.basename(p));
    try {
      h.update(fs.readFileSync(p));
    } catch {
      // arquivo sumiu no meio: ignora
    }
  }
  return h.digest('hex');
}

interface EstadoFile {
  [id: string]: AutoSessionState;
}

function lerEstado(root: string): EstadoFile {
  const arq = path.join(root, ESTADO_ARQ);
  if (!fs.existsSync(arq)) return {};
  try {
    return JSON.parse(fs.readFileSync(arq, 'utf8')) as EstadoFile;
  } catch {
    return {};
  }
}

function gravarEstado(root: string, id: string, hash: string): void {
  const arq = path.join(root, ESTADO_ARQ);
  const estado = lerEstado(root);
  estado[id] = { id, hashArtefatos: hash, ultimaExecucao: new Date().toISOString() };
  fs.mkdirSync(path.dirname(arq), { recursive: true });
  fs.writeFileSync(arq, JSON.stringify(estado, null, 2) + '\n', 'utf8');
}

/** Já processou este estado dos artefatos? (idempotência) */
export function jaProcessado(root: string, id: string, hash: string): boolean {
  return lerEstado(root)[id]?.hashArtefatos === hash;
}

/** Marca o estado dos artefatos como processado. */
export function marcarProcessado(root: string, id: string, hash: string): void {
  gravarEstado(root, id, hash);
}

/** Achado bruto de `achados.json` (tolerante a campos extras). */
export interface RawAchado {
  title?: string;
  where?: string;
  origin?: string;
  priority?: string;
  rule?: string;
  rootCause?: string;
  causaRaiz?: string;
}

/** Lê `achados.json` (array ou `{findings|achados}`) de forma tolerante. */
export function lerAchados(auditDir: string): RawAchado[] {
  const arq = path.join(auditDir, 'achados.json');
  if (!fs.existsSync(arq)) return [];
  try {
    const bruto = JSON.parse(fs.readFileSync(arq, 'utf8')) as unknown;
    if (Array.isArray(bruto)) return bruto as RawAchado[];
    const o = bruto as { findings?: unknown[]; achados?: unknown[] };
    const lista = o.findings ?? o.achados ?? [];
    return Array.isArray(lista) ? (lista as RawAchado[]) : [];
  } catch {
    return [];
  }
}

/** Um achado "vira lição" quando tem causa (rootCause/causaRaiz) e origem produto. */
export function achadosParaLicao(auditDir: string): RawAchado[] {
  return lerAchados(auditDir).filter((a) => {
    const causa = (a.rootCause ?? a.causaRaiz ?? '').trim();
    const origin = (a.origin ?? 'produto').toLowerCase();
    return causa.length >= 8 && origin === 'produto' && (a.title ?? '').trim().length > 0;
  });
}

export interface CaptureResult {
  gravadas: string[];
  repetidas: string[];
}

/**
 * Grava candidatos do debrief (camada inferencial) direto na memória, no modo
 * automático: `lesson` vira lição `incompleta` (não injetada até ganhar
 * prevenção) e `baseline` vira KB com prazo. Idempotente por dedupe do store.
 */
export function gravarCandidatos(
  root: string,
  id: string,
  candidatos: Array<{ kind: string; sintoma?: string; causaRaiz?: string; repo?: string; ferramenta?: string; match?: string; porque?: string; prova?: string }>,
  deps: {
    lessons: { capture: (i: { sintoma: string; causaRaiz: string; origem?: string; arquivos?: string[]; tags?: string[] }) => { id: string; repetida: boolean } };
    baseline: { add: (i: { repo: string; ferramenta: never; match: string; escopo: string; prova: string; expiraEm: string; impacto?: string }) => { id: string; repetida: boolean } };
  },
): CaptureResult {
  const gravadas: string[] = [];
  const repetidas: string[] = [];
  const expira = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);

  for (const c of candidatos) {
    try {
      if (c.kind === 'baseline' && c.repo && c.ferramenta && c.match) {
        const r = deps.baseline.add({
          repo: c.repo,
          ferramenta: c.ferramenta as never,
          match: c.match,
          escopo: id,
          prova: c.prova ?? `debrief ${id}`,
          expiraEm: expira,
          impacto: c.porque,
        });
        if (r.repetida) repetidas.push(r.id);
        else gravadas.push(r.id);
      } else if (c.kind === 'lesson' && c.sintoma) {
        const r = deps.lessons.capture({
          sintoma: c.sintoma,
          causaRaiz: c.causaRaiz ?? c.sintoma,
          origem: id,
          tags: ['debrief', 'sessao-automatica'],
        });
        if (r.repetida) repetidas.push(r.id);
        else gravadas.push(r.id);
      }
    } catch {
      // um candidato inválido não derruba os outros
    }
  }

  return { gravadas, repetidas };
}

/**
 * Grava lição candidata (`incompleta`, sem prevenção) para cada achado com
 * causa. O `LessonStore.capture` deduplica (causa+arquivos) e incrementa
 * `ocorrencias`. 0 crédito. Não grava `ativa` — sem prevenção executável, a
 * lição não entra no prompt até alguém rodar `ai ops lessons promote`.
 */
export function capturarAchados(
  root: string,
  id: string,
  auditDir: string,
  store: { capture: (i: { sintoma: string; causaRaiz: string; origem?: string; arquivos?: string[]; tags?: string[] }) => { id: string; repetida: boolean } },
): CaptureResult {
  const gravadas: string[] = [];
  const repetidas: string[] = [];

  for (const a of achadosParaLicao(auditDir)) {
    const causa = (a.rootCause ?? a.causaRaiz ?? '').trim();
    const sintoma = (a.title ?? '').trim();
    const r = store.capture({
      sintoma,
      causaRaiz: causa,
      origem: id,
      arquivos: a.where ? [a.where] : [],
      tags: ['achado', 'sessao-automatica'],
    });
    if (r.repetida) repetidas.push(r.id);
    else gravadas.push(r.id);
  }

  return { gravadas, repetidas };
}

/** Ferramenta pelo nome do arquivo de saída (`snyk-backend.txt` → snyk). */
export function ferramentaDoArquivo(nome: string): BaselineTool | undefined {
  const m = /^(snyk|typecheck|lint|test|e2e|build)/i.exec(nome);
  if (!m) return undefined;
  // `test`/`e2e` também usam o mesmo extractSignatures
  return m[1]!.toLowerCase() as BaselineTool;
}

/** Repo pelo sufixo do nome do arquivo (`snyk-backend.txt` → remapeado pelo alvo). */
export function repoDoArquivo(nome: string, reposDeclarados: string[]): string | undefined {
  const achado = reposDeclarados.find((r) => nome.toLowerCase().includes(r.toLowerCase().split('.')[1] ?? r.toLowerCase()));
  return achado ?? reposDeclarados[0];
}

/**
 * Lê as saídas de ferramenta salvas na auditoria (`snyk-*.txt`, `typecheck-*.txt`,
 * `lint-*.txt` …) e grava KB para cada assinatura achada.
 *
 * PRÉ-EXISTENTE POR CONSTRUÇÃO: a saída é da execução na BRANCH do diff; o KB
 * diz `escopo` + prazo para a próxima sessão não revalidar. Quando o mesmo
 * comando rodar pelo `ai verify audit --run`, o `AutoBaseline` confirma contra
 * a base (head × base) — aqui é a captura do que já foi observado.
 *
 * Ex.: `snyk-backend.txt` → `1 issues`, `pdfmake@0.2.23` (Medium).
 */
export interface SaidaAssinatura {
  repo: string;
  ferramenta: BaselineTool;
  key: string;
  arquivo: string;
}

/** Assinaturas extraídas das saídas de ferramenta salvas na auditoria. */
export function sbSaidas(auditDir: string, reposDeclarados: string[]): SaidaAssinatura[] {
  const out: SaidaAssinatura[] = [];
  let arquivos: string[] = [];
  try {
    arquivos = fs
      .readdirSync(auditDir)
      .filter((f) => /^(snyk|typecheck|lint|test|e2e|build).*\.txt$/i.test(f))
      .sort();
  } catch {
    return out;
  }
  for (const nome of arquivos) {
    const ferramenta = ferramentaDoArquivo(nome);
    if (!ferramenta) continue;
    const repo = repoDoArquivo(nome, reposDeclarados);
    if (!repo) continue;
    let saida = '';
    try {
      saida = fs.readFileSync(path.join(auditDir, nome), 'utf8');
    } catch {
      continue;
    }
    for (const s of extractSignatures(ferramenta, saida)) {
      out.push({ repo, ferramenta, key: s.key, arquivo: nome });
    }
  }
  return out;
}

export function capturarBaselineDeSaidas(
  auditDir: string,
  reposDeclarados: string[],
  baseline: { add: (i: { repo: string; ferramenta: never; match: string; escopo: string; prova: string; expiraEm: string; impacto?: string }) => { id: string; repetida: boolean } },
  opts: { id: string; expiraEm: string; escopo?: string },
): CaptureResult {
  const gravadas: string[] = [];
  const repetidas: string[] = [];

  for (const s of sbSaidas(auditDir, reposDeclarados)) {
    try {
      const r = baseline.add({
        repo: s.repo,
        ferramenta: s.ferramenta as never,
        match: s.key,
        escopo: opts.escopo ?? opts.id,
        prova: `${opts.id}/${s.arquivo}:1`,
        expiraEm: opts.expiraEm,
      });
      if (r.repetida) repetidas.push(r.id);
      else gravadas.push(r.id);
    } catch {
      // assinatura inválida não derruba as outras
    }
  }

  return { gravadas, repetidas };
}
