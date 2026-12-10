import fs from 'node:fs';
import path from 'node:path';

/**
 * PackageRounds — o pacote é um documento VIVO, não um retrato.
 *
 * PROBLEMA: a auditoria rodava uma vez e entregava um veredito. Quando o time
 * corrigia os pontos de atenção, o pacote continuava contando a história da
 * rodada anterior — e quem abria `laudo-rodada-1.md` lia problemas que já não
 * existiam. Pior: um achado NOVO (regressão introduzida pela correção) não
 * aparecia em lugar nenhum.
 *
 * SOLUÇÃO: cada rodada é registrada, comparada com a anterior e acumulada.
 * O `LEIA-ME.md` mostra a completude; o `pendencias.md` risca o que fechou; o
 * `reauditoria.md` guarda por que cada rodada foi aberta (o motivo é
 * obrigatório — "rodar até passar" não é reauditoria).
 *
 * REGRA DURA: `100%` só com portão sem pendência E decisão `approved`.
 * `approved_with_restrictions` é resultado real, mas não é "completo".
 *
 * Custo: zero crédito. Lê e escreve JSON/markdown.
 */

export interface RoundEntry {
  /** Número da rodada (1..N). */
  index: number;
  /** ISO de quando rodou. */
  at: string;
  /** Motivo declarado (`--reauditoria`); obrigatório a partir da rodada 2. */
  reason?: string;
  /** Decisão da rodada (`approved`, `approved_with_restrictions`, `changes_required`). */
  decision: string;
  /** Pendências do portão nesta rodada. */
  gaps: string[];
  /** Achados identificados (`P2-1`…) para comparar entre rodadas. */
  findings: string[];
  /** Casos do plano e resultado (`CT-001: pass`). */
  cases: { id: string; result: string }[];
}

export interface RoundsState {
  id: string;
  rounds: RoundEntry[];
}

/** Arquivo de estado das rodadas dentro da pasta da auditoria. */
export function roundsFile(auditDir: string): string {
  return path.join(auditDir, 'rodadas.json');
}

export function readRounds(auditDir: string, id: string): RoundsState {
  const arquivo = roundsFile(auditDir);

  try {
    const bruto = JSON.parse(fs.readFileSync(arquivo, 'utf8')) as RoundsState;
    if (Array.isArray(bruto.rounds)) return { id: bruto.id ?? id, rounds: bruto.rounds };
  } catch {
    // primeira rodada: não há arquivo
  }

  return { id, rounds: [] };
}

export function writeRounds(auditDir: string, state: RoundsState): void {
  fs.mkdirSync(auditDir, { recursive: true });
  fs.writeFileSync(roundsFile(auditDir), JSON.stringify(state, null, 2), 'utf8');
}

/** Diferença entre a rodada anterior e a atual. */
export interface RoundDiff {
  /** Achados/pendências que existiam antes e não existem agora. */
  closed: string[];
  /** Apareceram agora — possível regressão da correção. */
  opened: string[];
  /** Continuam abertos. */
  persisting: string[];
  /** Casos que passaram a falhar. */
  regressedCases: string[];
  /** Casos que passaram a passar. */
  fixedCases: string[];
}

/** Compara duas rodadas pelo **conjunto** de pendências e resultados. */
export function diffRounds(anterior: RoundEntry | undefined, atual: RoundEntry): RoundDiff {
  if (!anterior) {
    return { closed: [], opened: [...atual.gaps], persisting: [], regressedCases: [], fixedCases: [] };
  }

  const antes = new Set([...anterior.gaps, ...anterior.findings]);
  const agora = new Set([...atual.gaps, ...atual.findings]);

  const resultadoAntes = new Map(anterior.cases.map((c) => [c.id, c.result]));
  const resultadoAgora = new Map(atual.cases.map((c) => [c.id, c.result]));

  const regressedCases: string[] = [];
  const fixedCases: string[] = [];

  for (const [id, r] of resultadoAgora) {
    const antesR = resultadoAntes.get(id);
    if (antesR === 'pass' && r !== 'pass') regressedCases.push(id);
    if (antesR && antesR !== 'pass' && r === 'pass') fixedCases.push(id);
  }

  return {
    closed: [...antes].filter((x) => !agora.has(x)),
    opened: [...agora].filter((x) => !antes.has(x)),
    persisting: [...agora].filter((x) => antes.has(x)),
    regressedCases,
    fixedCases,
  };
}

/** Completude: só é 100% com portão limpo e decisão `approved`. */
export interface Completeness {
  /** `true` só quando não há pendência e a decisão é `approved`. */
  complete: boolean;
  /** Pendências abertas na rodada corrente. */
  open: number;
  /** Total de pendências que já existiram. */
  touched: number;
  /** Fechadas ao longo das rodadas. */
  closed: number;
  /** Texto curto (`12/16 fechadas · 4 abertas · rodada 2`). */
  label: string;
}

export function completenessFor(state: RoundsState): Completeness {
  const ultima = state.rounds[state.rounds.length - 1];
  const todas = new Set<string>();
  let fechadas = 0;

  for (let i = 0; i < state.rounds.length; i++) {
    const r = state.rounds[i] as RoundEntry;
    const d = diffRounds(state.rounds[i - 1], r);
    for (const g of r.gaps) todas.add(g);
    fechadas += d.closed.length;
  }

  const open = ultima?.gaps.length ?? 0;
  const complete = open === 0 && ultima?.decision === 'approved';

  return {
    complete,
    open,
    touched: todas.size,
    closed: fechadas,
    label: state.rounds.length === 0
      ? 'sem rodada registrada'
      : `${fechadas}/${todas.size} fechada(s) · ${open} aberta(s) · rodada ${ultima?.index ?? state.rounds.length}` +
        (complete ? ' · 100%' : ''),
  };
}

/**
 * `documentos/pendencias.md` — a lista viva.
 *
 * Item fechado não desaparece: ganha `~~riscado~~` e a rodada em que fechou.
 * Apagar o que foi corrigido esconde o trabalho e impede a pergunta "aquilo
 * voltou?".
 */
export function renderPendencias(state: RoundsState): string {
  const ultima = state.rounds[state.rounds.length - 1];
  const linhas: string[] = [];

  linhas.push(`# Pendências — ${state.id}`);
  linhas.push('');
  linhas.push(`**Completude:** ${completenessFor(state).label}`);
  linhas.push('');

  if (!ultima) {
    linhas.push('_Nenhuma rodada registrada._');
    linhas.push('');
    return linhas.join('\n');
  }

  const abertas = new Set(ultima.gaps);
  const fechadas: { item: string; rodada: number }[] = [];

  for (let i = 1; i < state.rounds.length; i++) {
    const atual = state.rounds[i];
    if (!atual) continue;
    const d = diffRounds(state.rounds[i - 1], atual);
    for (const c of d.closed) fechadas.push({ item: c, rodada: atual.index });
  }

  linhas.push('## Abertas');
  if (abertas.size === 0) linhas.push('- nenhuma pendência aberta');
  for (const a of abertas) linhas.push(`- [ ] ${a}`);
  linhas.push('');

  if (fechadas.length > 0) {
    linhas.push('## Fechadas');
    const vistas = new Set<string>();
    for (const f of fechadas) {
      if (vistas.has(f.item)) continue;
      vistas.add(f.item);
      linhas.push(`- [x] ~~${f.item}~~ — fechada na rodada ${f.rodada}`);
    }
    linhas.push('');
  }

  return linhas.join('\n');
}

/**
 * `documentos/reauditoria.md` — histórico das rodadas e o que mudou entre elas.
 *
 * A coluna "abriu" é a mais importante: correção que introduz defeito novo é o
 * modo de falha mais comum de quem conserta correndo. O pacote diz.
 */
export function renderReauditoria(state: RoundsState): string {
  const linhas: string[] = [];

  linhas.push(`# Reauditorias — ${state.id}`);
  linhas.push('');
  linhas.push(`**Completude:** ${completenessFor(state).label}`);
  linhas.push('');

  if (state.rounds.length === 0) {
    linhas.push('_Nenhuma rodada registrada._');
    linhas.push('');
    return linhas.join('\n');
  }

  linhas.push('| Rodada | Quando | Decisão | Motivo | Fechou | Abriu | Casos que voltaram a falhar |');
  linhas.push('| :---: | :--- | :--- | :--- | :--: | :--: | :--- |');

  for (let i = 0; i < state.rounds.length; i++) {
    const r = state.rounds[i] as RoundEntry;
    const d = diffRounds(state.rounds[i - 1], r);
    linhas.push(
      `| ${r.index} | ${r.at.slice(0, 16).replace('T', ' ')} | ${r.decision} | ${r.reason ?? '—'} | ${d.closed.length} | ${d.opened.length} | ${d.regressedCases.join(', ') || '—'} |`,
    );
  }
  linhas.push('');

  const ultima = state.rounds[state.rounds.length - 1] as RoundEntry;
  const diff = diffRounds(state.rounds[state.rounds.length - 2], ultima);

  if (diff.opened.length > 0) {
    linhas.push('## Pontos de atenção NOVOS nesta rodada');
    linhas.push('');
    for (const o of diff.opened) linhas.push(`- ⚠ ${o}`);
    linhas.push('');
    linhas.push(
      '> Pendência que aparece **depois** de uma correção é sinal de regressão: confira se o ajuste quebrou algo em volta.',
    );
    linhas.push('');
  }

  if (diff.regressedCases.length > 0) {
    linhas.push('## Casos que passaram a falhar');
    linhas.push('');
    for (const c of diff.regressedCases) linhas.push(`- ❌ ${c}`);
    linhas.push('');
  }

  if (diff.fixedCases.length > 0) {
    linhas.push('## Casos que passaram a passar');
    linhas.push('');
    for (const c of diff.fixedCases) linhas.push(`- ✅ ${c}`);
    linhas.push('');
  }

  return linhas.join('\n');
}
