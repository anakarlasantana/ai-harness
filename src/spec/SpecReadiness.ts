import type { SpecDocument } from './SpecDocument.js';
import { resolveProof } from './ProofResolver.js';

/**
 * Definition of Ready (DoR): o que a **máquina** confere antes de o humano
 * decidir. O humano aprova o artefato; cada critério é verificado aqui — é o que
 * permite 1 gate por feature em vez de 1 por critério.
 *
 * A **existência da prova** (o arquivo/jornada declarado em `prova:` já existe
 * no disco?) NÃO entra no DoR: a spec nasce antes da implementação, e o arquivo
 * da prova só nasce com ela. Essa checagem vive em `evaluateProofExistence` e é
 * aplicada depois da aprovação, por `ai verify proofs`.
 */
export interface SpecReadinessResult {
  bloqueios: string[];
  avisos: string[];
}

/** Teto de critérios por spec: acima disso a revisão humana perde eficácia. */
export const MAX_CRITERIA = 10;

const NIVEIS = new Set(['unit', 'api', 'jornada']);
const EARS = /\b(when|while|if|where|the system shall|o sistema (deve|deverá))\b/i;

/**
 * DoR estrutural: o que dá para conferir **antes** de a implementação existir.
 * Não olha o disco — a prova é uma promessa; quem confere se ela foi cumprida é
 * `evaluateProofExistence`, depois da aprovação (`ai verify proofs`).
 */
export function evaluateSpecReadiness(spec: SpecDocument, _cwd?: string): SpecReadinessResult {
  const bloqueios: string[] = [];
  const avisos: string[] = [];

  if (spec.criterios.length === 0) {
    bloqueios.push('nenhum critério de aceite (CA-n) declarado');
  }

  if (spec.criterios.length > MAX_CRITERIA) {
    bloqueios.push(
      `${spec.criterios.length} critérios (teto ${MAX_CRITERIA}) — divida a feature em specs menores`,
    );
  }

  const vistos = new Set<string>();

  for (const ca of spec.criterios) {
    if (vistos.has(ca.id)) bloqueios.push(`${ca.id}: id repetido`);
    vistos.add(ca.id);

    if (!ca.prova) {
      bloqueios.push(`${ca.id}: sem \`prova:\` (unit, api ou jornada@passo)`);
      continue;
    }

    const tipo = ca.prova.split(':')[0] ?? '';

    if (!NIVEIS.has(tipo)) {
      bloqueios.push(`${ca.id}: nível de prova inválido; use unit, api ou jornada`);
    } else {
      avisos.push(`${ca.id}: prova será conferida em ai verify proofs (após a implementação)`);
    }

    if (!EARS.test(ca.texto)) {
      avisos.push(`${ca.id}: texto sem condição explícita (EARS recomendado) — aceito como texto-livre`);
    }

    if (ca.texto.length > 220) {
      avisos.push(`${ca.id}: critério longo (${ca.texto.length} chars) — difícil de runVerification`);
    }
  }

  if (!/^##\s+História/im.test(spec.corpo)) avisos.push('seção "## História" ausente');
  if (!/^##\s+Não-objetivos/im.test(spec.corpo)) avisos.push('seção "## Não-objetivos" ausente');

  return { bloqueios, avisos };
}

/**
 * Existência da prova no disco — a verificação que **só faz sentido depois** da
 * aprovação/human validation da spec. Aplicada por `ai verify proofs`.
 *
 * Mantém a regra original: `unit:`/`jornada:` ausente é bloqueio; `api:` ainda
 * não tem runner, então é aviso.
 */
export function evaluateProofExistence(spec: SpecDocument, cwd: string): SpecReadinessResult {
  const bloqueios: string[] = [];
  const avisos: string[] = [];

  for (const ca of spec.criterios) {
    if (!ca.prova) continue;

    const resolvida = resolveProof(ca.prova, cwd);

    if (!resolvida.resolvido) {
      if (resolvida.tipo === 'api') avisos.push(`${ca.id}: ${resolvida.motivo}`);
      else bloqueios.push(`${ca.id}: ${resolvida.motivo}`);
    }
  }

  return { bloqueios, avisos };
}
