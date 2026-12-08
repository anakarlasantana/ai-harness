import fs from 'node:fs';
import path from 'node:path';
import type { z } from 'zod';
import { log } from '../core/logger.js';
import {
  LessonRecordFile,
  lessonId,
  lessonKey,
  type LessonFront,
  type PreventionSchema,
} from './LessonRecord.js';

/**
 * LessonStore — captura e mantém a memória de erros do repositório.
 *
 * Layout (declarado em `.harness/context.json → lessons`):
 *   .harness/memory/lessons/<ID>.md   → detalhe (artefato de máquina)
 *   .harness/memory/LESSONS.md        → índice legível (versionado)
 *
 * Regra SRE: sem `prevencao` a lição nasce `incompleta`. Ela é registrada (o
 * aprendizado não se perde), mas não é injetada no prompt até apontar o que
 * impede a repetição.
 */

export interface LessonStoreOptions {
  dir?: string;
  indexPath?: string;
  /** Após N ocorrências a lição é candidata a virar regra. */
  promoteAfterOccurrences?: number;
}

export interface CaptureLessonInput {
  sintoma: string;
  causaRaiz: string;
  origem?: string;
  arquivos?: string[];
  tags?: string[];
  prevencao?: z.infer<typeof PreventionSchema>;
}

const DEFAULT_DIR = '.harness/memory/lessons';
const DEFAULT_INDEX = '.harness/memory/LESSONS.md';

export class LessonStore {
  private readonly root: string;
  private readonly dir: string;
  private readonly indexPath: string;
  private readonly promoteAfter: number;

  constructor(cwd: string, options: LessonStoreOptions = {}) {
    this.root = cwd;
    this.dir = path.join(cwd, options.dir ?? DEFAULT_DIR);
    this.indexPath = path.join(cwd, options.indexPath ?? DEFAULT_INDEX);
    this.promoteAfter = options.promoteAfterOccurrences ?? 3;
  }

  /** Todas as lições em disco (ordem alfabética de id). */
  all(): { file: LessonRecordFile; front: LessonFront }[] {
    let arquivos: string[] = [];

    try {
      arquivos = fs.readdirSync(this.dir).filter((f) => /^LES-.*\.md$/.test(f)).sort();
    } catch {
      return [];
    }

    const out: { file: LessonRecordFile; front: LessonFront }[] = [];

    for (const nome of arquivos) {
      const file = new LessonRecordFile(path.join(this.dir, nome));
      try {
        out.push({ file, front: file.read().front });
      } catch (err) {
        log.warn(`LessonStore: ignorando ${nome} (${(err as Error).message})`);
      }
    }

    return out;
  }

  /** Lições que podem ser injetadas no prompt (ativas ou promovidas). */
  active(): { file: LessonRecordFile; front: LessonFront }[] {
    return this.all().filter((l) => l.front.estado === 'ativa' || l.front.estado === 'promovida');
  }

  /** Lições que já atingiram o limiar de promoção. */
  promotionCandidates(): LessonFront[] {
    return this.active()
      .map((l) => l.front)
      .filter((f) => f.ocorrencias >= this.promoteAfter && !f.promovida_para);
  }

  /** Caminho relativo do índice (para mensagens de CLI). */
  get indexFile(): string {
    return path.relative(this.root, this.indexPath);
  }

  /**
   * Captura uma lição. Se já existe a mesma causa raiz + arquivos, apenas
   * incrementa `ocorrencias` (dedupe do ExpeL) e devolve `repetida: true`.
   */
  capture(input: CaptureLessonInput): { id: string; repetida: boolean; estado: LessonFront['estado'] } {
    fs.mkdirSync(this.dir, { recursive: true });

    const chave = lessonKey({ causa_raiz: input.causaRaiz, arquivos: input.arquivos ?? [] });
    const existente = this.all().find((l) => lessonKey(l.front) === chave);

    if (existente) {
      const body = existente.file.read().body;
      existente.front.ocorrencias += 1;
      existente.file.write(existente.front, body);
      this.rewriteIndex();
      return { id: existente.front.id, repetida: true, estado: existente.front.estado };
    }

    const id = lessonId(input.sintoma, new Date().getFullYear());
    const front: LessonFront = {
      id,
      origem: input.origem,
      sintoma: input.sintoma,
      causa_raiz: input.causaRaiz,
      arquivos: input.arquivos ?? [],
      tags: input.tags ?? [],
      prevencao: input.prevencao,
      ocorrencias: 1,
      estado: input.prevencao ? 'ativa' : 'incompleta',
      criada_em: new Date().toISOString().slice(0, 10),
    };

    const corpo = [
      '',
      '## Sintoma',
      input.sintoma,
      '',
      '## Causa raiz',
      input.causaRaiz,
      '',
      '## Prevenção',
      input.prevencao
        ? `- ${input.prevencao.tipo}: \`${input.prevencao.referencia}\``
        : '_(pendente — lição incompleta não é injetada no contexto)_',
      '',
    ].join('\n');

    new LessonRecordFile(path.join(this.dir, `${id}.md`)).write(front, corpo);
    this.rewriteIndex();

    return { id, repetida: false, estado: front.estado };
  }

  /** Marca a lição como recuperada (alimenta a política de retenção). */
  touch(id: string): void {
    const alvo = this.all().find((l) => l.front.id === id);
    if (!alvo) return;

    const body = alvo.file.read().body;
    alvo.front.ultima_retrieval = new Date().toISOString().slice(0, 10);
    alvo.file.write(alvo.front, body);
  }

  /** Reescreve o índice legível (versionado no git). */
  rewriteIndex(): void {
    const licoes = this.all().map((l) => l.front);

    const linhas: string[] = [
      '# Lições aprendidas — workspace /IN',
      '',
      '> Gerado por `ai ops lessons`. **Versionado de propósito**: é conhecimento',
      '> do time, não artefato de execução. O detalhe fica em `lessons/` (fora do git).',
      '',
      `Total: ${licoes.length} · ativas: ${licoes.filter((l) => l.estado === 'ativa').length} · ` +
        `incompletas: ${licoes.filter((l) => l.estado === 'incompleta').length} · ` +
        `promovidas: ${licoes.filter((l) => l.estado === 'promovida').length}`,
      '',
      '| ID | Estado | Ocorr. | Sintoma | Prevenção |',
      '| :--- | :--- | ---: | :--- | :--- |',
    ];

    for (const l of licoes) {
      const prevencao = l.prevencao
        ? `${l.prevencao.tipo}: \`${l.prevencao.referencia}\``
        : '_pendente_';
      linhas.push(`| ${l.id} | ${l.estado} | ${l.ocorrencias} | ${l.sintoma} | ${prevencao} |`);
    }

    if (licoes.length === 0) linhas.push('| — | — | 0 | _(nenhuma lição registrada)_ | — |');

    linhas.push('');

    fs.mkdirSync(path.dirname(this.indexPath), { recursive: true });
    fs.writeFileSync(this.indexPath, linhas.join('\n'), 'utf8');
  }
}
