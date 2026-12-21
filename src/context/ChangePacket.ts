import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import type { SpecCriterion } from '../spec/SpecDocument.js';

/**
 * ChangePacket — o pacote de evidência de uma etapa de julgamento.
 *
 * POR QUE existe: na US 70691 (21/12/2026), `ai build review 72194 --dry-run`
 * mandava ao modelo um pedido VAZIO ("Stack não identificada", raiz do
 * workspace, nenhum diff, nenhum critério). O revisor teria de descobrir tudo
 * sozinho — caro e sem garantia de olhar o que mudou. Etapa de julgamento
 * recebe do harness, de forma determinística (0 crédito), o que julgar: os
 * critérios da spec com a prova declarada e o diff do repositório.
 *
 * Genérico: o repositório vem do contrato (`repos.<nome>.path`); nada de nome
 * de produto. Teto de caracteres por arquivo e total para caber no contexto.
 */

export interface ChangePacketInput {
  /** pasta do repositório a julgar. */
  repoDir: string;
  repoName: string;
  specId?: string;
  criterios?: SpecCriterion[];
  /** pasta da spec: as decisões de desenho entram no pacote (o que é intencional). */
  specDir?: string;
  /** teto do trecho de desenho (caracteres). */
  maxDesign?: number;
  /** saídas de verificação já executadas (arquivos): o revisor não roda comandos. */
  evidence?: string[];
  /** teto total do patch (caracteres). */
  maxChars?: number;
  /** teto por arquivo (caracteres). */
  maxPerFile?: number;
}

export interface ChangePacket {
  text: string;
  files: string[];
  truncated: boolean;
}

function git(dir: string, args: string[]): string {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: 30_000, maxBuffer: 32 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : '';
}

/** Arquivos alterados (staged, não staged, novos), com o estado. */
function alterados(dir: string): { file: string; state: string }[] {
  const linhas = git(dir, ['status', '--porcelain=v1', '--untracked-files=all']).split('\n').filter(Boolean);
  return linhas.map((l) => ({ state: l.slice(0, 2).trim() || '?', file: l.slice(3).replace(/^.* -> /, '') }));
}

export function buildChangePacket(input: ChangePacketInput): ChangePacket {
  const maxChars = input.maxChars ?? 60_000;
  const maxPerFile = input.maxPerFile ?? 12_000;
  const linhas: string[] = [];
  let truncated = false;

  if (input.specId) {
    linhas.push(`## Spec ${input.specId} — critérios a julgar`);
    for (const c of input.criterios ?? []) {
      linhas.push(`- **${c.id}** — ${c.texto.replace(/\s+/g, ' ').trim()}`);
      linhas.push(`  prova declarada: ${c.prova ? `\`${c.prova}\`` : '**nenhuma**'}`);
    }
    linhas.push('');
  }

  // Decisões de desenho: sem elas o revisor aponta como defeito o que a spec
  // pediu (US 70691: "FAB acima do overlay com tour concluído" era o §6 do design).
  const desenho = input.specDir
    ? ['design.md', 'desenho.md'].map((f) => path.join(input.specDir as string, f)).find((f) => fs.existsSync(f))
    : undefined;
  if (desenho) {
    const maxDesign = input.maxDesign ?? 16_000;
    let texto = fs.readFileSync(desenho, 'utf8');
    if (texto.length > maxDesign) {
      texto = `${texto.slice(0, maxDesign)}\n… (cortado; leia ${path.basename(desenho)} se precisar)`;
      truncated = true;
    }
    linhas.push(
      `## Decisões de desenho (\`${path.basename(desenho)}\` da spec)`,
      'Comportamento descrito aqui é intencional: só aponte como defeito se o código divergir do desenho ou de um critério; se discordar do desenho, diga como risco, separado dos defeitos.',
      '',
      texto.trim(),
      '',
    );
  }

  // Evidência de execução: no modo não interativo o modelo não roda shell, então
  // sem isto ele declara "testes não verificados" e pede o que já foi feito.
  if (input.evidence?.length) {
    linhas.push('## Verificação já executada (saída real anexada pelo harness)');
    for (const arquivo of input.evidence) {
      let texto: string;
      try {
        texto = fs.readFileSync(arquivo, 'utf8');
      } catch {
        linhas.push(`- \`${arquivo}\`: **não encontrado** (não conta como evidência)`, '');
        continue;
      }
      const fim = texto.length > 4_000 ? `… (início cortado)\n${texto.slice(-4_000)}` : texto;
      linhas.push(`### \`${path.basename(arquivo)}\``, '```text', fim.trimEnd(), '```', '');
    }
  }

  const arquivos = alterados(input.repoDir);
  const branch = git(input.repoDir, ['branch', '--show-current']).trim();
  const head = git(input.repoDir, ['rev-parse', '--short', 'HEAD']).trim();
  linhas.push(`## Diff de \`${input.repoName}\` (branch \`${branch || '?'}\` @ ${head || '?'}, staged + não staged + novos)`);
  if (arquivos.length === 0) {
    linhas.push('_nenhuma alteração pendente no repositório_');
    return { text: linhas.join('\n'), files: [], truncated };
  }
  linhas.push('', '| estado | arquivo |', '| :--- | :--- |');
  for (const a of arquivos) linhas.push(`| ${a.state} | \`${a.file}\` |`);
  linhas.push('');

  let usado = 0;
  for (const a of arquivos) {
    let patch = git(input.repoDir, ['diff', 'HEAD', '--', a.file]);
    if (!patch && (a.state === '??' || a.state === 'A')) {
      try {
        const conteudo = fs.readFileSync(path.join(input.repoDir, a.file), 'utf8');
        patch = conteudo.includes('\u0000') ? '(binário)' : `+++ novo arquivo\n${conteudo}`;
      } catch {
        patch = '(ilegível)';
      }
    }
    if (patch.length > maxPerFile) {
      patch = `${patch.slice(0, maxPerFile)}\n… (cortado: ${patch.length - maxPerFile} caracteres; leia o arquivo se precisar)`;
      truncated = true;
    }
    if (usado + patch.length > maxChars) {
      linhas.push(`### \`${a.file}\`\n_(fora do pacote por limite de tamanho — leia o arquivo)_`);
      truncated = true;
      continue;
    }
    usado += patch.length;
    linhas.push(`### \`${a.file}\``, '```diff', patch.trimEnd(), '```');
  }

  return { text: linhas.join('\n'), files: arquivos.map((a) => a.file), truncated };
}

/** Pasta do repositório pelo contrato (`repos.<nome>.path`, relativo ao cwd ou absoluto). */
export function repoDirOf(cwd: string, repos: Record<string, unknown>, nome: string): string | undefined {
  const cfg = repos[nome] as { path?: unknown } | undefined;
  const p = typeof cfg?.path === 'string' ? cfg.path : nome;
  const dir = path.isAbsolute(p) ? p : path.join(cwd, p);
  return fs.existsSync(dir) ? dir : undefined;
}
