#!/usr/bin/env node
/**
 * check-kiro-usage.mjs — o custo REAL do Kiro e medido, nao estimado.
 *
 * DEFEITO QUE ORIGINOU: o harness media custo como modelo x multiplicador e
 * declarava "a CLI nao devolve consumo". Era falso: o Kiro grava
 * `metering_usage` (unit: credit) por turno em ~/.kiro/sessions.
 *
 * Prova:
 *   1. credito soma so unidade `credit` (ignora token)
 *   2. turnosDeSessao le o formato do cli/
 *   3. prefixo casa a raiz E as subpastas (decisao do mantenedor)
 *   4. sessao sem metering conta como `semMetering`, nunca como zero silencioso
 *   5. atribuicao: execucao > persona > modelo > nao-atribuido
 *   6. JSON corrompido nao derruba a leitura
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { creditosDe, turnosDeSessao, lerTurnos, casaPrefixo, atribuirEtapa, resumirUso, demandaDe } = await import(
  path.join(RAIZ, 'dist', 'core', 'KiroUsage.js')
);
const { executarHook } = await import(path.join(RAIZ, 'dist', 'hooks', 'HarnessHook.js'));

// Lê `.harness/audit/windows.json` (janelas de execução) — helper do teste U6.
function lerJanelas(cwd) {
  try {
    const f = path.join(cwd, '.harness', 'audit', 'windows.json');
    if (!existsSync(f)) return [];
    return JSON.parse(readFileSync(f, 'utf8'));
  } catch {
    return [];
  }
}

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// ── 1. soma so credito ─────────────────────────────────────────────────────
ok('soma uma unidade credit', creditosDe([{ value: 0.25, unit: 'credit' }]) === 0.25);
ok('soma plural credits', creditosDe([{ value: 0.5, unit: 'credits' }]) === 0.5);
ok(
  'ignora unidade que nao e credito',
  creditosDe([{ value: 1000, unit: 'tokens' }, { value: 1, unit: 'credit' }]) === 1,
  String(creditosDe([{ value: 1000, unit: 'tokens' }, { value: 1, unit: 'credit' }])),
);
ok('metering ausente vira 0', creditosDe(undefined) === 0);

// ── 2. formato do cli/ ─────────────────────────────────────────────────────
const sessao = {
  session_id: 'abc-123',
  cwd: '/w/sin.backend',
  created_at: '2026-12-10T10:00:00Z',
  session_state: {
    conversation_metadata: {
      user_turn_metadatas: [
        { model: 'qwen3-coder-next', metering_usage: [{ value: 0.05, unit: 'credit' }], total_request_count: 3, end_timestamp: '2026-12-10T10:05:00Z' },
        { model: 'gpt-5.6-terra', metering_usage: [{ value: 2.2, unit: 'credit' }], total_request_count: 2, end_timestamp: '2026-12-10T10:30:00Z' },
      ],
    },
  },
};
const turnos = turnosDeSessao(sessao, '/x/abc-123.json');
ok('le 2 turnos', turnos.length === 2, String(turnos.length));
ok('preserva o modelo do turno', turnos[0]?.modelo === 'qwen3-coder-next');
ok('soma o credito do turno', turnos[1]?.creditos === 2.2, String(turnos[1]?.creditos));
ok('le o cwd da sessao', turnos[0]?.cwd === '/w/sin.backend');
ok('sessao sem metadados devolve vazio', turnosDeSessao({}, '/x/y.json').length === 0);

// ── 3. prefixo casa subpasta ───────────────────────────────────────────────
ok('prefixo casa a raiz', casaPrefixo('/IN', '/IN'));
ok('prefixo casa subpasta', casaPrefixo('/IN/sin.backend', '/IN'));
ok('prefixo NAO casa pasta vizinha', !casaPrefixo('/IN2', '/IN'));
ok('prefixo NAO casa prefixo parcial', !casaPrefixo('/INs', '/IN'));

// ── 4. leitura de disco: semMetering e ilegivel ────────────────────────────
const home = mkdtempSync(path.join(tmpdir(), 'kiro-usage-'));
const cli = path.join(home, '.kiro', 'sessions', 'cli');
mkdirSync(cli, { recursive: true });

writeFileSync(path.join(cli, 'a.json'), JSON.stringify(sessao));
writeFileSync(
  path.join(cli, 'sem-metering.json'),
  JSON.stringify({
    session_id: 'sem',
    cwd: '/w/sin.backend',
    session_state: { conversation_metadata: { user_turn_metadatas: [{ model: 'auto', metering_usage: [] }] } },
  }),
);
writeFileSync(path.join(cli, 'quebrado.json'), '{ isso nao e json');

const lidos = lerTurnos({ home, workspacePrefixo: '/w' });
ok('le os turnos do disco', lidos.turnos.length === 2, String(lidos.turnos.length));
ok('conta sessao sem metering separadamente', lidos.semMetering === 1, String(lidos.semMetering));
ok('conta arquivo ilegivel', lidos.ilegiveis === 1, String(lidos.ilegiveis));

const foraDoPrefixo = lerTurnos({ home, workspacePrefixo: '/outro' });
ok('filtro de prefixo exclui o que nao casa', foraDoPrefixo.turnos.length === 0);

const desde = lerTurnos({ home, desde: '2026-12-10T10:20:00Z' });
ok('filtro --desde corta turno antigo', desde.turnos.length === 1, String(desde.turnos.length));

// ── 5. atribuicao por etapa e persona ─────────────────────────────────────
const comJanela = atribuirEtapa(turnos, [
  { etapa: 'plan', persona: 'technical-planner', inicio: '2026-12-10T10:20:00Z', fim: '2026-12-10T10:40:00Z' },
]);
ok('turno dentro da janela herda a etapa', comJanela[1]?.etapa === 'plan', comJanela[1]?.etapa);
ok('atribuicao por execucao e declarada', comJanela[1]?.atribuicao === 'execucao', comJanela[1]?.atribuicao);
ok('turno fora da janela cai na heuristica de modelo', comJanela[0]?.atribuicao === 'modelo', comJanela[0]?.atribuicao);
ok('qwen3-coder-next vira code', comJanela[0]?.etapa === 'code', comJanela[0]?.etapa);

const porPersona = atribuirEtapa([{ ...turnos[0], modelo: 'modelo-desconhecido', sessao: 'harness-audit-999' }], []);
ok('sessao harness-audit vira etapa audit', porPersona[0]?.etapa === 'audit', porPersona[0]?.etapa);
ok('persona do auditor e registrada', porPersona[0]?.persona === 'auditor', String(porPersona[0]?.persona));

const semNada = atribuirEtapa([{ ...turnos[0], modelo: 'modelo-desconhecido', sessao: 'xyz' }], []);
ok('sem sinal vira nao-atribuido', semNada[0]?.etapa === 'nao-atribuido', semNada[0]?.etapa);

// ── 6. resumo ─────────────────────────────────────────────────────────────
const uso = resumirUso(comJanela, { semMetering: 1, ilegiveis: 1, workspacePrefixo: '/w' });
ok('resumo soma o total', Math.abs(uso.creditos - 2.25) < 1e-9, String(uso.creditos));
ok('resumo declara a fonte', uso.fonte === 'sessao-kiro', uso.fonte);
ok('resumo agrupa por etapa', uso.porEtapa.length >= 2, String(uso.porEtapa.length));
ok('resumo agrupa por subpasta', uso.porSubpasta.some((s) => s.subpasta === 'sin.backend'), JSON.stringify(uso.porSubpasta));
ok('resumo agrupa por dia', uso.porDia.some((d) => d.dia === '2026-12-10'), JSON.stringify(uso.porDia));
ok('resumo agrupa por demanda (sem-id quando nao ha)', uso.porDemanda.some((d) => d.demanda === 'sem-id'), JSON.stringify(uso.porDemanda));

// ── 7. demanda extraida do titulo da sessao ────────────────────────────────
ok('demandaDe: "HU 59151" → 59151', demandaDe('HU 59151: Validação Completa') === '59151');
ok('demandaDe: "Auditoria HU 46339" → 46339', demandaDe('Auditoria HU 46339') === '46339');
ok('demandaDe: RW vence', demandaDe('fix RW-2026-001 no 71354') === 'RW-2026-001');
ok('demandaDe: sem id -> undefined', demandaDe('New Session') === undefined);
ok('demandaDe: ano nao vira demanda', demandaDe('Revisão 2026') === undefined);

// ── 7b. U6: demandaDe ignora os IDs da lista de exclusão ────────────────────
ok('demandaDe: ID excluído da lista vira undefined', demandaDe('HU 59151', ['59151']) === undefined);
ok('demandaDe: RW excluído vira undefined', demandaDe('fix RW-2026-001', ['RW-2026-001']) === undefined);
ok('demandaDe: ID fora da lista segue', demandaDe('HU 59151', ['99999']) === '59151');
ok('demandaDe: lista vazia não muda', demandaDe('HU 59151', []) === '59151');

// ── 7c. U6: lerTurnos repassa excludeIds → turno vira sem-id ─────────────────
{
  const home2 = mkdtempSync(path.join(tmpdir(), 'kiro-usage-excl-'));
  const cli2 = path.join(home2, '.kiro', 'sessions', 'cli');
  mkdirSync(cli2, { recursive: true });
  writeFileSync(
    path.join(cli2, 'excl.json'),
    JSON.stringify({
      session_id: 'excl',
      cwd: '/w/sin.backend',
      title: 'Trabalho na HU 59151',
      session_state: { conversation_metadata: { user_turn_metadatas: [{ model: 'auto', metering_usage: [{ value: 0.5, unit: 'credit' }] }] } },
    }),
  );
  const comExclusao = lerTurnos({ home: home2, workspacePrefixo: '/w', excludeIds: ['59151'] });
  ok('U6: ID excluído → turno sem demanda (sem-id)', comExclusao.turnos[0]?.demanda === undefined, String(comExclusao.turnos[0]?.demanda));
  const semExclusao = lerTurnos({ home: home2, workspacePrefixo: '/w' });
  ok('U6: sem exclusão → demanda 59151', semExclusao.turnos[0]?.demanda === '59151', String(semExclusao.turnos[0]?.demanda));
  rmSync(home2, { recursive: true, force: true });
}

// ── 7d. U6: delegação a harness-<etapa> grava a janela de custo ─────────────
{
  const cwd2 = mkdtempSync(path.join(tmpdir(), 'kiro-usage-del-'));
  mkdirSync(path.join(cwd2, '.harness'), { recursive: true });
  writeFileSync(path.join(cwd2, '.harness', 'context.json'), JSON.stringify({}) + '\n');

  // Delegação (cline spawn_agent) a um agente de etapa: harness-code.
  executarHook({
    cwd: cwd2,
    provedor: 'cline',
    evento: 'PreToolUse',
    agente: 'orchestrator',
    payload: {
      tool_name: 'spawn_agent',
      tool_input: { subagent_type: 'harness-code' },
    },
    garantirDashboard: () => false,
  });

  const janelas = lerJanelas(cwd2);
  ok('U6: delegação a harness-code grava janela (etapa code)', janelas.some((j) => j.etapa === 'code'), JSON.stringify(janelas.map((j) => j.etapa)));

  rmSync(cwd2, { recursive: true, force: true });
}

// MON-009 CA-9: um turno dentro de DUAS janelas de etapa e `misto` (sem rateio).
const dois = atribuirEtapa([{ ...turnos[0], fim: '2026-12-21T12:05:00.000Z' }], [
  { etapa: 'spec', persona: 'project-manager', inicio: '2026-12-21T12:00:00.000Z', fim: '2026-12-21T12:10:00.000Z' },
  { etapa: 'code', persona: 'developer', inicio: '2026-12-21T12:01:00.000Z', fim: '2026-12-21T12:10:00.000Z' },
]);
ok('MON-009 CA-9: turno em duas etapas e misto, sem rateio', dois[0]?.etapa === 'misto' && dois[0]?.creditos === turnos[0].creditos, JSON.stringify(dois[0]));
ok('MON-009 CA-9: turno em UMA etapa continua a etapa (nao e misto)', comJanela[0]?.etapa === 'code', String(comJanela[0]?.etapa));

rmSync(home, { recursive: true, force: true });

if (falhas.length > 0) {
  console.error(`\ncheck-kiro-usage: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-kiro-usage: tudo ok');
