import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { z } from 'zod';

/**
 * Lição aprendida — a memória que impede o mesmo erro de acontecer duas vezes.
 *
 * FUNDAMENTO (ver docs/memoria-de-erros.md):
 * - **Reflexion**: o feedback vira texto de reflexão guardado em memória;
 * - **ExpeL**: insights são destilados e ganham peso por recorrência;
 * - **SRE postmortem**: lição sem *action item* verificável não impede nada.
 *
 * Por isso `prevencao` é obrigatória: uma lição só vale se apontar o que
 * impede a repetição (teste, regra, guard ou tipo).
 */

export const LESSON_STATES = ['incompleta', 'ativa', 'promovida', 'aposentada'] as const;
export type LessonState = (typeof LESSON_STATES)[number];

/** O que efetivamente impede a repetição do erro. */
export const PREVENTION_KINDS = ['teste', 'regra', 'guard', 'tipo'] as const;
export type PreventionKind = (typeof PREVENTION_KINDS)[number];

export const PreventionSchema = z.object({
  tipo: z.enum(PREVENTION_KINDS),
  /** `arquivo:linha`, caminho de teste ou chave de regra. */
  referencia: z.string().min(1),
  /** `YYYY-MM-DD` em que a prevenção foi verificada em execução. */
  verificado_em: z.string().optional(),
});

export const LessonFrontSchema = z
  .object({
    id: z.string().min(1),
    /** De onde veio: `RW-2026-007`, `QA-<task>`, `<ID>` da HU. */
    origem: z.string().optional(),
    /** Uma frase: o que se observa quando o erro acontece. */
    sintoma: z.string().min(1),
    /** A causa, não o lugar: "cache ausente por chave X", não "arquivo Y". */
    causa_raiz: z.string().min(1),
    /** Arquivos que participam do erro (base para recuperação). */
    arquivos: z.array(z.string()).default([]),
    tags: z.array(z.string()).default([]),
    prevencao: PreventionSchema.optional(),
    /** Quantas vezes a mesma causa raiz reapareceu (ExpeL). */
    ocorrencias: z.number().int().positive().default(1),
    /** Para onde foi promovida quando virou regra. */
    promovida_para: z.enum(['regra', 'skill', 'steering']).optional(),
    estado: z.enum(LESSON_STATES).default('incompleta'),
    criada_em: z.string(),
    ultima_retrieval: z.string().optional(),
  })
  .passthrough();

export type LessonFront = z.infer<typeof LessonFrontSchema>;

export interface LessonRecord {
  path: string;
  front: LessonFront;
  body: string;
}

/** Chave de deduplicação: mesma causa + mesmos arquivos = mesma lição. */
export function lessonKey(front: Pick<LessonFront, 'causa_raiz' | 'arquivos'>): string {
  const causa = front.causa_raiz.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const arquivos = [...front.arquivos].sort().join(',');
  return `${causa}::${arquivos}`;
}

/** ID estável e legível: `LES-<ano>-<slug curto do sintoma>`. */
export function lessonId(sintoma: string, ano: number): string {
  const slug = sintoma
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .split('-')
    .slice(0, 6)
    .join('-');

  return `LES-${ano}-${slug}`;
}

export class LessonRecordFile {
  constructor(readonly filePath: string) {}

  read(): LessonRecord {
    const raw = fs.readFileSync(this.filePath, 'utf8');
    const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(raw);

    if (!match?.[1]) throw new Error(`${this.filePath}: sem frontmatter YAML (delimitado por ---).`);

    const parsed = LessonFrontSchema.safeParse(parseYaml(match[1]));

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new Error(
        `${this.filePath}: frontmatter inválido (${issue?.path.join('.')}: ${issue?.message}).`,
      );
    }

    return { path: this.filePath, front: parsed.data, body: match[2] ?? '' };
  }

  /** Anexa uma seção ao corpo (histórico append-only, como no rework). */
  append(titulo: string, linhas: string[]): void {
    const rec = this.read();
    const bloco = [`## ${titulo}`, '', ...linhas, ''].join('\n');
    this.write(rec.front, `${rec.body.trimEnd()}\n\n${bloco}`);
  }

  /** Escrita atômica: temporário no mesmo diretório + rename. */
  write(front: LessonFront, body: string): void {
    const conteudo = `---\n${stringifyYaml(front, { lineWidth: 100 })}---\n${body}`;
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, conteudo, 'utf8');
    fs.renameSync(tmp, this.filePath);
  }
}

