import path from 'node:path';

/**
 * Caminho do laudo de uma demanda — **um destino só** (ADR 0003).
 *
 * Antes havia três produtores de laudo com destinos diferentes
 * (`qa-harness/laudos/laudo-audit-<ID>.md`, `output_ai/reports/`,
 * `qa-harness/laudos/laudo-<ID>.md`). O resultado foi dois laudos da 71354 com
 * conteúdos e datas distintas, e ninguém sabia qual era o veredito.
 *
 * Regra: o laudo vive na pasta da auditoria da demanda. `sufixo` distingue
 * produtores que ainda coexistem (`audit`, `evidencias`), sem espalhar pastas.
 */
export function laudoPath(root: string, id: string, dirTemplate: string, sufixo = 'audit'): string {
  const dir = path.resolve(root, dirTemplate.replace(/\{id\}/g, id));
  return path.join(dir, sufixo === 'audit' ? 'laudo.md' : `laudo-${sufixo}.md`);
}
