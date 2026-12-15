import fs from 'node:fs';
import path from 'node:path';

/**
 * TestPlanScaffold — o plano de teste que nasce junto com a spec.
 *
 * FUNDAMENTO (ADR 0001): o plano é *guide* (Böckeler: "steer it before it
 * acts") e por isso existe **antes** do código. O template é ACI (Anthropic):
 * coluna `Caminho` com valor restrito, `n/a <item>: <motivo>` obrigatório,
 * campos com nome óbvio — errar fica difícil em vez de apenas proibido.
 *
 * CUSTO: zero. Lê arquivos e escreve texto; não chama modelo.
 *
 * O QUE ELE NÃO FAZ: não inventa caso de negócio. Os CTs nascem a partir dos
 * critérios que o humano escreveu no `requisito.md`, e os casos tristes são
 * **enumerados pelo contrato** (`requiredSadPaths`), não pela memória do agente.
 */

/** Estrutura mínima de um critério lido do `requisito.md`. */
export interface ScaffoldCriterion {
  id: string;
  texto: string;
}

export interface ScaffoldOptions {
  id: string;
  titulo: string;
  /** Tipo da demanda (Improvement, User Story, Ticket…). */
  tipo?: string;
  /** Critérios do requisito (CA-n / AC-n). Usados só para orientar, no comentário. */
  criteria?: ScaffoldCriterion[];
  /** Categorias tristes que o alvo cobra — listadas como lembrete, sem gerar CT. */
  requiredSadPaths?: string[];
  /** Template do alvo (`.harness/templates/plano-de-teste.md`); embutido se ausente. */
  templatePath?: string | null;
}

/** Template embutido (o mesmo arquivo versionado em `templates/spec/`). */
export function embeddedTemplateDir(cwd?: string): string | null {
  const candidatos = [
    cwd ? path.join(cwd, '.harness', 'templates', 'plano-de-teste.md') : null,
    path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'templates', 'spec', 'plano-de-teste.md'),
  ].filter((p): p is string => p !== null);
  return candidatos.find((p) => fs.existsSync(p)) ?? null;
}

/**
 * Resolve o template: o do alvo vence; se ele **não existe**, cai no embutido.
 *
 * O bug que este parâmetro evita é sutil: passar `templatePath` apontando para
 * um arquivo inexistente fazia o render cair no fallback mínimo (só as seções
 * 5 e 7) — plano gerado sem testabilidade, requisitos, impacto e abordagem.
 * Template ausente não é erro; template ausente que **parece** sucesso é.
 */
export function resolveTemplatePath(cwd?: string, explicit?: string | null): string | null {
  if (explicit && fs.existsSync(explicit)) return explicit;
  return embeddedTemplateDir(cwd);
}

/**
 * O que cada categoria triste significa — usado só no LEMBRETE do esqueleto.
 *
 * Sem rótulo aqui, o scaffold escreveria `permissao` cru e o humano teria de
 * adivinhar o que o contrato quer. O caso em si continua sendo dele.
 */
const SAD_LABEL: Record<string, string> = {
  permissao: 'sem permissão (401/403, item oculto, URL direta)',
  'dado-invalido': 'dado inválido (obrigatório vazio, tipo errado, limite)',
  duplicidade: 'duplicidade recusada com mensagem',
  'nao-encontrado': 'recurso inexistente (404) sem vazar detalhe interno',
  'erro-api': 'erro de API (5xx) com mensagem genérica',
  vazio: 'estado vazio com texto claro',
};


/** Título do template quando algum placeholder sobra. */
function fill(texto: string, mapa: Record<string, string>): string {
  let out = texto;
  for (const [chave, valor] of Object.entries(mapa)) {
    out = out.split(`<${chave}>`).join(valor);
  }
  return out;
}

/**
 * Monta a seção `## 5. Casos de teste` — **vazia**, com cabeçalho e instrução.
 *
 * POR QUE VAZIO (decisão do mantenedor, 09/12/2026): o plano só pode ser
 * executado **depois** da implementação da spec. Antes disso o agente não sabe
 * quais caminhos tristes existem de fato (perfil que bloqueia, 404 que ocorre,
 * duplicidade que a regra recusa) — gerar CTs aqui é chute com cara de plano.
 *
 * O que o scaffold entrega é a ESTRUTURA (colunas certas, caminho restrito) e o
 * LEMBRETE do que precisa ser coberto. O conteúdo é preenchido com o código
 * pronto, na hora de auditar.
 */
export function buildCaseTable(opts: ScaffoldOptions): string {
  const linhas: string[] = [
    '| ID | Caso | Módulo | Prioridade | Tipo | Caminho | Resposta | Requisito | Perfil | Tema |',
    '| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |',
    '| CT-001 | | | Crítica | | feliz | | | | n/a |',
    '| CT-002 | | | Crítica | | triste | | | | n/a |',
  ];

  const criterios = opts.criteria ?? [];
  const tristes = opts.requiredSadPaths ?? [];

  const lembretes: string[] = [];
  if (criterios.length > 0) {
    lembretes.push(
      `- **Um CT feliz por critério:** ${criterios.map((c) => c.id).join(', ')} (preencha e apague o que não se aplicar).`,
    );
  }
  if (tristes.length > 0) {
    const lista = tristes.map((t) => `\`${t}\`${SAD_LABEL[t] ? ` (${SAD_LABEL[t]})` : ''}`).join(', ');
    lembretes.push(`- **Categorias tristes que o alvo cobra:** ${lista}.`);
  }
  lembretes.push('- **Preencha com o código já implementado:** o plano é executado na auditoria, não antes.');
  lembretes.push(
    '- Dispensa de categoria: `n/a caminho:<categoria>: <motivo>` na seção 7 (sem motivo, o portão reprova).',
  );
  lembretes.push(
    '- **Coluna `Resposta` (cobertura de respostas do fluxo):** cada variante de `audit.plan.responseFamilies` cujo `detect` casa com o diff precisa de um CT que a cite (ex.: `operador-aritmetico`, `inicial-nome`, `titulo-gigante`); dispensa `n/a resposta:<variante>: <motivo>` na seção 7. Mede: `scripts/check-response-coverage.mjs`.',
  );

  return `${linhas.join('\n')}\n\n${lembretes.join('\n')}`;
}


/** Renderiza o plano completo a partir do template (do alvo ou embutido). */
export function renderTestPlan(opts: ScaffoldOptions): string {
  const templatePath = resolveTemplatePath(undefined, opts.templatePath ?? null);
  const base =
    templatePath && fs.existsSync(templatePath)
      ? fs.readFileSync(templatePath, 'utf8')
      : `# Plano de Testes — <ID> (<título>)\n\n## 5. Casos de teste\n\n## 7. Limitações desta execução\n\n`;

  const preenchido = fill(base, {
    ID: opts.id,
    id: opts.id,
    título: opts.titulo,
    titulo: opts.titulo,
    'título completo': opts.titulo,
    'tipo de demanda': opts.tipo ?? 'User Story',
    'Tipo de demanda': opts.tipo ?? 'User Story',
  });

  // A tabela de casos é gerada — substitui a de exemplo do template, inclusive
  // quando o template do alvo não tem tabela nenhuma.
  const linhasDoTemplate = preenchido.split('\n');
  const inicioSecao = linhasDoTemplate.findIndex((l) => /^##\s*5\.\s*Casos de teste/i.test(l));
  const tabela = buildCaseTable(opts);

  if (inicioSecao < 0) {
    return `${preenchido.trimEnd()}\n\n## 5. Casos de teste\n\n${tabela}\n`;
  }

  // Fim da seção = próxima linha `## ` depois do início.
  let fim = linhasDoTemplate.length;
  for (let i = inicioSecao + 1; i < linhasDoTemplate.length; i++) {
    if (/^##\s/.test(linhasDoTemplate[i] ?? '')) {
      fim = i;
      break;
    }
  }

  const antes = linhasDoTemplate.slice(0, inicioSecao + 1);
  const depois = linhasDoTemplate.slice(fim);
  return [...antes, '', tabela, '', ...depois].join('\n');
}
