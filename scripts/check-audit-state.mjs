#!/usr/bin/env node
/**
 * check-audit-state.mjs — o estado por demanda não pode perder decisão.
 *
 * Prova o que importa: append não apaga, replace troca só a seção pedida,
 * migração nunca sobrescreve destino, e o arquivo é ida-e-volta estável.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

rmSync(dir, { recursive: true, force: true });

if (falhas.length > 0) {
  console.error(`\ncheck-audit-state: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-audit-state: tudo ok');
