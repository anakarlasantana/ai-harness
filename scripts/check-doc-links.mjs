#!/usr/bin/env node
/**
 * check-doc-links.mjs — regra que cita o que não existe reprova (doc-gardening, 0 crédito).
 *
 * Caso real (IN, 22/12/2026): link `.kiro/skills` quebrado, regra citando agente apagado e hook
 * citando steering renomeado. Mutação: o mesmo arquivo com o caminho certo passa; placeholder
 * (`<ID>`, `{id}`, glob) e prefixo ignorado não contam.
 */
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { evaluateDocLinks, renderDocLinks } = await import(path.join(RAIZ, 'dist', 'verify', 'DocLinks.js'));

const falhas = [];
const ok = (nome, cond, det = '') => (cond ? console.log(`  ok   ${nome}`) : falhas.push(`${nome}${det ? ` — ${det}` : ''}`));

const w = mkdtempSync(path.join(os.tmpdir(), 'docs-'));
mkdirSync(path.join(w, 'ai', 'rules'), { recursive: true });
mkdirSync(path.join(w, 'agents'), { recursive: true });
writeFileSync(path.join(w, 'ai', 'rules', 'existe.md'), 'x');
writeFileSync(path.join(w, 'agents', 'code-reviewer.json'), '{}');
writeFileSync(path.join(w, 'AGENTS.md'), [
  'Veja `ai/rules/existe.md`.',                         // ok
  'Passo a passo em `ai/rules/sumiu.md`.',              // quebrado
  'Spec em `spec/<ID>-<slug>/requisito.md`.',           // placeholder: ignora
  'Pacote em `{audit}/pacote/x.html`.',                 // placeholder: ignora
  'Rode `kiro-cli chat --agent code-reviewer`.',        // ok
  'Rode `kiro-cli chat --agent developer/code-reviewer`.', // agente quebrado
  'Backup em `/tmp/x.tgz` e `~/y.md`.',                 // prefixo ignorado
  '[guia](docs/guia.md)',                               // link md quebrado
  'Mesma citação: [`docs/guia.md`](docs/guia.md)',        // crase + link na mesma linha
].join('\n'));
symlinkSync('../nao-existe', path.join(w, 'ai', 'skills'));
mkdirSync(path.join(w, 'ai', 'rules', 'manual'));
symlinkSync('rules/manual', path.join(w, 'ai', 'comandos')); // link válido para diretório

const policy = { scan: ['AGENTS.md', 'ai/**/*.md', 'ai/*'], ignore: [], agentsDir: 'agents', ignorePrefixes: ['~/', '/tmp/', 'http://', 'https://'] };
const gaps = evaluateDocLinks(w, policy);
const tem = (ref) => gaps.some((g) => g.ref === ref);

ok('caminho citado inexistente reprova', tem('ai/rules/sumiu.md'));
ok('mutação: caminho que existe não reprova', !tem('ai/rules/existe.md'));
ok('placeholder <ID> não conta', !gaps.some((g) => g.ref.includes('<ID>')));
ok('placeholder {audit} não conta', !gaps.some((g) => g.ref.includes('{audit}')));
ok('agente inexistente reprova', tem('developer/code-reviewer'));
ok('mutação: agente que existe não reprova', !tem('code-reviewer'));
ok('prefixo ignorado não conta', !tem('/tmp/x.tgz') && !tem('~/y.md'));
ok('link markdown quebrado reprova', tem('docs/guia.md'));
ok('link simbólico quebrado reprova', gaps.some((g) => g.detail === 'link simbólico quebrado'));
ok('aponta arquivo e linha', gaps.find((g) => g.ref === 'ai/rules/sumiu.md')?.line === 2);
ok('render traz como corrigir', /como corrigir/.test(renderDocLinks(gaps)));
ok('sem gaps: render ok', /nenhum/.test(renderDocLinks([])));
ok('crase + link na mesma linha conta uma vez', gaps.filter((g) => g.ref === 'docs/guia.md' && g.line === 9).length === 1);
ok('total exato (sem falso positivo)', gaps.length === 5, JSON.stringify(gaps.map((g) => g.ref)));

// ── raízes extras, saída gerada e o mesmo arquivo por dois caminhos ──
mkdirSync(path.join(w, 'repo-a', 'docs'), { recursive: true });
writeFileSync(path.join(w, 'repo-a', 'docs', 'ARCH.md'), 'x');
mkdirSync(path.join(w, 'adapter'), { recursive: true });
writeFileSync(path.join(w, 'ai', 'rules', 'r.md'), 'Veja `docs/ARCH.md` e gere `tasks/plan.md`; antigo `docs/velho.md`.');
symlinkSync('../ai/rules/r.md', path.join(w, 'adapter', 'r.md'));
const p2 = { ...policy, scan: ['ai/rules/r.md', 'adapter/*'], agentsDir: undefined };
const semExtras = evaluateDocLinks(w, p2).map((g) => g.ref);
ok('sem alsoResolveIn: caminho do repo acusa', semExtras.includes('docs/ARCH.md'));
const comExtras = evaluateDocLinks(w, { ...p2, alsoResolveIn: ['repo-a'], ignoreRefs: ['tasks/*.md'] });
ok('alsoResolveIn acha o caminho no repo', !comExtras.some((g) => g.ref === 'docs/ARCH.md'));
ok('ignoreRefs libera saída gerada', !comExtras.some((g) => g.ref === 'tasks/plan.md'));
ok('mutação: o quebrado de verdade continua', comExtras.some((g) => g.ref === 'docs/velho.md'));
ok('arquivo lido por link e por fonte conta uma vez', comExtras.filter((g) => g.ref === 'docs/velho.md').length === 1, JSON.stringify(comExtras));

if (falhas.length) { console.error(`\n✗ check:doc-links — ${falhas.length} falha(s)`); for (const f of falhas) console.error(`  - ${f}`); process.exit(1); }
console.log('\n✓ check:doc-links');
