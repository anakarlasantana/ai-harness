import fs from 'node:fs';
import path from 'node:path';

/**
 * BugLedger — o ciclo de vida de cada bug da auditoria.
 *
 * PROBLEMA MEDIDO (HU 70154): achados apareciam no laudo como texto, sem
 * identificador, sem fila, sem status e sem reteste. Um "P2 corrigido" só
 * existia porque o agente escreveu — nada garantia que o teste que falhou
 * voltou a rodar (missão §4.9: "não considere um bug corrigido apenas porque
 * alguém informou que a implementação foi realizada").
 *
 * CONTRATO: `.harness/audit/<ID>/bugs.json` (lista). O ciclo é fechado por
 * EVIDÊNCIA de reteste, não por declaração:
 *
 *   aberto
 *     → em-correcao           (alguém está corrigindo)
 *     → aguardando-reteste    (disse que corrigiu)
 *     → reteste-passou | reteste-falhou  (resultado do teste, com evidência)
 *
 * `retest()` só fecha para `reteste-passou` com `status: 'pass'` + `evidence`.
 * `reteste-falhou` reabre. `descartado` exige motivo.
 *
 * Roteamento: usa a fila que o card já tem (task filha `[Backend]`/`[Frontend]`
 * /`[DBA]`) — não cria fila paralela (§4.8).
 */

export type BugStatus =
  | 'aberto'
  | 'em-correcao'
  | 'aguardando-reteste'
  | 'reteste-passou'
  | 'reteste-falhou'
  | 'descartado';

export type BugSeverity = 'P0' | 'P1' | 'P2' | 'P3';

export interface Bug {
  id: string;
  /** Descrição objetiva do defeito. */
  title: string;
  /** Componente/arquivo afetado (`arquivo:linha` quando possível). */
  where: string;
  severity: BugSeverity;
  /** Origem: produto (bug real), teste (spec errado), ambiente, dado. */
  origin: 'produto' | 'teste' | 'ambiente' | 'dado';
  status: BugStatus;
  /** CT que revelou o bug. */
  ct?: string;
  /** Fila de tratamento (task filha do card, ex.: `[Backend]`), quando há. */
  queue?: string;
  /** Evidência do defeito (saída, captura, arquivo:linha). */
  evidence?: string;
  /** Causa identificada, quando comprovada. */
  rootCause?: string;
  /** Id da demanda original. */
  demand: string;
  /** Tentativas de reteste (limite evita ciclo infinito). */
  retestAttempts: number;
  /** Resultado do último reteste (status do CT). */
  lastRetest?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BugLedgerFile {
  id: string;
  bugs: Bug[];
}

export interface RecordFailureInput {
  ct: string;
  title: string;
  where: string;
  severity?: BugSeverity;
  origin?: Bug['origin'];
  evidence?: string;
  queue?: string;
}

export interface RetestResult {
  /** Status do reteste (`pass` fecha; `fail` reabre). */
  status: 'pass' | 'fail' | 'inconclusivo' | 'bloqueado-por-dado';
  evidence?: string;
}

export const BUG_FILE = 'bugs.json';

/** Lê o ledger da demanda (tolerante a arquivo ausente). */
export function readBugLedger(auditDir: string, demandId: string): BugLedgerFile {
  const arquivo = path.join(auditDir, BUG_FILE);
  try {
    const bruto = JSON.parse(fs.readFileSync(arquivo, 'utf8')) as Partial<BugLedgerFile> | Bug[];
    const bugs = Array.isArray(bruto) ? bruto : (bruto.bugs ?? []);
    return { id: demandId, bugs: Array.isArray(bugs) ? (bugs as Bug[]) : [] };
  } catch {
    return { id: demandId, bugs: [] };
  }
}

/** Grava o ledger (atômico o bastante: escreve no mesmo caminho). */
export function writeBugLedger(auditDir: string, ledger: BugLedgerFile): void {
  fs.mkdirSync(auditDir, { recursive: true });
  fs.writeFileSync(path.join(auditDir, BUG_FILE), JSON.stringify(ledger, null, 2), 'utf8');
}

/** Próximo id de bug: `BUG-001`, `BUG-002`... a partir do que já existe. */
export function nextBugId(bugs: Bug[]): string {
  const nums = bugs
    .map((b) => /^BUG-(\d+)$/.exec(b.id)?.[1])
    .filter((n): n is string => Boolean(n))
    .map((n) => Number(n));
  const prox = (nums.length ? Math.max(...nums) : 0) + 1;
  return `BUG-${String(prox).padStart(3, '0')}`;
}

/**
 * Registra a falha de um CT. Deduplica por `ct` + `where` (rodar de novo o
 * mesmo teste não cria um bug novo).
 */
export function recordFailure(
  ledger: BugLedgerFile,
  input: RecordFailureInput,
): { ledger: BugLedgerFile; bug: Bug; created: boolean } {
  const existente = ledger.bugs.find((b) => b.ct === input.ct && b.where === input.where);
  const agora = new Date().toISOString();

  if (existente) {
    const atualizado: Bug = {
      ...existente,
      status: existente.status === 'reteste-passou' ? 'reteste-falhou' : existente.status,
      evidence: input.evidence ?? existente.evidence,
      updatedAt: agora,
    };
    return {
      ledger: { ...ledger, bugs: ledger.bugs.map((b) => (b.id === existente.id ? atualizado : b)) },
      bug: atualizado,
      created: false,
    };
  }

  const bug: Bug = {
    id: nextBugId(ledger.bugs),
    title: input.title,
    where: input.where,
    severity: input.severity ?? 'P2',
    origin: input.origin ?? 'produto',
    status: 'aberto',
    ct: input.ct,
    queue: input.queue,
    evidence: input.evidence,
    demand: ledger.id,
    retestAttempts: 0,
    createdAt: agora,
    updatedAt: agora,
  };
  return { ledger: { ...ledger, bugs: [...ledger.bugs, bug] }, bug, created: true };
}

/** Marca que a correção foi entregue e aguarda reteste (NÃO fecha). */
export function markAwaitingRetest(ledger: BugLedgerFile, bugId: string, nota?: string): BugLedgerFile {
  return atualizar(ledger, bugId, (b) => ({
    ...b,
    status: 'aguardando-reteste',
    rootCause: nota ?? b.rootCause,
  }));
}

/**
 * Registra o RESULTADO do reteste. Só `pass` com evidência fecha; `fail` reabre;
 * `inconclusivo`/`bloqueado-por-dado` continuam aguardando. Nunca fecha por
 * declaração (missão §4.9).
 */
export function retest(
  ledger: BugLedgerFile,
  bugId: string,
  result: RetestResult,
  maxAttempts = 3,
): BugLedgerFile {
  return atualizar(ledger, bugId, (b) => {
    const attempts = b.retestAttempts + 1;
    if (result.status === 'pass') {
      if (!result.evidence || result.evidence.trim().length === 0) {
        // `pass` sem evidência não é prova: fica aguardando.
        return { ...b, status: 'aguardando-reteste', retestAttempts: attempts, lastRetest: 'pass-sem-evidencia' };
      }
      return { ...b, status: 'reteste-passou', retestAttempts: attempts, lastRetest: 'pass', evidence: result.evidence, updatedAt: new Date().toISOString() };
    }
    if (result.status === 'fail') {
      return { ...b, status: 'reteste-falhou', retestAttempts: attempts, lastRetest: 'fail', updatedAt: new Date().toISOString() };
    }
    return { ...b, status: attempts >= maxAttempts ? 'reteste-falhou' : 'aguardando-reteste', retestAttempts: attempts, lastRetest: result.status, updatedAt: new Date().toISOString() };
  });
}

function atualizar(ledger: BugLedgerFile, bugId: string, fn: (b: Bug) => Bug): BugLedgerFile {
  return { ...ledger, bugs: ledger.bugs.map((b) => (b.id === bugId ? { ...fn(b), updatedAt: new Date().toISOString() } : b)) };
}

/** Bugs ainda abertos (impedem APROVADA). */
export function openBugs(ledger: BugLedgerFile): Bug[] {
  return ledger.bugs.filter((b) => !['reteste-passou', 'descartado'].includes(b.status));
}

/** Renderiza o registro de bugs (vai para o laudo, missão §9.3). */
export function renderBugLedger(ledger: BugLedgerFile): string {
  if (ledger.bugs.length === 0) return 'Nenhum bug registrado.';
  const l: string[] = ['| Id | Sev | Status | CT | Onde | Descrição | Reteste |', '| :-- | :-- | :-- | :-- | :-- | :-- | :-- |'];
  for (const b of ledger.bugs) {
    l.push(`| ${b.id} | ${b.severity} | ${b.status} | ${b.ct ?? '-'} | \`${b.where}\` | ${b.title} | ${b.lastRetest ?? `${b.retestAttempts}x`} |`);
  }
  return l.join('\n');
}

/**
 * Aplica os resultados de CT ao ledger (o elo `fail → bug → reteste`).
 *
 * - CT com `fail` sem bug aberto => registra (com a `queue` da task filha);
 * - bug aberto cujo CT agora tem `pass` COM evidência => reteste-passou;
 * - bug aberto cujo CT ainda `fail` => reteste-falhou (se já estava em reteste);
 * - bug `aguardando-reteste` sem resultado novo => continua aguardando.
 *
 * Puro (recebe e devolve o ledger): o CLI só persiste.
 */
export interface CaseOutcome {
  ct: string;
  status: 'pass' | 'fail' | 'inconclusivo' | 'bloqueado-por-dado' | null;
  evidence?: string;
  note?: string;
}

export function syncBugsWithResults(
  ledger: BugLedgerFile,
  outcomes: CaseOutcome[],
  opts: { queueFor?: (ct: string) => string | undefined } = {},
): { ledger: BugLedgerFile; changes: { bug: string; ct: string; transition: string }[] } {
  let atual = ledger;
  const changes: { bug: string; ct: string; transition: string }[] = [];

  for (const o of outcomes) {
    const abertoDoCt = atual.bugs.find(
      (b) => b.ct === o.ct && !['reteste-passou', 'descartado'].includes(b.status),
    );

    if (o.status === 'fail') {
      if (!abertoDoCt) {
        const r = recordFailure(atual, {
          ct: o.ct,
          title: `CT ${o.ct} falhou`,
          where: o.note || `resultado-ct.json#${o.ct}`,
          evidence: o.evidence ?? o.note,
          queue: opts.queueFor?.(o.ct),
        });
        atual = r.ledger;
        changes.push({ bug: r.bug.id, ct: o.ct, transition: 'aberto' });
      } else if (abertoDoCt.status === 'aguardando-reteste') {
        atual = retest(atual, abertoDoCt.id, { status: 'fail', evidence: o.evidence });
        changes.push({ bug: abertoDoCt.id, ct: o.ct, transition: 'reaberto (reteste falhou)' });
      }
      continue;
    }

    if (o.status === 'pass' && abertoDoCt && abertoDoCt.status === 'aguardando-reteste') {
      atual = retest(atual, abertoDoCt.id, { status: 'pass', evidence: o.evidence });
      const depois = atual.bugs.find((b) => b.id === abertoDoCt.id);
      changes.push({
        bug: abertoDoCt.id,
        ct: o.ct,
        transition: depois?.status === 'reteste-passou' ? 'reteste-passou' : 'aguardando (sem evidência)',
      });
    }
  }

  return { ledger: atual, changes };
}
