import fs from 'node:fs';
import path from 'node:path';
import type { LLMProvider } from '../providers/LLMProvider.js';
import { log } from '../core/logger.js';

/**
 * MemoryDebrief — camada INFERENCIAL da memória (a única que gasta crédito).
 *
 * POR QUE EXISTE (Böckeler, harness engineering):
 *   o sensor **computacional** (AutoBaseline) resolve "falha na base × no diff".
 *   Sobra o que só um modelo consegue perceber: uma causa-raiz recorrente,
 *   uma lição de processo ("o teste tem que ser no mock, não na rota real").
 *   Para isso entra um modelo — e ele tem que ser o modelo BARATO do projeto.
 *
 * REGRAS (não negociáveis):
 *   1. o modelo é resolvido para a **etapa `debrief`** — `.harness/context.json →
 *      agents.byStage.debrief` (ou `models.debrief`), como qualquer outra etapa:
 *      cada projeto/provider usa o próprio modelo (o harness é genérico);
 *   2. o resultado é **candidato**, nunca ativo: grava em `pending/` e espera
 *      `ai ops memory approve <id>` (regra: regra que o agente edita não é regra);
 *   3. teto rígido: 1 chamada, `maxTokens` pequeno (default 800), `effort: low`,
 *      `temperature: 0`;
 *   4. fora do context window: o modelo NÃO recebe o repo inteiro — só o
 *      laudo + achados + nomes de arquivos do diff + LESSONS/KB atuais.
 */

export type CandidateKind = 'lesson' | 'baseline';

export interface MemoryCandidate {
  /** `lesson` = prevenção executável | `baseline` = condição pré-existente. */
  kind: CandidateKind;
  sintoma: string;
  causaRaiz?: string;
  /** Para `baseline`. */
  repo?: string;
  ferramenta?: 'test' | 'typecheck' | 'lint' | 'e2e' | 'snyk' | 'build';
  match?: string;
  /** Por que o modelo achou que isso importa. */
  porque?: string;
  /** `arquivo:linha` da prova no laudo. */
  prova?: string;
}

export interface DebriefInput {
  id: string;
  root: string;
  auditDir: string;
  provider: LLMProvider;
  model: string;
  /** Teto de tokens de saída (default 800). */
  maxTokens?: number;
  /** Repos afetados (nomes); ajudam o modelo a preencher `repo`. */
  repos: string[];
  /** Só monta o prompt, sem chamar o modelo. */
  dryRun?: boolean;
}

export interface DebriefResult {
  candidates: MemoryCandidate[];
  /** Paths dos arquivos `pending/` gravados (vazio em dryRun). */
  pendingFiles: string[];
  prompt?: string;
  rawText?: string;
  error?: string;
}

/** Diretório dos candidatos (não-ativos). */
export function pendingDir(root: string): string {
  return path.join(root, '.harness', 'memory', 'pending');
}

/**
 * Monta o prompt a partir dos artefatos da auditoria. Puro (só lê arquivos).
 * O modelo NÃO recebe código: recebe o laudo e os achados (o que já foi
 * condensado pela auditoria) + as listas de memória atuais para evitar
 * duplicar o que já se sabe.
 */
export function buildDebriefPrompt(input: {
  id: string;
  root: string;
  auditDir: string;
  repos: string[];
}): string {
  const ler = (p: string, max = 6000): string => {
    try {
      const t = fs.readFileSync(p, 'utf8');
      return t.length > max ? `${t.slice(0, max)}\n… (${t.length - max} chars omitidos)` : t;
    } catch {
      return '';
    }
  };
  const auditDir = input.auditDir;
  const laudo = ler(path.join(auditDir, 'laudo.md'));
  const achados = ler(path.join(auditDir, 'achados.json'), 3000);
  const impacto = ler(path.join(auditDir, 'impacto.md'), 3000);
  const instrumentacao = ler(path.join(auditDir, 'instrumentacao.md'), 3000);
  const resumo = ler(path.join(auditDir, 'resumo-card.md'), 2000);
  const lessons = ler(path.join(input.root, '.harness', 'memory', 'LESSONS.md'), 2000);
  const baseline = ler(path.join(input.root, '.harness', 'memory', 'KNOWN-BASELINE.md'), 2000);

  return [
    '# Debrief de memória — candidates para a próxima sessão',
    '',
    `Demanda ${input.id}. Você recebe o que a auditoria/implementação produziu e tem`,
    'que propor poucas entradas de memória que evitem repetir erro nas próximas sessões.',
    '',
    'O que interessa é a **causa raiz de implementação** (algo que se repete em outras',
    'HUs): um padrão de arquitetura, um adaptador compartilhado que tem que ser usado,',
    'uma ordem de operações obrigatória, um limite do ambiente/base. NÃO é o veredito',
    'desta HU nem o status dos CTs.',
    'NÃO proponha o que já está em LESSONS.md/KNOWN-BASELINE.md.',
    'Se o material não revelar nenhuma causa reaproveitável, devolva `{ "candidates": [] }`',
    '— isso é uma resposta válida; não invente.',
    '',
    '## Formato da resposta (JSON, nada além dele)',
    '```json',
    '{ "candidates": [',
    '  { "kind": "lesson", "sintoma": "...", "causaRaiz": "...", "porque": "...", "prova": "laudo.md:<linha>" },',
    '  { "kind": "baseline", "repo": "<repo>", "ferramenta": "test|typecheck|lint|e2e|snyk|build",',
    '    "match": "<assinatura>", "porque": "...", "prova": "laudo.md:<linha>" }',
    '] }',
    '```',
    'Máximo 3 candidates.',
    '',
    'Para `baseline`, `match` tem que ser uma **assinatura extraível da saída de um',
    'comando** (ex.: `834 errors`, `src/x/foo.spec.ts`, `pdfmake@0.2.23`, `12 problems`).',
    'Se não houver uma assinatura assim, NÃO proponha baseline — proponha `lesson` ou',
    'nada. NÃO proponha baseline para pendência de gate desta HU (o portão já cobre).',
    '',
    `Repos afetados: ${input.repos.join(', ') || '(não informados)'}`,
    '',
    '## LESSONS (já conhecidas)',
    lessons || '_(vazio)_',
    '',
    '## KNOWN-BASELINE (já conhecidas)',
    baseline || '_(vazio)_',
    '',
    '## Laudo',
    laudo || '_(sem laudo)_',
    '',
    '## Impacto',
    impacto || '_(sem impacto.md)_',
    '',
    '## Instrumentação (o que foi feito/como)',
    instrumentacao || '_(sem instrumentacao.md)_',
    '',
    '## Resumo do card',
    resumo || '_(sem resumo-card.md)_',
    '',
    '## Achados (json)',
    achados || '_(sem achados.json)_',
  ].join('\n');
}

/**
 * Extrai o JSON de `{ "candidates": [...] }` da resposta do modelo.
 * Tolera bloco markdown (```json ... ```) e texto antes/depois. Puro.
 */
export function parseCandidates(raw: string): MemoryCandidate[] {
  const texto = (raw ?? '').trim();
  if (!texto) return [];
  const start = texto.indexOf('{');
  const end = texto.lastIndexOf('}');
  if (start < 0 || end <= start) return [];
  const bruto = texto.slice(start, end + 1);
  let parsed: unknown;
  try {
    parsed = JSON.parse(bruto);
  } catch {
    return [];
  }
  const arr = (parsed as { candidates?: unknown }).candidates;
  if (!Array.isArray(arr)) return [];
  const out: MemoryCandidate[] = [];
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const c = item as Record<string, unknown>;
    const kind = c.kind === 'baseline' ? 'baseline' : c.kind === 'lesson' ? 'lesson' : null;
    if (!kind) continue;
    const sintoma = typeof c.sintoma === 'string' ? c.sintoma.trim() : '';
    if (kind === 'lesson' && !sintoma) continue;
    if (kind === 'baseline' && (typeof c.match !== 'string' || !c.match.trim())) continue;
    out.push({
      kind,
      sintoma,
      causaRaiz: typeof c.causaRaiz === 'string' ? c.causaRaiz : undefined,
      repo: typeof c.repo === 'string' ? c.repo : undefined,
      ferramenta: typeof c.ferramenta === 'string' ? (c.ferramenta as MemoryCandidate['ferramenta']) : undefined,
      match: typeof c.match === 'string' ? c.match : undefined,
      porque: typeof c.porque === 'string' ? c.porque : undefined,
      prova: typeof c.prova === 'string' ? c.prova : undefined,
    });
  }
  return out.slice(0, 3);
}

/** Grava os candidatos como arquivos em `pending/` (ferramenta de aprovação humana). */
export function writePending(
  root: string,
  id: string,
  candidates: MemoryCandidate[],
  now = new Date(),
): string[] {
  if (candidates.length === 0) return [];
  const dir = pendingDir(root);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const arquivos: string[] = [];
  candidates.forEach((c, i) => {
    const slug = `${id}-${stamp}-${i + 1}`;
    const file = path.join(dir, `${slug}.json`);
    fs.writeFileSync(
      file,
      JSON.stringify({ id: slug, demand: id, criadoEm: now.toISOString(), ...c }, null, 2) + '\n',
      'utf8',
    );
    arquivos.push(file);
  });
  return arquivos;
}

/** Lista os pending existentes (para `ai ops memory pending`). */
export function listPending(root: string): Array<Record<string, unknown> & { file: string }> {
  const dir = pendingDir(root);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => {
      try {
        const data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Record<string, unknown>;
        return { ...data, file: path.join(dir, f) };
      } catch {
        return { file: path.join(dir, f), error: 'json inválido' };
      }
    });
}

/**
 * Executa o debrief: monta o prompt, chama o modelo uma vez e grava os
 * candidatos em `pending/`. `dryRun` devolve o prompt e não chama o modelo.
 */
export async function runDebrief(input: DebriefInput): Promise<DebriefResult> {
  const prompt = buildDebriefPrompt({
    id: input.id,
    root: input.root,
    auditDir: input.auditDir,
    repos: input.repos,
  });
  if (input.dryRun) return { candidates: [], pendingFiles: [], prompt };

  let rawText = '';
  try {
    const resp = await input.provider.completion(
      [
        { role: 'system', content: 'Você é um analista de pós-incidente. Responda só o JSON pedido.' },
        { role: 'user', content: prompt },
      ],
      { model: input.model, maxTokens: input.maxTokens ?? 800, temperature: 0, effort: 'low' },
    );
    rawText = resp.text ?? '';
  } catch (err) {
    return { candidates: [], pendingFiles: [], prompt, rawText, error: (err as Error).message };
  }

  const candidates = parseCandidates(rawText);
  if (candidates.length === 0) {
    log.info('debrief: o modelo não trouxe candidato novo (nada gravado)');
    return { candidates, pendingFiles: [], prompt, rawText };
  }
  const files = writePending(input.root, input.id, candidates);
  return { candidates, pendingFiles: files, prompt, rawText };
}
