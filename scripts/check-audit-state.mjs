#!/usr/bin/env node
/**
 * check-audit-state.mjs — o estado por demanda não pode perder decisão.
 *
 * Prova o que importa: append não apaga, replace troca só a seção pedida,
 * migração nunca sobrescreve destino, e o arquivo é ida-e-volta estável.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {
  parseState,
  serializeState,
  appendToSection,
  replaceSection,
  readSection,
  loadState,
  saveState,
  migrateState,
  statePath,
} = await import(path.join(RAIZ, 'dist', 'audit', 'StateStore.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const dir = mkdtempSync(path.join(tmpdir(), 'harness-state-'));

const modelo = `# 59076 — Incluir Capacidades

Tasks: 69533 (BE), 69532 (FE).
Branch: \`feature/59076\`.

## Decisões
- 2026-11-17 sem protótipo no Figma (origem: comentário Ana Karla).

## Pendências
- push da branch atualizada

## Última execução (2026-12-08 10:00, kiro)
- Prompt: "auditar HU 59076"
`;
writeFileSync(path.join(dir, '59076.md'), modelo);

// ── parse ───────────────────────────────────────────────────────────────────
const lido = parseState(modelo);
ok('título lido', lido.title === '59076 — Incluir Capacidades', lido.title);
ok('cabeçalho antes da 1ª seção', lido.header.some((l) => l.startsWith('Tasks:')));
ok('três seções', lido.sections.length === 3, String(lido.sections.length));
ok('seção Decisões presente', readSection(lido, 'Decisões').includes('sem protótipo'));
ok('seção inexistente devolve vazio', readSection(lido, 'Consumo') === '');

// ── ida e volta ─────────────────────────────────────────────────────────────
const volta = serializeState(lido);
ok('serializa de volta o título', volta.startsWith('# 59076 — Incluir Capacidades'));
ok('round-trip preserva as seções', parseState(volta).sections.length === 3);
ok(
  'round-trip preserva o texto da decisão',
  (parseState(volta).sections[0]?.body.join('\n') ?? '').includes('sem protótipo'),
);

// ── append não apaga decisão ────────────────────────────────────────────────
const comAppend = appendToSection(lido, 'Decisões', '- 2026-12-08 duplicidade ignora caixa (origem: usuário).');
ok('append mantém a decisão anterior', readSection(comAppend, 'Decisões').includes('sem protótipo'));
ok('append acrescenta a nova', readSection(comAppend, 'Decisões').includes('ignora caixa'));
ok('append não mexe nas outras seções', readSection(comAppend, 'Pendências') === readSection(lido, 'Pendências'));

const comSecaoNova = appendToSection(lido, 'Bloqueios', '- guard: git push sem autorização');
ok('append cria seção inexistente', readSection(comSecaoNova, 'Bloqueios').includes('git push'));
ok(
  'criação não reordena as existentes',
  comSecaoNova.sections[0]?.name === 'Decisões',
  JSON.stringify(comSecaoNova.sections.map((s) => s.name)),
);

// ── replace troca só a seção pedida ─────────────────────────────────────────
const comReplace = replaceSection(lido, 'Última execução', [
  '- Prompt: "reauditoria pós-rework"',
  '- Decisão: approved',
]);
ok('replace troca o conteúdo da seção', readSection(comReplace, 'Última execução').includes('reauditoria'));
ok('replace não acumula o conteúdo antigo', !readSection(comReplace, 'Última execução').includes('auditar HU 59076'));
ok('replace preserva as decisões', readSection(comReplace, 'Decisões').includes('sem protótipo'));

// ── gravar e recarregar ─────────────────────────────────────────────────────
const arquivo = saveState(dir, '59076', comAppend);
ok('saveState grava no caminho declarado', arquivo === statePath(dir, '59076'), arquivo);
const recarregado = loadState(dir, '59076');
ok('loadState reconhece existente', recarregado.existed === true);
ok('loadState relê a nova decisão', readSection(recarregado.state, 'Decisões').includes('ignora caixa'));

const novo = loadState(dir, '99999', '# {id}\n\n## Decisões\n\n## Pendências\n');
ok('loadState cria esqueleto com o id', novo.existed === false && novo.state.title === '99999', novo.state.title);
ok('esqueleto tem as seções do template', novo.state.sections.length === 2);

// ── migração nunca sobrescreve ──────────────────────────────────────────────
const legado = path.join(dir, 'cerebro-legado');
mkdirSync(legado, { recursive: true });
writeFileSync(path.join(legado, '60000.md'), '# 60000 — legado\n\n## Decisões\n- decisão antiga do cérebro\n');
writeFileSync(path.join(legado, '59076.md'), '# 59076 — legado\n\n## Decisões\n- NÃO deveria sobrescrever\n');

const destino = path.join(dir, 'novo');
const migraNovo = migrateState(path.join(legado, '60000.md'), destino, '60000');
ok('migra demanda nova', migraNovo.migrated === true, migraNovo.reason);
ok('migração preserva a decisão', readFileSync(migraNovo.destination, 'utf8').includes('decisão antiga do cérebro'));
ok('migração marca a origem', readFileSync(migraNovo.destination, 'utf8').includes('## Origem'));

// o cenário real: o destino JÁ tem estado (foi gravado acima em `dir/59076.md`)
const migraExistente = migrateState(path.join(legado, '59076.md'), dir, '59076');
ok('migração de demanda existente é recusada', migraExistente.migrated === false, migraExistente.reason);
ok('recusa explica que não sobrescreve', /não sobrescrevo/.test(migraExistente.reason), migraExistente.reason);
ok(
  'estado existente intacto após recusa',
  readFileSync(path.join(dir, '59076.md'), 'utf8').includes('ignora caixa') &&
    !readFileSync(path.join(dir, '59076.md'), 'utf8').includes('NÃO deveria sobrescrever'),
);

const migraAusente = migrateState(path.join(legado, 'inexistente.md'), destino, 'x');
ok('migração de origem ausente é recusada', migraAusente.migrated === false);
ok('nada foi criado na recusa', !existsSync(migraAusente.destination));

ok(
  'estado não colide com tasks/ nem memory/',
  !statePath('.harness/state', '59076').includes('tasks') &&
    !statePath('.harness/state', '59076').includes('memory'),
  statePath('.harness/state', '59076'),
);

// ── runState × artefatos: o defeito do 61321 ─────────────────────────────
// `ai verify audit <ID> --state` gravava `pendente` e `0/0 capturas` como
// CONSTANTES, sem ler o laudo nem o resultado-ct.json. O 61321 recebeu
// "auditoria pendente · nenhum achado" com 35 capturas e 10 CTs executados.
// A trava mede a decisão DERIVADA contra o artefato, nunca a prosa.
const { deriveStateDecision, decisionMatchesArtifacts } = await import(
  path.join(RAIZ, 'dist', 'audit', 'StateDecision.js')
);

const semArtefato = deriveStateDecision({ cases: [] });
ok('sem resultado-ct.json a decisão é nao_verificado', semArtefato.decision === 'nao_verificado', semArtefato.decision);
ok('sem artefato diz o que falta', semArtefato.missing.length > 0 && /resultado-ct/.test(semArtefato.missing[0]));
ok('sem artefato não tem evidência', semArtefato.hasEvidence === false);
ok(
  'pendente não é decisão aceita',
  decisionMatchesArtifacts('pendente', semArtefato) === false,
  'pendente foi aceito — é o valor que enganou o 59076 e o 61321',
);
ok(
  'sem artefato, só nao_verificado casa',
  decisionMatchesArtifacts('nao_verificado', semArtefato) === true &&
    decisionMatchesArtifacts('approved', semArtefato) === false,
);

const comFalha = deriveStateDecision({ cases: [{ ct: 'CT-001', status: 'fail' }, { ct: 'CT-002', status: 'pass' }], inspectedCaptures: 3 });
ok('caso com falha exige changes_required', comFalha.decision === 'changes_required', comFalha.decision);
ok('a decisão nomeia o caso reprovado', /CT-001/.test(comFalha.reason), comFalha.reason);

const comInconclusivo = deriveStateDecision({ cases: [{ ct: 'CT-001', status: 'inconclusivo' }, { ct: 'CT-002', status: 'pass' }] });
ok('inconclusivo não é aprovado pleno', comInconclusivo.decision !== 'approved', comInconclusivo.decision);
ok('inconclusivo vira approved_with_restrictions', comInconclusivo.decision === 'approved_with_restrictions', comInconclusivo.decision);
ok(
  'política ligada: inconclusivo é ressalva, não changes_required (mesma leitura do laudo)',
  deriveStateDecision({ cases: [{ ct: 'CT-001', status: 'inconclusivo' }], unverifiedBlocksApproval: true }).decision === 'approved_with_restrictions',
);
ok(
  'política desligada: inconclusivo não impede aprovação',
  deriveStateDecision({ cases: [{ ct: 'CT-001', status: 'inconclusivo' }], unverifiedBlocksApproval: false }).decision === 'approved',
);

const todosPass = deriveStateDecision({ cases: [{ ct: 'CT-001', status: 'pass' }] });
ok('todos passando aprova', todosPass.decision === 'approved', todosPass.decision);
ok('capturas vêm do artefato, não de zero fixo', todosPass.inspectedCaptures === 0 && deriveStateDecision({ cases: [{ ct: 'CT-001', status: 'pass' }], inspectedCaptures: 35 }).inspectedCaptures === 35);

ok(
  'achado P1 bloqueia mesmo com casos verdes',
  deriveStateDecision({ cases: [{ ct: 'CT-001', status: 'pass' }], findingPriorities: ['P1'] }).decision === 'changes_required',
);
ok(
  'laudo vence o cálculo',
  deriveStateDecision({ cases: [{ ct: 'CT-001', status: 'pass' }], laudoDecision: 'changes_required' }).decision === 'changes_required',
);

// O estado real da 61321 é o caso de regressão: nunca mais `pendente`.
// O alvo IN é a pasta irmã do repo em ~/Documents/ai-harness; em worktree
// (ex.: /tmp/...-wt) a irmã não existe — o check roda no repo canônico.
const estadoRealCaminho = path.resolve(RAIZ, '..', 'IN', '.harness', 'state', '61321.md');
const estadoReal = existsSync(estadoRealCaminho) ? readFileSync(estadoRealCaminho, 'utf8') : '';
if (estadoReal) {
  ok('estado da 61321 não volta a `pendente`', !/auditoria `pendente`/.test(estadoReal), 'linha falsa reintroduzida');
  ok('estado da 61321 não volta a 0/0 capturas', !/0\/0 captura/.test(estadoReal), 'contagem falsa reintroduzida');
}

rmSync(dir, { recursive: true, force: true });

// ── T5: o registro do caso bate com a evidencia que existe? ───────────────
// A reauditoria do 61321 achou o resultado-ct.json contradizendo a pasta:
// CT inconclusivo com captura no disco, CT citando arquivo inexistente,
// CT citando caminho fora da auditoria e CT sem evidencia nenhuma.
const { evaluateEvidenceConsistency, evidenceFiles } = await import(
  path.join(RAIZ, 'dist', 'audit', 'EvidenceConsistency.js')
);

ok('evidenceFiles ignora texto sem .png', evidenceFiles('ver o probe').length === 0);
ok('evidenceFiles separa lista por virgula', evidenceFiles('a/ct-001-x.png, b/ct-002-y.png').length === 2);

const auditDirT = 'qa-harness/auditorias/999';
const evidT = `${auditDirT}/evidencias`;
// raiz propria da T5 (o `dir` acima ja foi removido)
const dirT5 = mkdtempSync(path.join(tmpdir(), 'harness-ev-'));
writeFileSync(path.join(dirT5, 'real.png'), 'x');
const baseT5 = {
  auditDir: auditDirT,
  root: dirT5,
  evidenceFolder: 'evidencias',
};

// (1) inconclusivo COM captura no disco → contradicao
const c1 = evaluateEvidenceConsistency({
  ...baseT5,
  cases: [{ ct: 'CT-013', status: 'inconclusivo', evidence: `real.png` }],
  captures: ['real.png'],
});
ok('T5.1 inconclusivo com captura existente vira pendencia', c1.some((g) => g.kind === 'status-vs-capture'), JSON.stringify(c1));

// (2) pass citando arquivo inexistente
const c2 = evaluateEvidenceConsistency({
  ...baseT5,
  cases: [{ ct: 'CT-002', status: 'pass', evidence: `${evidT}/ct-002-nao-existe.png` }],
  captures: [],
});
ok('T5.2 evidencia citada inexistente vira pendencia', c2.some((g) => g.kind === 'missing-evidence'), JSON.stringify(c2));

// (3) caminho fora da pasta da auditoria
const c3 = evaluateEvidenceConsistency({
  ...baseT5,
  cases: [{ ct: 'CT-001', status: 'pass', evidence: 'qa-harness/evidencias/ct-001-x.png' }],
  captures: [],
});
ok('T5.3 evidencia fora da auditoria vira pendencia', c3.some((g) => g.kind === 'outside-audit'), JSON.stringify(c3));

// (4) caso sem evidencia e sem captura
const c4 = evaluateEvidenceConsistency({
  ...baseT5,
  cases: [{ ct: 'CT-014', status: 'pass' }],
  captures: [],
});
ok('T5.4 caso sem evidencia nenhuma vira pendencia', c4.some((g) => g.kind === 'no-evidence'), JSON.stringify(c4));

// (5) registro correto nao gera pendencia
mkdirSync(path.join(dirT5, 'qa-harness/auditorias/999/evidencias'), { recursive: true });
copyFileSync(path.join(dirT5, 'real.png'), path.join(dirT5, 'qa-harness/auditorias/999/evidencias/real.png'));
const c5 = evaluateEvidenceConsistency({
  ...baseT5,
  cases: [{ ct: 'CT-002', status: 'pass', evidence: `${evidT}/real.png` }],
  captures: ['real.png'],
});
ok('T5.5 registro coerente passa limpo', c5.length === 0, JSON.stringify(c5));
ok(
  'T5.6 caso sem evidencia e sem captura e pendencia (nao passa em silencio)',
  evaluateEvidenceConsistency({
    ...baseT5,
    cases: [{ ct: 'CT-001', status: 'inconclusivo', evidence: '' }],
    captures: [],
  }).some((g) => g.kind === 'no-evidence'),
);

if (falhas.length > 0) {
  console.error(`\ncheck-audit-state: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-audit-state: tudo ok');
