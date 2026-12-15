import type { BaselineTool, KnownBaselineStore } from './KnownBaseline.js';

/**
 * AutoBaseline — transforma "falhou na minha branch E na base" em condição
 * conhecida da base, SEM modelo (0 crédito).
 *
 * FUNDAMENTO:
 *   - Reflexion (Shinn et al., 2023): o feedback do ambiente vira reflexão
 *     guardada e reusada no próximo episódio. Aqui a "reflexão" é o KB.
 *   - Lauren Tan, *All Code Is Slop* (2:58): a correção precisa virar algo
 *     executável, não mais uma linha no AGENTS.md. O KB é condição com prova
 *     e prazo — não prosa; e o gate (`ai ops baseline check`) reprova sem prova.
 *   - Böckeler, *Harness engineering* (02/04/2026): sensor **computacional**
 *     (comparação de saída) antes de qualquer julgamento de modelo.
 *
 * REGRA DE OURO (anti-waiver):
 *   1. SÓ grava quando a MESMA assinatura aparece **na base** (pré-existente).
 *   2. falha que só acontece no head é defeito do diff → NÃO grava.
 *   3. base indisponível (worktree falhou, comando sem `baselineTest`) → NÃO
 *      grava e reporta o motivo: nunca infere "é da base" por ausência.
 *   4. a assinatura precisa ser determinística; se não der para extrair,
 *      não grava (melhor não gravar do que gravar errado).
 */

/** Uma falha identificada na saída de um comando. */
export interface SignatureItem {
  /** Assinatura estável (caminho de spec, contagem, pacote, regra). */
  key: string;
  /** Trecho da saída que originou a assinatura (prova legível). */
  sample: string;
}

export interface ClassifiedItem {
  key: string;
  /** `true` quando a assinatura também aparece na saída da base. */
  preExisting: boolean;
}

/** Remove códigos ANSI para comparar texto com texto. */
export function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\[[0-9;?]*[ -/]*[@-~]/g, '');
}

/**
 * Extrai assinaturas estáveis da saída de um comando, por ferramenta.
 *
 * Cada regex é ancorada no formato real das ferramentas que o IN usa (vitest,
 * tsc, eslint, snyk) e devolve algo que NÃO muda entre execuções (o contexto
 * de `Resultado por requisito` e `Observação` já é o mesmo, `Resultado` é o
 * veredito).
 */
export function extractSignatures(ferramenta: BaselineTool, rawOutput: string): SignatureItem[] {
  const out = stripAnsi(rawOutput ?? '');
  const seen = new Set<string>();
  const itens: SignatureItem[] = [];

  const add = (key: string, sample: string): void => {
    const k = key.trim();
    if (!k || seen.has(k)) return;
    seen.add(k);
    itens.push({ key: k, sample: sample.trim().slice(0, 200) });
  };

  if (ferramenta === 'test' || ferramenta === 'e2e') {
    // vitest: `FAIL  src/.../foo.spec.ts > ...` ou `❯ src/.../foo.spec.ts`
    for (const m of out.matchAll(/^\s*(?:FAIL|❯)\s+([\w./@-]+\.(?:spec|test)\.tsx?)(?::\d+)?/gm)) {
      add(m[1] ?? '', m[0] ?? '');
    }
  }

  if (ferramenta === 'typecheck') {
    // tsc: `Found 834 errors in 219 files.` / `src/x.ts(1,1): error TS2339: ...`
    const contagem = /Found\s+(\d+)\s+errors?\s+in\s+\d+\s+files?\.?/i.exec(out);
    if (contagem?.[1]) add(`${contagem[1]} errors`, contagem[0]);
    // fallback: códigos de erro por arquivo quando não há "Found N errors"
    if (!contagem) {
      for (const m of out.matchAll(/^([\w./@-]+\.tsx?)\((\d+),\d+\):\s+error\s+(TS\d+)/gm)) {
        add(`${m[1]} ${m[3]}`, m[0] ?? '');
      }
    }
  }

  if (ferramenta === 'lint') {
    // eslint: `✖ 12 problems (3 errors, 9 warnings)` / `N problems`
    const p = /\b(\d+)\s+problems?\s*\(/.exec(out);
    if (p?.[1]) add(`${p[1]} problems`, p[0]);
    // regra: `error  ...  rule-name` — usa a regra como assinatura estável
    for (const m of out.matchAll(/\s{2}([a-z][\w/-]+)\s*$/gm)) {
      add(`rule ${m[1]}`, m[0] ?? '');
    }
  }

  if (ferramenta === 'snyk') {
    // snyk: `Tested 309 dependencies for known issues, found 1 issue...`
    const f = /found\s+(\d+)\s+issues?/i.exec(out);
    if (f?.[1]) add(`${f[1]} issues`, f[0]);
    // pacote VULNERÁVEL: `in pdfmake@0.2.23` / `introduced by pdfmake@0.2.23`.
    // O `Upgrade pdfmake@0.2.23 to pdfmake@0.3.14` é alvo de correção, não o
    // pacote vulnerável — não vira assinatura (senão dois KBs para o mesmo).
    const vulneraveis = new Set<string>();
    for (const m of out.matchAll(/\b(?:in|introduced by)\s+([a-z0-9][a-z0-9._-]*@\d+\.\d+\.\d+)\b/gi)) {
      vulneraveis.add(m[1] ?? '');
    }
    if (vulneraveis.size > 0) {
      for (const p of vulneraveis) add(p, p);
    } else {
      // fallback (formato sem "in ..."): usa todos os pacotes@versão
      for (const m of out.matchAll(/\b([a-z0-9][a-z0-9._-]*@\d+\.\d+\.\d+)\b/gi)) {
        add(m[1] ?? '', m[0] ?? '');
      }
    }
  }

  if (ferramenta === 'build') {
    // build: `error TS\d+` ou `Failed to compile`
    const falhou = /Failed to compile|error TS\d+/i.exec(out);
    if (falhou?.[0]) add(falhou[0], falhou[0]);
  }

  return itens;
}

/**
 * Classifica cada assinatura do head contra a base:
 *   - presente na base  → preExisting (pode virar KB)
 *   - ausente da base   → introduzida pelo diff (NÃO pode virar KB)
 */
export function classifyAgainstBase(
  headItems: SignatureItem[],
  baseOutput: string,
  ferramenta: BaselineTool,
): ClassifiedItem[] {
  const baseKeys = new Set(extractSignatures(ferramenta, baseOutput).map((i) => i.key));
  return headItems.map((i) => ({ key: i.key, preExisting: baseKeys.has(i.key) }));
}

export interface AutoCaptureInput {
  store: KnownBaselineStore;
  repo: string;
  ferramenta: BaselineTool;
  /** Assinaturas do head já classificadas contra a base. */
  classified: ClassifiedItem[];
  escopo: string;
  /** `arquivo:linha` da prova (laudo, execucoes.log...). */
  prova: string;
  expiraEm: string;
  /** Arquivos do diff: se a falha casar com um deles, não grava. */
  diffFiles?: string[];
  /** Teto de entradas novas por execução (default 10). */
  maxPerRun?: number;
  impacto?: string;
}

export interface AutoCaptureResult {
  gravadas: string[];
  ignoradas: string[];
  /** Entradas sintéticas (resumo) quando passou do teto. */
  resumo?: string;
}

/**
 * Grava o KB para cada assinatura que **provou** ser pré-existente.
 *
 * - `preExisting: false` → ignora (é defeito do diff).
 * - assinatura que casa com um arquivo do diff → ignora (deixa de ser base).
 * - acima do teto → grava N entradas + 1 resumo ("N falhas pré-existentes").
 */
export function autoCapture(input: AutoCaptureInput): AutoCaptureResult {
  const { store, repo, ferramenta, classified, escopo, prova, expiraEm } = input;
  const maxPerRun = input.maxPerRun ?? 10;
  const diffFiles = input.diffFiles ?? [];

  const gravadas: string[] = [];
  const ignoradas: string[] = [];

  const preExistentes = classified.filter((c) => c.preExisting);
  const introduzidas = classified.filter((c) => !c.preExisting);

  for (const c of introduzidas) ignoradas.push(c.key);

  // Assinatura que referencia arquivo do diff: não é "da base" para esta rodada.
  const tocadas = (key: string): boolean =>
    diffFiles.some((d) => key === d || key.endsWith(d) || d.endsWith(key));

  const elegiveis = preExistentes.filter((c) => !tocadas(c.key));
  for (const c of preExistentes.filter((c) => tocadas(c.key))) ignoradas.push(c.key);

  const primeiras = elegiveis.slice(0, maxPerRun);
  const excedente = elegiveis.slice(maxPerRun);

  for (const c of primeiras) {
    const r = store.add({
      repo,
      ferramenta,
      match: c.key,
      escopo,
      prova,
      expiraEm,
      arquivos: [],
      impacto: input.impacto,
    });
    gravadas.push(r.id);
  }

  let resumo: string | undefined;
  if (excedente.length > 0) {
    // Mem0: "consolidar", não acumular. Em vez de 200 KBs, um resumo com a
    // assinatura da contagem (ex.: "834 errors") e a contagem de itens.
    const r = store.add({
      repo,
      ferramenta,
      match: `${excedente.length} falhas pré-existentes (${ferramenta})`,
      escopo,
      prova,
      expiraEm,
      arquivos: [],
      impacto: `+${excedente.length} falhas pré-existentes da base (ver laudo)`,
    });
    resumo = r.id;
    gravadas.push(r.id);
  }

  return { gravadas, ignoradas, resumo };
}
