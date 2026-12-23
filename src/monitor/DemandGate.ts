import fs from 'node:fs';
import path from 'node:path';
import { harnessSpecDir, KIRO_SPEC_DIR } from '../spec/SpecPaths.js';

/**
 * DemandGate — o PRÓXIMO PORTÃO e as PROVAS por critério de uma demanda (MON-009 CA-8).
 *
 * POR QUE existe: o monitor mostrava "etapa" e "modelo", mas não respondia a
 * pergunta que o usuário faz ao abrir a tela: "o que falta para essa demanda
 * fechar?". O gate (G1 da spec, G2 do plano) e as provas por critério já estão
 * escritos no alvo (`spec/<ID>-<slug>/requisito.md` + `plano-de-teste.md`):
 * aqui só se LÊ o que está no disco, sem crédito e sem reescrever nada.
 *
 * Genérico: o caminho da spec vem de `demands.specDir`; nada de produto aqui.
 */

export interface CriterionProof {
  id: string;
  /** texto curto do critério (sem markdown pesada). */
  title: string;
  /** prova declarada no frontmatter/linha (`unit:arquivo`, `jornada:nome`...), se houver. */
  proof?: string;
  /** a prova declarada resolve para um arquivo/jornada que existe? */
  proofExists?: boolean;
}

export interface DemandGate {
  /** id lido (ex.: 73737); vazio quando a demanda não tem spec no alvo. */
  demand: string;
  /** estado da spec (`aprovado`, `rascunho`...) ou 'sem-spec'. */
  specState: string;
  /** G1: a spec está aprovada? */
  specApproved: boolean;
  /** G2: o plano exige aprovação (risco)? null = sem plano legível. */
  planHasRisk: boolean | null;
  /** o plano está aprovado/dispensado? */
  planApproved: boolean;
  /** próximo portão a passar (texto curto) ou null quando nada pendente. */
  nextGate: string | null;
  criteria: CriterionProof[];
}

/** Pasta da spec de uma demanda no alvo (null se não existir). */
function demandSpecDir(cwd: string, demand: string): string | null {
  if (!demand) return null;
  const nomeOk = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
  if (!nomeOk.test(demand)) return null;
  for (const base of [harnessSpecDir(cwd), path.resolve(cwd, KIRO_SPEC_DIR)]) {
    let nomes: string[] = [];
    try {
      nomes = fs.readdirSync(base);
    } catch {
      continue;
    }
    const pasta = nomes.find((n) => n === demand || n.startsWith(`${demand}-`));
    if (!pasta) continue;
    const dir = path.join(base, pasta);
    if (fs.existsSync(path.join(dir, 'requisito.md')) || fs.existsSync(path.join(dir, 'requirements.md'))) return dir;
  }
  return null;
}

/** Lê o frontmatter (entre `---`) do requisito: pares chave: valor simples. */
function frontmatter(texto: string): Record<string, string> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(texto);
  const out: Record<string, string> = {};
  if (!m) return out;
  for (const linha of m[1]!.split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(linha);
    if (kv) out[kv[1]!] = kv[2]!.trim().replace(/^["']|["']$/g, '');
  }
  return out;
}

/** Critérios `CA-n` com a prova declarada (`prova:` na linha de baixo) e o texto curto. */
function criteriosDoRequisito(texto: string, cwd: string): CriterionProof[] {
  const corpo = texto.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
  const out: CriterionProof[] = [];
  const linhas = corpo.split(/\r?\n/);
  for (let i = 0; i < linhas.length; i++) {
    const ca = /^\s*[-*]?\s*\*{0,2}(CA-\d+)\*{0,2}\b\s*(.*)$/.exec(linhas[i]!);
    if (!ca) continue;
    const title = ca[2]!.replace(/\*\*/g, '').replace(/^[—:–\-]\s*/, '').replace(/^—\s*/, '').trim().slice(0, 160);
    // A prova vem nas linhas seguintes (até o próximo critério): `prova: \`unit:arquivo\``.
    let proof: string | undefined;
    for (let j = i + 1; j < Math.min(i + 6, linhas.length); j++) {
      const m = /^\s*prova:\s*(.+)$/.exec(linhas[j]!);
      if (m) {
        proof = m[1]!.trim().replace(/^`|`$/g, '').slice(0, 200);
        break;
      }
      if (/^\s*[-*]?\s*\*{0,2}CA-\d+/.test(linhas[j]!)) break;
    }
    out.push({ id: ca[1]!, title, ...(proof ? { proof, proofExists: provaResolve(cwd, proof) } : {}), proofExists: proof ? provaResolve(cwd, proof) : false });
  }
  return out;
}

/** A prova declarada aponta para arquivo que existe no alvo? (`unit:arquivo`, `jornada:nome`, `api:nome`). */
function provaResolve(cwd: string, proof: string): boolean {
  const alvo = proof.replace(/^[a-z]+:/i, '').split('::')[0]!.split('@')[0]!.trim();
  if (!alvo) return false;
  if (/^(jornada|api)$/i.test(proof.split(':')[0]!)) return true; // jornada/api não é arquivo
  try {
    return fs.existsSync(path.resolve(cwd, alvo)) || fs.existsSync(path.join(cwd, alvo));
  } catch {
    return false;
  }
}

/**
 * O portão e os critérios da demanda, lidos do disco. Sem spec no alvo, devolve
 * `specState: 'sem-spec'` (não é erro — demanda que não passou pela esteira).
 */
export function demandGateOf(cwd: string, demand: string): DemandGate {
  const vazio: DemandGate = {
    demand,
    specState: 'sem-spec',
    specApproved: false,
    planHasRisk: null,
    planApproved: false,
    nextGate: null,
    criteria: [],
  };
  const dir = demandSpecDir(cwd, demand);
  if (!dir) return vazio;
  const arquivo = path.join(dir, fs.existsSync(path.join(dir, 'requisito.md')) ? 'requisito.md' : 'requirements.md');
  let texto = '';
  try {
    texto = fs.readFileSync(arquivo, 'utf8');
  } catch {
    return vazio;
  }
  const front = frontmatter(texto);
  const criteria = criteriosDoRequisito(texto, cwd);
  const specState = front.estado || front.status || 'rascunho';
  const specApproved = /aprovado/i.test(specState);
  const planHasRisk = front.plano_risco ? front.plano_risco !== 'sem-risco' && front.plano_risco !== '0' : null;
  const planApproved = Boolean(front.plano_aprovado_por);
  let nextGate: string | null = null;
  if (!specApproved) nextGate = 'G1 · aprovar a spec (`ai spec approve ' + demand + '`)';
  else if (planHasRisk && !planApproved) nextGate = 'G2 · aprovar o plano (`ai plan approve ' + demand + '`)';
  return { demand, specState, specApproved, planHasRisk, planApproved, nextGate, criteria };
}
