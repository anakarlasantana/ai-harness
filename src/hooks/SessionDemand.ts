import fs from 'node:fs';
import path from 'node:path';
import { harnessSpecDir, KIRO_SPEC_DIR } from '../spec/SpecPaths.js';

/**
 * SessionDemand — a qual DEMANDA a conversa do chat pertence (MON-009 CA-1).
 *
 * POR QUE existe: medido em 23/12/2026 — a sessão aprovou a spec 73737 e criou o
 * código, mas o monitor mostrava só o id da conversa (`a2d265d1…`): os eventos
 * do chat e a linha do tempo da demanda nunca se encontravam.
 *
 * O vínculo só nasce de EVIDÊNCIA explícita:
 *   1. comando `ai … <id>` onde `<id>` é uma spec que existe no alvo;
 *   2. escrita/edição dentro da pasta `spec/<ID>-<slug>/`.
 * Ler ou listar OUTRA spec não vincula. Uma sessão pode trocar de demanda e os
 * eventos antigos não são reescritos. 0 crédito; só lê JSON e pasta.
 */

/** Onde o vínculo da sessão mora (por alvo, fora do git). */
export function demandLinksPath(cwd: string): string {
  return path.join(cwd, '.harness', 'state', 'session-demand.json');
}

/** Pastas de spec do alvo: a do harness (`demands.specDir`) e a do Kiro IDE. */
function specRoots(cwd: string): string[] {
  return [harnessSpecDir(cwd), path.resolve(cwd, KIRO_SPEC_DIR)];
}

/**
 * Ids de spec que existem no alvo (pasta `<ID>-<slug>` com `requisito.md` ou
 * `<slug>/requirements.md` no formato do Kiro). Lido do disco, sem cache.
 */
export function knownSpecIds(cwd: string): Set<string> {
  const ids = new Set<string>();
  for (const base of specRoots(cwd)) {
    let entradas: fs.Dirent[] = [];
    try {
      entradas = fs.readdirSync(base, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entradas) {
      if (!e.isDirectory()) continue;
      const dir = path.join(base, e.name);
      const temHarness = fs.existsSync(path.join(dir, 'requisito.md'));
      const temKiro = fs.existsSync(path.join(dir, 'requirements.md'));
      if (!temHarness && !temKiro) continue;
      // `<ID>-<slug>`: o id são os segmentos iniciais que NÃO começam em letra
      // minúscula (números/MAIÚSCULA, ex.: `DEM-042`, `73737`); o slug começa no
      // primeiro segmento em minúscula (`o`, `esc`...). Medido: id só com número.
      const segs = e.name.split('-');
      let n = 0;
      while (n < segs.length && !/^[a-z]/.test(segs[n]!)) n++;
      ids.add(n > 0 ? segs.slice(0, n).join('-') : e.name);
    }
  }
  return ids;
}

/** Flags cujo próximo argumento é valor, não id de demanda. */
const FLAGS_COM_VALOR = new Set([
  '--spec', '--dir', '--branch', '--iteration', '--repo', '--agentes', '--tema', '--largura',
  '--provider', '--templates', '--max-iterations', '--por', '--motivo', '--demand',
]);

/** Subcomandos que só LEEM: nunca criam vínculo com uma demanda. */
const SUBCOMANDOS_LEITURA = new Set(['list', 'show', 'review', 'proofs', 'help']);

/**
 * Quebra um texto de shell em comandos, em TEXTO (o redirecionamento importa:
 * `echo x > f` é escrita). Respeita aspas simples/duplas.
 */
export function splitShellText(text: string): string[] {
  const out: string[] = [];
  let atual = '';
  let quote: "'" | '"' | null = null;
  const fecha = (): void => {
    const t = atual.trim();
    atual = '';
    if (t) out.push(t);
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === quote) quote = null;
      atual += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      atual += c;
      continue;
    }
    if (c === '\\' && i + 1 < text.length) {
      atual += c + text[++i]!;
      continue;
    }
    if ((c === '&' && text[i + 1] === '&') || (c === '|' && text[i + 1] === '|')) {
      fecha();
      i++;
      continue;
    }
    if (c === ';' || c === '\n' || c === '|') {
      fecha();
      continue;
    }
    if (c === '&' && (i + 1 >= text.length || text[i + 1] !== '>')) {
      fecha();
      continue;
    }
    atual += c;
  }
  fecha();
  return out;
}

/** Tokeniza um comando simples (aspas removidas; redirecionamentos descartados). */
function tokenize(cmd: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: "'" | '"' | null = null;
  let tem = false;
  const push = (): void => {
    if (tem) out.push(cur);
    cur = '';
    tem = false;
  };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]!;
    if (quote) {
      if (c === quote) quote = null;
      else cur += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      tem = true;
      continue;
    }
    if (c === ' ' || c === '\t') {
      push();
      continue;
    }
    if (c === '>' || c === '<') {
      push();
      // descarta o alvo do redirecionamento (2>&1, > arquivo, < entrada)
      while (i + 1 < cmd.length && cmd[i + 1] !== ' ' && cmd[i + 1] !== '\t') i++;
      continue;
    }
    cur += c;
    tem = true;
  }
  push();
  return out;
}

/** Quebra e tokeniza cada comando do texto de shell. */
export function splitShellCommands(text: string): string[][] {
  return splitShellText(text).map(tokenize);
}

/** Remove prefixos `A=B` (ambiente) e devolve o comando em si (nome + args). */
function comandoDe(tokens: string[]): { nome: string; args: string[] } | null {
  let i = 0;
  while (i < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i]!)) i++;
  if (i >= tokens.length) return null;
  return { nome: path.basename(tokens[i]!), args: tokens.slice(i + 1) };
}



/**
 * Ids de demanda que um comando shell VINCULA (chamada `ai` a uma spec que
 * existe no alvo). `spec list|show|review|proofs` e `--help` não vinculam.
 */
export function demandFromCommand(command: string, known: Set<string>): string[] {
  const ids: string[] = [];
  for (const tokens of splitShellCommands(command)) {
    const c = comandoDe(tokens);
    if (!c || (c.nome !== 'ai' && c.nome !== 'ai-harness')) continue;
    const args = c.args;
    if (args.length === 0) continue;
    // `--help` de qualquer forma (antes ou depois do subcomando) não vincula.
    if (args.includes('--help') || args.includes('-h')) continue;
    // Subcomando: primeiro token que não é flag nem valor de flag.
    let sub = '';
    for (let i = 0; i < args.length; i++) {
      const a = args[i]!;
      if (a.startsWith('-')) {
        if (FLAGS_COM_VALOR.has(a)) i++;
        continue;
      }
      sub = a;
      break;
    }
    if (!sub || SUBCOMANDOS_LEITURA.has(sub)) continue;
    // Candidatos a id: todo argumento que não é flag nem valor de flag; MAIS o
    // valor de `--spec` (medido: `ai build review … --spec 73737` vincula).
    for (let i = 0; i < args.length; i++) {
      const a = args[i]!;
      if (a.startsWith('-')) {
        if (FLAGS_COM_VALOR.has(a)) {
          const valor = args[i + 1];
          if (a === '--spec' && valor && known.has(valor) && !ids.includes(valor)) ids.push(valor);
          i++;
        }
        continue;
      }
      if (a === sub) continue;
      if (known.has(a) && !ids.includes(a)) ids.push(a);
    }
  }
  return ids;
}

/**
 * Id da demanda quando o caminho escrito/editado está DENTRO de
 * `spec/<ID>-<slug>/` (requisito.md, tasks.md, design.md...). Fora de `spec/`: null.
 */
export function demandFromPath(cwd: string, target: string, known: Set<string>): string | null {
  if (!target) return null;
  for (const base of specRoots(cwd)) {
    const abs = path.resolve(cwd, target);
    if (!abs.startsWith(base + path.sep)) continue;
    const pasta = abs.slice(base.length + 1).split(path.sep)[0]!;
    if (!fs.existsSync(path.join(base, pasta))) continue;
    for (const id of known) {
      if (pasta === id || pasta.startsWith(`${id}-`)) return id;
    }
  }
  return null;
}

/**
 * Vínculo atual de uma sessão (`sessionId` → id de demanda). Tolerante a
 * arquivo ausente/corrompido: devolve null.
 */
export function linkedDemand(cwd: string, sessionId: string | undefined): string | null {
  if (!sessionId) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(demandLinksPath(cwd), 'utf8')) as Record<string, unknown>;
    const v = raw?.[sessionId];
    return typeof v === 'string' && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
}

/** Grava o vínculo (best-effort; nunca derruba o hook). */
export function linkDemand(cwd: string, sessionId: string | undefined, demandId: string): void {
  if (!sessionId || !demandId) return;
  try {
    const p = demandLinksPath(cwd);
    let atual: Record<string, string> = {};
    try {
      atual = JSON.parse(fs.readFileSync(p, 'utf8')) as Record<string, string>;
    } catch {
      atual = {};
    }
    if (atual[sessionId] === demandId) return;
    atual[sessionId] = demandId;
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, `${JSON.stringify(atual, null, 2)}\n`, 'utf8');
  } catch {
    // vínculo é observabilidade; nunca derruba a sessão
  }
}
