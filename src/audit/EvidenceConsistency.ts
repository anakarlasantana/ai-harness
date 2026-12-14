/**
 * EvidenceConsistency — o registro do caso bate com a evidência que existe?
 *
 * PROBLEMA MEDIDO (reauditoria do Improvement 61321): o `resultado-ct.json`
 * afirmava coisas que a pasta de evidências contradizia:
 *   - CT-013 marcado `inconclusivo` com captura nos dois temas no disco;
 *   - CT-011 declarando "só claro" com captura escura presente;
 *   - CT-012 e CT-015 dizendo "não foi capturado" com par claro/escuro no disco;
 *   - CT-001..009 apontando para `qa-harness/evidencias/`, pasta fora da
 *     auditoria, onde o `EvidenceMatrix` não lê.
 *
 * Nenhuma dessas contradições movia o portão: o gate conferia "existe captura
 * para este CT", não "o registro é coerente com a captura". Medir a matriz sem
 * medir o registro deixa passar exatamente o erro que engana quem lê o laudo.
 *
 * SOLUÇÃO — quatro incoerências viram pendência nomeada:
 *   - `missing-evidence`: `pass` citando arquivo que não existe;
 *   - `outside-audit`: evidência citada fora da pasta da auditoria;
 *   - `no-evidence`: caso sem nenhuma evidência;
 *   - `status-vs-capture`: `inconclusivo` com captura no disco (contradição).
 *
 * Fundamento (Lauren Tan, pirâmide da confiança): a coerência entre artefatos é
 * verificável por código. Se não é medida, é a prosa de um relatório.
 */

import fs from 'node:fs';
import path from 'node:path';

export type ConsistencyKind = 'missing-evidence' | 'outside-audit' | 'no-evidence' | 'status-vs-capture';

export interface ConsistencyGap {
  kind: ConsistencyKind;
  ct: string;
  detail: string;
}

export interface CaseRecord {
  ct: string;
  status: string;
  /** Caminho(s) de evidência declarados, separados por vírgula. */
  evidence?: string;
}

export interface ConsistencyInput {
  cases: CaseRecord[];
  /** Pasta raiz da auditoria (`qa-harness/auditorias/<ID>`), relativa à raiz do alvo. */
  auditDir: string;
  /** Raiz do alvo (para resolver caminhos relativos). */
  root: string;
  /** Capturas encontradas na pasta de evidências (nomes de arquivo). */
  captures: string[];
  /** Nome da pasta de evidências declarada pelo alvo (`evidencias`). */
  evidenceFolder?: string;
}

/** Extrai os arquivos de imagem citados numa string de evidência. */
export function evidenceFiles(evidencia: string | undefined): string[] {
  if (!evidencia) return [];
  return evidencia
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /\.(png|jpe?g|webp)$/i.test(s));
}

/**
 * Mede a coerência entre o registro por caso e as capturas no disco.
 *
 * Só cobra `status-vs-capture` para CT que declara captura própria: um CT de
 * API pode ser `inconclusivo` por outro motivo, e a regra não deve inventar
 * pendência onde o artefato é de natureza diferente.
 */
export function evaluateEvidenceConsistency(input: ConsistencyInput): ConsistencyGap[] {
  const gaps: ConsistencyGap[] = [];
  const pasta = (input.evidenceFolder ?? 'evidencias').replace(/\/$/, '');
  const auditDirNorm = input.auditDir.replace(/\\/g, '/').replace(/\/$/, '');
  const capturas = new Set(input.captures.map((c) => c.toLowerCase()));

  for (const caso of input.cases ?? []) {
    const arquivos = evidenceFiles(caso.evidence);

    if (arquivos.length === 0) {
      // Caso sem evidência citada: só é pendência se não houver captura do CT
      // na pasta (a captura pode existir mesmo sem citação — aí é outra coisa).
      const temCaptura = [...capturas].some((c) => c.startsWith(caso.ct.toLowerCase()));
      if (!temCaptura) {
        gaps.push({
          kind: 'no-evidence',
          ct: caso.ct,
          detail: 'caso sem evidência citada e sem captura na pasta da auditoria',
        });
      }
      continue;
    }

    for (const arquivo of arquivos) {
      const normalizado = arquivo.replace(/\\/g, '/');

      // (1) caminho fora da pasta da auditoria
      if (!normalizado.startsWith(auditDirNorm) && !normalizado.startsWith(`${auditDirNorm}/`)) {
        gaps.push({
          kind: 'outside-audit',
          ct: caso.ct,
          detail: `evidência fora da pasta da auditoria: ${normalizado}`,
        });
      }

      // (2) arquivo citado que não existe
      const absoluto = path.isAbsolute(normalizado) ? normalizado : path.join(input.root, normalizado);
      if (!fs.existsSync(absoluto)) {
        gaps.push({
          kind: 'missing-evidence',
          ct: caso.ct,
          detail: `evidência citada não existe: ${normalizado}`,
        });
      }
    }

    // (3) contradição: inconclusivo, mas há captura no disco
    if (/^inconclusivo$/i.test(caso.status)) {
      const nomeCaso = arquivos
        .map((a) => a.replace(/\\/g, '/').split('/').pop()?.toLowerCase() ?? '')
        .filter(Boolean);
      const temNoDisco = nomeCaso.some((n) => capturas.has(n));
      if (temNoDisco) {
        gaps.push({
          kind: 'status-vs-capture',
          ct: caso.ct,
          detail:
            `caso marcado inconclusivo mas a captura citada existe na pasta ${pasta}: ` +
            'ou o status está errado, ou a captura não prova o critério',
        });
      }
    }
  }

  return gaps;
}
