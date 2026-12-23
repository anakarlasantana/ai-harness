import fs from 'node:fs';
import path from 'node:path';
import { globToRegExp, matchesAny } from './DiffSource.js';

/**
 * DocLinks — regra que aponta para arquivo que não existe é regra que não existe.
 *
 * Origem (22/12/2026, workspace IN): depois de mover regras e agentes, sobraram o link
 * `.kiro/skills` quebrado, regras citando agentes apagados e hooks citando um steering
 * renomeado. Nada reprovava. A OpenAI resolve isso com um agente de "doc-gardening"; aqui é
 * um sensor determinístico (0 crédito).
 *
 * Mede, nos arquivos que o alvo declara:
 *   1. link simbólico quebrado;
 *   2. caminho citado (`` `a/b.md` ``, `[x](a/b.md)`, `file://…`, `#[[file:…]]`) que não existe;
 *   3. agente citado (`` `--agent nome` ``, `"nome"` em `availableAgents`) sem arquivo em `agentsDir`.
 *
 * Genérico: só resolve caminho relativo ao arquivo, à raiz ou absoluto. Não sabe de produto.
 */

export interface DocLinksPolicy {
  scan: string[];
  ignore: string[];
  agentsDir?: string;
  ignorePrefixes: string[];
  /**
   * Outras raízes onde um caminho citado pode existir (repos do workspace, o próprio harness).
   * Regra do workspace cita `docs/ARCHITECTURE.md` do repo, não da raiz.
   */
  alsoResolveIn?: string[];
  /** Globs de caminho citado que não precisam existir: saída que um comando CRIA (`tasks/plan.md`). */
  ignoreRefs?: string[];
}

export interface DocLinkGap {
  file: string;
  line: number;
  ref: string;
  detail: string;
}

/** Arquivos do workspace que casam os globs (sem seguir `node_modules` e `.git`). */
function listar(root: string, globs: string[], ignore: string[]): string[] {
  const res = globs.map(globToRegExp);
  const out: string[] = [];
  const walk = (dir: string): void => {
    let entradas: fs.Dirent[] = [];
    try {
      entradas = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entradas) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const abs = path.join(dir, e.name);
      const rel = path.relative(root, abs).split(path.sep).join('/');
      if (matchesAny(rel, ignore)) continue;
      if (e.isDirectory()) walk(abs);
      else if (res.some((r) => r.test(rel))) out.push(rel);
      else if (e.isSymbolicLink()) {
        // link para diretório que não existe: `isDirectory` é false; confere pelo glob também
        if (res.some((r) => r.test(rel))) out.push(rel);
      }
    }
  };
  walk(root);
  return out;
}

/** Links simbólicos quebrados nos diretórios dos globs (ex.: `.kiro/skills -> ../.agents/skills`). */
function linksQuebrados(root: string, globs: string[]): DocLinkGap[] {
  const dirs = new Set<string>();
  for (const g of globs) {
    const fixo = g.split('/').filter((p) => !/[*?{]/.test(p));
    const ate = g.split('/').findIndex((p) => /[*?{]/.test(p));
    const base = ate === -1 ? path.dirname(g) : fixo.slice(0, ate).join('/');
    dirs.add(base || '.');
  }
  const gaps: DocLinkGap[] = [];
  for (const d of dirs) {
    const abs = path.join(root, d);
    let entradas: fs.Dirent[] = [];
    try {
      entradas = fs.readdirSync(abs, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entradas) {
      if (!e.isSymbolicLink()) continue;
      const p = path.join(abs, e.name);
      if (!fs.existsSync(p)) {
        gaps.push({ file: path.relative(root, p), line: 0, ref: fs.readlinkSync(p), detail: 'link simbólico quebrado' });
      }
    }
  }
  return gaps;
}

const PADROES_CAMINHO = [
  /`((?:\.{1,2}\/|\/|[\w.-]+\/)[\w./@-]*\.(?:md|mdc|json|jsonc|sh|mjs|ts|js|ya?ml|sql|py))`/g,
  /\]\(((?!https?:|#|mailto:)[^)\s]+\.(?:md|json|sh|ts|yml|yaml))\)/g,
  /file:\/\/((?:\/|\.)[^\s"')]+)/g,
  /#\[\[file:([^\]:]+)/g,
];

function resolver(root: string, arquivo: string, ref: string, extras: string[]): string[] {
  const limpo = ref.replace(/[#?].*$/, '');
  if (path.isAbsolute(limpo)) return [limpo];
  return [
    path.resolve(path.dirname(path.join(root, arquivo)), limpo),
    path.resolve(root, limpo),
    ...extras.map((r) => path.resolve(root, r, limpo)),
  ];
}

export function evaluateDocLinks(root: string, policy: DocLinksPolicy): DocLinkGap[] {
  const gaps: DocLinkGap[] = [...linksQuebrados(root, policy.scan)];
  const agentes = policy.agentsDir ? path.join(root, policy.agentsDir) : null;

  const extras = policy.alsoResolveIn ?? [];
  const lidos = new Set<string>();

  for (const arquivo of listar(root, policy.scan, policy.ignore)) {
    const abs = path.join(root, arquivo);
    // O mesmo arquivo por dois caminhos (link do provider → fonte neutra) é medido uma vez.
    let real = abs;
    try {
      real = fs.realpathSync(abs);
    } catch {
      continue;
    }
    if (lidos.has(real)) continue;
    lidos.add(real);
    // Link para diretório (ex.: `.kiro/steering/comandos -> ai/rules/manual/comandos`) não é lido:
    // o alvo já varre o destino pelos próprios globs, e seguir o link poderia entrar em ciclo.
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    const linhas = fs.readFileSync(abs, 'utf8').split('\n');

    linhas.forEach((texto, i) => {
      for (const re of PADROES_CAMINHO) {
        re.lastIndex = 0;
        for (const m of texto.matchAll(re)) {
          const ref = m[1]!;
          if (policy.ignorePrefixes.some((p) => ref.startsWith(p))) continue;
          if (/[<>{}*$]/.test(ref)) continue; // placeholder (`<ID>`, `{id}`, glob, variável)
          if (matchesAny(ref.replace(/^\.\//, ''), policy.ignoreRefs ?? [])) continue;
          if (resolver(root, arquivo, ref, extras).some((c) => fs.existsSync(c))) continue;
          gaps.push({ file: arquivo, line: i + 1, ref, detail: 'caminho citado não existe' });
        }
      }

      if (agentes) {
        for (const m of texto.matchAll(/--agent\s+([\w/.-]+)/g)) {
          const nome = m[1]!.replace(/\.json$/, '');
          if (/[<>{}]/.test(nome)) continue;
          if (fs.existsSync(path.join(agentes, `${nome}.json`))) continue;
          gaps.push({ file: arquivo, line: i + 1, ref: nome, detail: `agente citado não existe em ${policy.agentsDir}` });
        }
      }
    });
  }

  // A mesma citação em crase e em link na mesma linha é uma referência só.
  const vistos = new Set<string>();
  return gaps.filter((g) => {
    const chave = `${g.file}:${g.line}:${g.ref}`;
    if (vistos.has(chave)) return false;
    vistos.add(chave);
    return true;
  });
}

export function renderDocLinks(gaps: DocLinkGap[]): string {
  if (gaps.length === 0) return '✓ documentação: nenhum caminho ou agente quebrado';
  const l = [`⛔ documentação: ${gaps.length} referência(s) quebrada(s)`];
  for (const g of gaps) l.push(`  - ${g.file}${g.line ? `:${g.line}` : ''} → ${g.ref} (${g.detail})`);
  l.push('      → como corrigir: atualize a referência para o caminho/agente atual ou remova a citação');
  return l.join('\n');
}
