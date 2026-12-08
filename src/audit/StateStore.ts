import fs from 'node:fs';
import path from 'node:path';

/**
 * StateStore — o que ficou e o que fazer agora, por demanda.
 *
 * DECISÃO DE ARQUITETURA (tomada nesta sessão): o estado mora em
 * `.harness/state/<ID>.md`, **não** no diretório de um agente específico.
 * Motivo: é o mesmo dado que o `ExecutionRecord` já guarda em
 * `.harness/tasks/<id>.json` — separar em dois lugares cria duas verdades, e o
 * agente lê a errada metade das vezes. Aqui há três arquivos, três donos:
 *
 *   .harness/state/<ID>.md      ← humano + agente (branch, decisões, próximo passo)
 *   .harness/tasks/<id>.json    ← só a máquina (trace, testRuns)
 *   .harness/memory/lessons/    ← lições (LessonStore)
 *
 * O arquivo é **append-only por seção**: atualizar não apaga o histórico, e
 * "Decisão registrada não se rediscute" só funciona se a decisão ficar lá.
 */

export interface StateSections {
  title: string;
  /** Linhas antes da primeira seção (tasks, branch). */
  header: string[];
  /** `Decisões`, `Pendências`, `Última execução`... na ordem em que estavam. */
  sections: { name: string; body: string[] }[];
}

/** Lê o markdown de estado em seções de nível 2. */
export function parseState(texto: string): StateSections {
  const linhas = texto.split('\n');
  const header: string[] = [];
  const sections: { name: string; body: string[] }[] = [];
  let title = '';
  let atual: { name: string; body: string[] } | null = null;

  for (const linha of linhas) {
    const h1 = /^#\s+(.+)$/.exec(linha);
    if (h1?.[1] && !title) {
      title = h1[1].trim();
      continue;
    }

    const h2 = /^##\s+(.+)$/.exec(linha);
    if (h2?.[1]) {
      atual = { name: h2[1].trim(), body: [] };
      sections.push(atual);
      continue;
    }

    if (atual) atual.body.push(linha);
    else header.push(linha);
  }

  return { title, header: trimVazio(header), sections };
}

/** Serializa de volta preservando a ordem das seções. */
export function serializeState(state: StateSections): string {
  const l: string[] = [];
  l.push(`# ${state.title}`);
  l.push('');
  for (const h of trimVazio(state.header)) l.push(h);
  for (const s of state.sections) {
    l.push('');
    l.push(`## ${s.name}`);
    for (const b of trimVazio(s.body)) l.push(b);
  }
  return l.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

function trimVazio(linhas: string[]): string[] {
  const copia = [...linhas];
  while (copia.length > 0 && (copia[0] ?? '').trim() === '') copia.shift();
  while (copia.length > 0 && (copia[copia.length - 1] ?? '').trim() === '') copia.pop();
  return copia;
}

/** Acrescenta uma linha ao fim de uma seção (cria se não existir). */
export function appendToSection(state: StateSections, secao: string, linha: string): StateSections {
  const sections = state.sections.map((s) => ({ ...s, body: [...s.body] }));
  const alvo = sections.find((s) => s.name.toLowerCase() === secao.toLowerCase());

  if (alvo) {
    alvo.body.push(linha);
  } else {
    sections.push({ name: secao, body: [linha] });
  }

  return { ...state, sections };
}

/**
 * Troca o conteúdo de uma seção (ex.: "Última execução" — o modelo do alvo
 * pede substituição, não acúmulo).
 */
export function replaceSection(state: StateSections, secao: string, linhas: string[]): StateSections {
  const sections = state.sections.map((s) => ({ ...s, body: [...s.body] }));
  const alvo = sections.find((s) => s.name.toLowerCase() === secao.toLowerCase());

  if (alvo) alvo.body = [...linhas];
  else sections.push({ name: secao, body: [...linhas] });

  return { ...state, sections };
}

/** Lê a seção como texto (vazio se não existir). */
export function readSection(state: StateSections, secao: string): string {
  const alvo = state.sections.find((s) => s.name.toLowerCase() === secao.toLowerCase());
  return alvo ? trimVazio(alvo.body).join('\n') : '';
}

/** Caminho do arquivo de estado para uma demanda. */
export function statePath(dir: string, id: string): string {
  return path.join(dir, `${id}.md`);
}

/** Carrega (ou cria o esqueleto com o template). */
export function loadState(dir: string, id: string, template = ''): { state: StateSections; existed: boolean } {
  const arquivo = statePath(dir, id);
  if (fs.existsSync(arquivo)) {
    return { state: parseState(fs.readFileSync(arquivo, 'utf8')), existed: true };
  }

  const base = template
    ? template.replace(/\{id\}/g, id)
    : `# ${id}\n\n## Decisões\n\n## Pendências\n\n## Última execução\n`;
  return { state: parseState(base), existed: false };
}

/** Grava criando o diretório. Devolve o caminho escrito. */
export function saveState(dir: string, id: string, state: StateSections): string {
  fs.mkdirSync(dir, { recursive: true });
  const arquivo = statePath(dir, id);
  fs.writeFileSync(arquivo, serializeState(state), 'utf8');
  return arquivo;
}

/**
 * Importa um estado legado (`--migrate-state`).
 *
 * Só copia se o destino **não existir**: sobrescrever estado é destruir
 * decisão registrada. O que já foi importado fica marcado no cabeçalho.
 */
export function migrateState(
  origem: string,
  dir: string,
  id: string,
): { migrated: boolean; reason: string; destination: string } {
  const destino = statePath(dir, id);

  if (!fs.existsSync(origem)) {
    return { migrated: false, reason: `origem não existe: ${origem}`, destination: destino };
  }
  if (fs.existsSync(destino)) {
    return { migrated: false, reason: `destino já existe (não sobrescrevo estado): ${destino}`, destination: destino };
  }

  const conteudo = fs.readFileSync(origem, 'utf8');
  const importado = appendToSection(
    parseState(conteudo),
    'Origem',
    `importado de \`${origem}\` em ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
  );

  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(destino, serializeState(importado), 'utf8');
  return { migrated: true, reason: 'importado', destination: destino };
}