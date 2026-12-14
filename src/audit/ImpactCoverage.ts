/**
 * ImpactCoverage — o mapa de impacto cobre o diff de verdade?
 *
 * PROBLEMA MEDIDO (auditoria do Improvement 61321): o `impacto.md` listou 5
 * áreas e errou nas DUAS direções:
 *   - **omitiu** `step-two/type-no-profile/CapacitiesList.vue` e
 *     `step-five/.../CapacitiesList.vue`, que estavam no `git diff`;
 *   - **inventou** `areas/courses/capacities/CapacitiesCard.vue` e
 *     `UpdateCapacityHandler.vue`, que a demanda não tocou (casou por nome de
 *     classe compartilhada).
 *
 * O auditor então tratou os inventados como `n/a` "fora do diff" — e o laudo
 * ficou com cobertura de impacto que não corresponde ao que mudou.
 *
 * SOLUÇÃO — o `git diff --name-only` é a fonte da verdade e o mapa é
 * confrontado com ele. As duas divergências viram achado nomeado:
 *   - `missing`: arquivo alterado que o mapa não cita → risco de bug silencioso;
 *   - `phantom`: área no mapa que o diff não toca → trabalho de `n/a` inútil.
 *
 * Fundamento (Lauren Tan, pirâmide da confiança): "o mapa está completo" é
 * afirmação verificável; se não é medida, é prosa.
 */

export interface TouchCoverageInput {
  /** Saída de `git diff --name-only` (caminhos relativos ao repo). */
  touchedFiles: string[];
  /** Caminhos que o `impacto.md` cita (coluna "Origem"). */
  mappedFiles: string[];
  /**
   * Globs que não precisam de área própria (teste, snapshot, docs, estilo)
   * — sem isso, todo `.spec.ts` viraria pendência e a trava perderia o valor.
   */
  ignore?: string[];
}

export interface TouchCoverageResult {
  /** Arquivos alterados que o mapa não cita. */
  missing: string[];
  /** Áreas do mapa que o diff não toca. */
  phantom: string[];
  /** Quantos arquivos do diff estão cobertos pelo mapa. */
  covered: number;
  total: number;
  /** `true` quando o mapa corresponde ao diff (dentro do que não é ignorado). */
  ok: boolean;
}

const normalizar = (p: string): string => p.replace(/\\/g, '/').replace(/^\.\//, '').trim();

/** Glob simples (`**`, `*`, `?`) — mesma semântica usada no resto do harness. */
export function matchGlob(rel: string, glob: string): boolean {
  const alvo = normalizar(rel);
  const g = normalizar(glob);
  const regex = new RegExp(
    `^${g
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*\//g, '\u0000')
      .replace(/\*\*/g, '.*')
      .replace(/\*/g, '[^/]*')
      .replace(/\?/g, '.')
      .replace(/\u0000/g, '(?:.*/)?')}$`,
  );
  return regex.test(alvo);
}

/**
 * Compara o diff com o mapa.
 *
 * Casa por **sufixo** de caminho: o mapa costuma citar o arquivo pela coluna
 * "Origem" (caminho completo) mas também pode citar só o nome do componente.
 * Exigir caminho idêntico produziria falso `missing` em todo mapa legível.
 */
export function compareTouchedWithMap(input: TouchCoverageInput): TouchCoverageResult {
  const ignore = input.ignore ?? [
    '**/*.spec.ts',
    '**/*.test.ts',
    '**/*.snap',
    '**/*.md',
    '**/*.scss',
    '**/*.css',
    '**/*.json',
    '**/__snapshots__/**',
  ];
  const relevantes = input.touchedFiles.map(normalizar).filter((f) => f && !ignore.some((g) => matchGlob(f, g)));
  const mapa = input.mappedFiles.map(normalizar).filter(Boolean);

  // Casa por caminho, NUNCA por nome de arquivo solto: casar por basename foi
  // exatamente o que fez `areas/.../CapacitiesCard.vue` "cobrir" o
  // `step-five/.../CapacitiesCard.vue` no mapa do 61321. Um arquivo só está
  // coberto se o mapa cita o caminho dele (ou um diretório que o contém).
  const cobre = (arquivo: string): boolean =>
    mapa.some((m) => arquivo === m || arquivo.endsWith(`/${m}`) || (m.endsWith('/') && arquivo.startsWith(m)));

  const missing = relevantes.filter((f) => !cobre(f));
  const phantom = mapa.filter(
    (m) => !relevantes.some((f) => f === m || f.endsWith(`/${m}`) || m.endsWith(`/${f}`)),
  );

  return {
    missing,
    phantom,
    covered: relevantes.length - missing.length,
    total: relevantes.length,
    ok: missing.length === 0,
  };
}
