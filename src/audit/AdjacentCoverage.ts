/**
 * AdjacentCoverage — o diff tem fluxo vizinho testado?
 *
 * PROBLEMA MEDIDO (auditoria do Improvement 61321): a demanda alterou
 * `CapacitiesCard.vue` e passou a **gravar** `cardsStore.capacitiesCard.capacityType`
 * (estado compartilhado entre etapas do comitê). Nenhum CT tocou troca de curso,
 * reentrada na etapa ou a outra etapa que lê o mesmo store. O laudo fechou
 * `changes_required` sem nunca ter olhado para quem consome o que mudou.
 *
 * O card não fala desses fluxos — mas o sistema, sim. Quem sabe que existe
 * relação é o código: quem importa o módulo, quem lê o store, quem registra
 * componente com o mesmo `name`.
 *
 * SOLUÇÃO — dois tipos de símbolo viram exigência de caso vizinho:
 *   - `shared-state`: o diff escreve estado lido fora do próprio arquivo;
 *   - `duplicate-name`: o símbolo existe com o mesmo nome em outro módulo.
 *
 * Desligado por padrão (`adjacentCaseFor: []`): o alvo liga quando quiser, e
 * nenhuma auditoria passada é invalidada por retroação.
 *
 * Fundamento (Lauren Tan, pirâmide da confiança): "eu olhei o impacto" não é
 * verificável; "existe CT que cobre o consumidor" é.
 */

export type AdjacentKind = 'shared-state' | 'duplicate-name';

/** Símbolo do diff que pode ter efeito fora do arquivo. */
export interface TouchedSymbol {
  /** Nome do símbolo (módulo do store, nome do componente). */
  name: string;
  /** Arquivo do diff onde ele aparece. */
  file: string;
  /** Por que ele é considerado vizinho. */
  kind: AdjacentKind;
  /** Consumidores encontrados fora do arquivo alterado (arquivo:linha quando houver). */
  consumers: string[];
}

export interface AdjacentCase {
  /** Id do caso no plano (`CT-011`). */
  id: string;
  /** Texto do caso (título + o que exercita). */
  text: string;
}

export interface AdjacentGap {
  kind: 'adjacent';
  subject: string;
  detail: string;
}

export interface AdjacentInput {
  symbols: TouchedSymbol[];
  cases: AdjacentCase[];
  /** Tipos que o alvo cobra (`impact.adjacentCaseFor`). Vazio = não cobra. */
  requiredFor: AdjacentKind[];
  /** `n/a <simbolo>: <motivo>` aceitos. */
  waived?: { item: string; reason: string }[];
}

const normalizar = (s: string | undefined): string => (s ?? '').toLowerCase().trim();

function dispensado(nome: string, waived: { item: string; reason: string }[]): boolean {
  const alvo = normalizar(nome);
  return waived.some((w) => {
    const item = normalizar(w.item);
    return item === alvo || item.includes(alvo) || alvo.includes(item);
  });
}

/**
 * Um caso "cobre" o símbolo quando cita o nome dele ou um arquivo consumidor.
 *
 * Citar por nome é frouxo de propósito: o plano é escrito por gente, e exigir
 * formato rígido de referência faria a regra reprovar plano bom.
 */
function casoCobre(simbolo: TouchedSymbol, casos: AdjacentCase[]): AdjacentCase | undefined {
  // O plano cita o fluxo pelo que a pessoa vê: o nome do símbolo (`stepsCards`)
  // ou o nome do arquivo consumidor (`CoursesWithProfileCommitteeTable`),
  // não o caminho completo. Aceitar as três formas evita reprovar plano bom
  // por formato — a exigência é "tem caso", não "tem caso escrito assim".
  const basename = (p: string | undefined): string => {
    const semLinha = (p ?? '').split(':')[0] ?? '';
    const nome = semLinha.split('/').pop() ?? '';
    return nome.replace(/\.(vue|tsx?|jsx?)$/, '');
  };
  const alvos = [simbolo.name, ...simbolo.consumers.map(basename), ...simbolo.consumers.map((c) => c.split(':')[0] ?? '')]
    .map(normalizar)
    .filter((a) => a.length >= 3);
  return casos.find((c) => {
    const texto = normalizar(`${c.text} ${c.id}`);
    return alvos.some((a) => texto.includes(a));
  });
}

/**
 * Mede se cada símbolo vizinho tem caso de teste.
 *
 * Sem símbolo e sem exigência, devolve vazio: a regra não cobra o que o alvo
 * não pediu, e um diff sem consumidor não gera pendência artificial.
 */
export function evaluateAdjacentCoverage(input: AdjacentInput): AdjacentGap[] {
  const gaps: AdjacentGap[] = [];
  const exigidos = new Set(input.requiredFor ?? []);
  if (exigidos.size === 0) return gaps;

  for (const simbolo of input.symbols ?? []) {
    if (!exigidos.has(simbolo.kind)) continue;
    if (dispensado(simbolo.name, input.waived ?? [])) continue;

    // Sem consumidor fora do arquivo, não há fluxo vizinho a testar.
    const consumidores = simbolo.consumers.filter((c) => !c.startsWith(simbolo.file));
    if (consumidores.length === 0) continue;

    if (casoCobre(simbolo, input.cases ?? [])) continue;

    gaps.push({
      kind: 'adjacent',
      subject: simbolo.name,
      detail:
        `${simbolo.kind} tocado em ${simbolo.file} e consumido em ` +
        `${consumidores.slice(0, 3).join(', ')}${consumidores.length > 3 ? '…' : ''} ` +
        `sem CT de fluxo vizinho (cite o símbolo ou um consumidor no título do caso, ` +
        `ou declare \`n/a ${simbolo.name}: <motivo>\`)`,
    });
  }

  return gaps;
}
