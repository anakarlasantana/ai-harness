import { z } from 'zod';

/**
 * AuditContract — o que o ALVO declara sobre a auditoria dele.
 *
 * Fundamento (Lauren Tan, "All Code Is Slop", 2:02 — a pirâmide da confiança):
 * a regra mais fraca é a prosa. Por isso o contrato é **validado por schema**,
 * não lido como texto: campo desconhecido dentro de `audit` é ERRO, não aviso.
 * Um contrato que ignora em silêncio o que não entende faz o alvo acreditar
 * que declarou um gate que nunca rodou.
 *
 * Tudo aqui é OPCIONAL: o alvo que não declara nada continua auditável com os
 * defaults. O harness não conhece `sin`, `sin_teste`, `/spy` nem Vuetify —
 * ele conhece as chaves abaixo, e só.
 */

/** De onde vêm os critérios a auditar (o card, a spec, os dois). */
export const DemandSourceSchema = z.object({
  /** `kiro-spec` = `.kiro/specs/<slug>/requirements.md`; `azure-card` = work item via MCP. */
  kind: z.enum(['kiro-spec', 'azure-card']),
  path: z.string().optional(),
  /** Nome do servidor MCP que expõe o card (quando `kind: azure-card`). */
  mcp: z.string().optional(),
  /** Campos do card que carregam critérios. */
  fields: z.array(z.string().min(1)).optional(),
  /** Precedência: maior vence quando dois sources discordam. */
  priority: z.number().int().optional(),
});

/**
 * Sprint × branch. É o gate mais barato que existe: se a branch nasceu de uma
 * sprint antiga, auditar é perda de tempo. O senior descobriu isso na prática
 * (a branch estava 171 commits atrás) e o resultado foi um laudo condicionado
 * ao push.
 */
export const SprintRuleSchema = z.object({
  source: z.enum(['iterationPath', 'fixed', 'branch-pattern']).default('iterationPath'),
  /** Regex sobre o valor de origem; `{1}` é substituído pelo grupo 1. */
  pattern: z.string().optional(),
  /** Template da branch da sprint (default `feature/sprint-{1}`). */
  branch: z.string().optional(),
  /** Comportamento quando a branch está atrás: `stop` encerra sem auditar. */
  whenBehind: z.enum(['stop', 'warn']).default('stop'),
});

/**
 * Impacto: do diff até as telas. `symbolCallers` é o que separa um mapa útil
 * de um relatório de 537 falsos positivos (o defeito conhecido da heurística
 * por nome de método).
 */
export const ImpactRuleSchema = z.object({
  routes: z.enum(['decorators', 'nest', 'express', 'none']).default('decorators'),
  controllerGlobs: z.array(z.string().min(1)).optional(),
  useCaseGlobs: z.array(z.string().min(1)).optional(),
  /** Só conta quem CHAMA o símbolo (`call-site`), não quem tem o mesmo nome. */
  symbolCallers: z
    .object({ mode: z.enum(['call-site', 'name-match']).default('call-site') })
    .default({ mode: 'call-site' }),
  pageGlobs: z.array(z.string().min(1)).optional(),
  apiCallGlobs: z.array(z.string().min(1)).optional(),
  ignore: z.array(z.string().min(1)).optional(),
  /** Teto de áreas listadas uma a uma; o resto é colapsado com contagem. */
  maxAreas: z.number().int().positive().default(40),
  /** Exige `impacto.md` antes de aceitar o plano (o mapa direciona o teste). */
  required: z.boolean().default(false),

  // ── Cobertura do diff × fluxo vizinho (pirâmide de Tan, nível 2) ────────
  /**
   * Cobrar que TODO arquivo de `git diff --name-only` apareça no mapa.
   *
   * Medido no 61321: o mapa omitiu 2 arquivos que a demanda alterou e listou 2
   * que ela não toca. Sem esta trava, "o mapa está completo" era prosa.
   */
  requireTouchedFilesInMap: z.boolean().default(false),

  /**
   * Que tipo de símbolo exige caso de teste em fluxo vizinho.
   *
   * Vazio (default) = não cobra: nenhuma auditoria passada invalida. O alvo
   * que quiser a regra liga os tipos que fazem sentido no seu código.
   *   - `shared-state`: estado compartilhado (store, singleton, cache) gravado
   *     pelo diff — quem lê em outra tela pode herdar valor velho;
   *   - `duplicate-name`: componente/símbolo com o mesmo nome em outro módulo —
   *     um `findComponent({name})` alcança os dois.
   */
  adjacentCaseFor: z
    .array(z.enum(['shared-state', 'duplicate-name']))
    .default([]),

  /** Globs que não precisam de área própria (teste, snapshot, docs, estilo). */
  coverageIgnore: z.array(z.string().min(1)).optional(),
});

/**
 * Matriz de evidência visual. O harness GARANTE a matriz (arquivo existe,
 * claro e escuro, larguras) mas NÃO dá veredito visual: inspeção de imagem é
 * trabalho de quem vê. O harness exige que a inspeção tenha sido declarada e
 * registra por quem — nunca converte ausência de evidência em PASS.
 */
export const VisualRuleSchema = z.object({
  dir: z.string().default('evidencias'),
  /** Convenção de nome; `{ct}`, `{slug}`, `{tema}`, `{largura}` são placeholders. */
  naming: z.string().default('{ct}-{slug}-{tema}.png'),
  themes: z.array(z.enum(['claro', 'escuro'])).default(['claro', 'escuro']),
  /** Larguras exigidas ao menos uma vez para CT de UI. */
  widths: z.array(z.number().int().positive()).default([1366]),
  inspection: z
    .object({
      file: z.string().default('inspecao.md'),
      minChars: z.number().int().positive().default(40),
      /** Como descobrir quem inspecionou: pelo caminho (autor) ou frontmatter. */
      attribution: z.enum(['path', 'frontmatter', 'none']).default('none'),
    })
    .default({ file: 'inspecao.md', minChars: 40, attribution: 'none' }),
  /**
   * Medição de pixel: o que dá para PROVAR sobre a imagem sem vê-la.
   *
   * Desligado por default — o alvo decide. Quando ligado, três regras
   * binárias (tema coerente, tema mudou, região clara no escuro) reprovam o
   * portão; o veredito visual continua com quem olha.
   */
  pixels: z
    .object({
      enabled: z.boolean().default(false),
      darkMaxLuminance: z.number().min(0).max(255).default(100),
      lightMinLuminance: z.number().min(0).max(255).default(120),
      themeDeltaMin: z.number().min(0).max(255).default(60),
      regions: z
        .record(
          z.string(),
          z.object({
            x: z.number().min(0).max(1),
            y: z.number().min(0).max(1),
            w: z.number().min(0).max(1),
            h: z.number().min(0).max(1),
            maxLightInDark: z.number().min(0).max(1).default(0.5),
            label: z.string().optional(),
          }),
        )
        .optional(),
    })
    .optional(),
});

/**
 * Orçamento de execução. Existe porque o custo real não é o modelo: é a
 * rodada. Sem teto, o agente reexecuta até "passar" — e aí o veredito é do
 * cansaço, não do produto. Com teto, a falha vira dado e a reauditoria vira
 * decisão explícita (`--reauditoria "<motivo>"`).
 */
export const BudgetRuleSchema = z.object({
  runsPerRound: z.number().int().positive().default(3),
  /** Comando que executa os specs da demanda. */
  command: z.string().optional(),
  /** `per-ct` isola cada caso: um erro de premissa não derruba os seguintes. */
  isolation: z.enum(['per-ct', 'per-run']).default('per-ct'),
  /** Arquivo que registra as execuções (dentro da pasta da demanda). */
  log: z.string().default('execucoes.log'),
});

/**
 * Auto-baseline: ao executar a auditoria, o harness compara a saída do head com
 * a da base (worktree da sprint) e grava o KB do que JÁ falha na base (0 crédito).
 * Só grava o que a base também falha; nunca infere por ausência.
 */
export const AutoBaselineRuleSchema = z.object({
  enabled: z.boolean().default(false),
  /** Prazo default (dias) das entradas gravadas automaticamente. */
  expiraDias: z.number().int().positive().default(14),
  /** Teto de entradas novas por execução (acima disso vira 1 entrada resumo). */
  maxPerRun: z.number().int().positive().default(10),
  /**
   * Repo × ferramenta → comando da base. Usado quando o alvo não declara
   * `audit.repos[repo].baselineTest`; o default é rodar `baselineTest` do repo.
   */
  escopo: z.string().optional(),
});

/** Formato do plano de testes do alvo. */
export const PlanRuleSchema = z.object({
  template: z.string().optional(),
  /**
   * Padrão de id dos casos. O default aceita `CT-001` (pacote de QA) e
   * `CT-A1`/`CT-B10` (plano por fase) — os dois formatos que o time escreve.
   * O alvo que usa outro (ex.: `TC-1`) declara o dele.
   *
   * Apertar demais aqui custa caro: um plano legível dado como ilegível faz o
   * sensor acusar 5 categorias tristes de um arquivo que ninguém leu.
   */
  ctIdPattern: z.string().default('CT-(?:[A-Z])?\\d{1,3}'),
  types: z.array(z.string().min(1)).optional(),
  /** Seções que o plano precisa ter. */
  sections: z.array(z.string().min(1)).optional(),

  // ── Caminho feliz × triste (ADR 0001) ────────────────────────────────────
  /**
   * Nome da coluna que declara o caminho. `null` desliga a leitura — o alvo
   * que usa outro vocabulário declara o dele (`cenário`, `via`…).
   */
  pathColumn: z.string().nullable().default('Caminho'),
  /**
   * Cobrar cobertura de caminho. `false` (default) preserva o comportamento
   * anterior: plano legado sem a coluna continua passando com aviso.
   */
  requirePathCoverage: z.boolean().default(false),
  /**
   * Categorias tristes obrigatórias. Vazio = só cobra "existe algum triste".
   * Cada uma pode ser dispensada no laudo com `n/a caminho:<cat>: <motivo>`.
   */
  requiredSadPaths: z
    .array(z.enum(['permissao', 'dado-invalido', 'duplicidade', 'nao-encontrado', 'erro-api', 'vazio']))
    .default([]),
  /**
   * Famílias de resposta do fluxo (partição de equivalência). Cada família
   * declara `detect` (o arquivo cujo diff ativa a exigência) e `variants` (as
   * classes de equivalência + valor limite + combinações). O check
   * `scripts/check-response-coverage.mjs` exige CT na coluna `Resposta` para
   * cada variante ativa — ou `n/a resposta:<v>: <motivo>`.
   * Rework 72439 / HU 70154: o portão de feliz/triste não cobre as OPÇÕES de
   * resposta do fluxo. Vazio = não mede (default).
   */
  responseFamilies: z
    .record(
      z.string(),
      z.object({
        detect: z.union([z.string(), z.array(z.string())]),
        variants: z.array(z.string()),
      }),
    )
    .default({}),
  /**
   * De onde vêm os critérios para conferir "todo CA tem caso feliz":
   * a spec do alvo (`spec/`). `null` desliga a conferência por critério.
   */
  criteriaFrom: z.enum(['spec', 'none']).default('none'),
  /**
   * Exige implementação detectada para executar o plano.
   *
   * O plano é o roteiro da auditoria de código que **já existe** — rodá-lo
   * contra uma spec não implementada mede ficção. `true` (default): recusa com
   * exit 1 e explica; o humano pode forçar com `--sem-implementacao`.
   */
  requireImplementation: z.boolean().default(true),
});

/**
 * Onde a auditoria de uma demanda mora — **um lugar só** (ADR 0003).
 *
 * Antes: fonte em `.harness/audit/<ID>/` (memória do agente, não versionada) e
 * cópia em `qa-harness/pacotes/<ID>/` (entregável). Duas pastas que divergiam
 * em silêncio — o pacote ficou com 3 prints enquanto a fonte tinha 8.
 *
 * Agora: `qa-harness/auditorias/<ID>/` é fonte **e** entregável; o pacote vive
 * em `pacote/` dentro dela. Nada é copiado, nada fica velho.
 */
export const AuditDirRuleSchema = z.object({
  /** Raiz das auditorias; `{id}` é substituído. */
  dir: z.string().default('qa-harness/auditorias/{id}'),
});

/** Formato do pacote de QA (molde do time, gerado sem modelo). */
export const PackageRuleSchema = z.object({
  /** Pasta de saída; `{id}` é substituído. */
  dir: z.string().default('{audit}/pacote'),
  /** Nome do HTML de evidências; `{id}` é substituído. */
  html: z.string().default('evidencias-{id}.html'),
  /** Subpasta das capturas numeradas. */
  prints: z.string().default('prints'),
  /** Subpasta dos documentos. */
  documents: z.string().default('documentos'),
  /** Embutir as imagens no HTML (arquivo único, como o pacote do time). */
  embedImages: z.boolean().default(true),
  /** Gera o `LEIA-ME.md` com resumo e pendências. */
  readme: z.boolean().default(true),
  /**
   * Só gera o pacote quando há implementação detectada.
   *
   * O pacote documenta a auditoria de código que **já existe**; empacotar uma
   * spec não implementada produz dossiê de capturas que não existem.
   */
  requireImplementation: z.boolean().default(true),
  /**
   * O portão exige o pacote de QA: presente e não mais velho que as evidências
   * (`resultado-ct.json`, plano, achados). Sem isto, a auditoria passava no
   * `--gate` sem entregar o que o QA anexa ao card (HU 70691). Dispensa:
   * `n/a pacote: <motivo>` na seção Limitações. Default `false`: a política é do alvo.
   */
  required: z.boolean().default(false),
});


/**
 * Barra afrouxada: o diff da demanda não pode DESLIGAR o que reprova.
 *
 * Fundamento: o agente "passa" pulando teste, suprimindo lint/tipo, apagando arquivo de teste,
 * mexendo em threshold ou tirando CT do plano. O harness lê só as linhas adicionadas/removidas;
 * os padrões são do alvo (cada linguagem tem os seus). Default desligado: a política é do alvo.
 * Dispensa: `n/a weakened:<arquivo>: <motivo>` (ou `n/a weakened:<CT>: <motivo>` para o plano).
 */
export const WeakenedRuleSchema = z.object({
  enabled: z.boolean().default(false),
  /** Rótulo → regex (JS) aplicada a cada linha ADICIONADA de arquivo do diff. */
  addedPatterns: z.record(z.string(), z.array(z.string().min(1))).default({}),
  /** Globs de arquivo de teste: apagar um deles reprova. */
  removedTestFiles: z.array(z.string().min(1)).default([]),
  /** Globs de configuração de barra (threshold, lint): qualquer mudança exige `n/a` com motivo. */
  thresholdFiles: z.array(z.string().min(1)).default([]),
  /** Globs fora da medição (fixture, snapshot, o próprio arquivo de política). */
  ignore: z.array(z.string().min(1)).default([]),
  /** CT presente na última rodada registrada não pode sumir do plano atual. */
  planShrink: z.boolean().default(true),
});

/**
 * Revisão inferencial (especialistas do `--agentes`) entrando no portão.
 *
 * O fan-out gravava relatórios que o portão não lia: achado crítico do revisor de segurança
 * não impedia a auditoria de passar. Cada persona exigida precisa de relatório `ok`, recente e
 * com o bloco de achados estruturado; achado de prioridade bloqueante reprova. Sensor
 * inferencial: só bloqueia prioridade alta e não substitui os computacionais.
 */
export const ReviewRuleSchema = z.object({
  /** Personas cujo relatório é obrigatório (vazio = não cobra). */
  required: z.array(z.string().min(1)).default([]),
  /** Prioridades que reprovam (P0..P3). */
  blockingPriorities: z.array(z.string().min(1)).default(['P0', 'P1']),
  /** Idade máxima do relatório em horas (0 = sem limite). */
  maxAgeHours: z.number().int().nonnegative().default(72),
});

/** Formato do laudo: o harness preenche o template do alvo, não o dele. */
export const LaudoRuleSchema = z.object({
  template: z.string().optional(),
  sections: z.array(z.string().min(1)).optional(),
  /** Versão curta, pronta para o card (rascunho — o harness não publica). */
  summary: z.string().optional(),
  /** Vocabulário de resultado aceito nas linhas de CT. */
  results: z.array(z.string().min(1)).optional(),
});

/**
 * Dívida de prosa: quantas regras em prosa o alvo aceita manter.
 *
 * `maxDebt: 0` (default) não bloqueia nada — a política é do serviço. Declarar
 * um teto transforma "regra que já poderia ser check" em pendência do portão.
 */
export const ProseRuleSchema = z.object({
  /** Arquivos de prosa do alvo a auditar (ex.: `AGENTS.md`, `docs/ai/*.md`). */
  files: z.array(z.string().min(1)).optional(),
  maxDebt: z.number().int().min(0).default(0),
});

/**
 * Regra de decisão. Declarada pelo alvo porque "aprovado" é política, não
 * matemática: um time aceita P2, outro não.
 */
export const DecideRuleSchema = z.object({
  blockedPriorities: z.array(z.string().min(1)).default(['P0', 'P1']),
  /** `nao_verificado` impede aprovação plena? */
  unverifiedBlocksApproval: z.boolean().default(true),
  /** Exige cobertura indireta declarada quando um CT ficou inconclusivo. */
  requireIndirectCoverage: z.boolean().default(true),
  /**
   * O portão exige que a decisão do laudo concorde com o veredito de 3 estados derivado dos
   * artefatos (`approved` ↔ APROVADA; `approved_with_restrictions` ↔ APROVADA|PENDENTE;
   * `changes_required` ↔ REPROVADA|PENDENTE). Laudo e veredito divergentes deixavam o QA
   * sem saber qual valia (HU 70691).
   */
  requireVerdictAgreement: z.boolean().default(false),
});

/** Expectativas de comportamento do agente (o hook do alvo verifica). */
export const ExpectationsRuleSchema = z.object({
  /** Comandos/ações que o agente NÃO deve executar sozinho. */
  blocked: z.array(z.string().min(1)).optional(),
  /** Frases que o USUÁRIO usa para autorizar, e o escopo de cada uma. */
  authorization: z
    .array(
      z.object({
        phrase: z.string().min(1),
        scope: z.enum(['commit', 'push', 'remote-write', 'db-write', 'any']),
        validMinutes: z.number().int().positive().default(60),
      }),
    )
    .optional(),
});

/** Estado por demanda: onde o agente lê o que ficou e o que fazer agora. */
export const StateRuleSchema = z.object({
  dir: z.string().default('.harness/state'),
  template: z.string().optional(),
  /** Origens legadas a importar (`--migrate-state`). */
  importFrom: z.array(z.string().min(1)).optional(),
});

/**
 * Entradas do resultado (o que a execução produz).
 *
 * Sem estes arquivos o laudo não tem como saber o resultado de cada CT — e
 * presumir `pass` pela menção do id no texto é o defeito que o `CaseResults`
 * corrige. Os nomes são declaráveis para o alvo que já usa outro padrão.
 */
export const RunRuleSchema = z.object({
  /** JSON com o resultado por caso (`[{ ct, status, evidence }]`). */
  resultsFile: z.string().default('resultado-ct.json'),
  /** JSON com os achados (`[{ title, where, origin, priority }]`). */
  findingsFile: z.string().default('achados.json'),
  /** JSON com os critérios do card (a fonte, segundo o AGENTS.md). */
  cardFile: z.string().default('card.json'),
  /** Exige resultado por CT para considerar o portão satisfeito. */
  requireResults: z.boolean().default(true),
});

export const AuditContractSchema = z
  .object({
    baseBranches: z.array(z.string().min(1)).optional(),
    /** Critério → trechos do `prova` das evidências que o decidem (ex.: lint e typecheck). */
    evidenceCriteria: z.record(z.string(), z.array(z.string().min(1))).optional(),
    repos: z
      .record(
        z.string(),
        z.object({
          test: z.string().optional(),
          baselineTest: z.string().optional(),
          lintJson: z.string().optional(),
          typecheck: z.string().optional(),
        }),
      )
      .optional(),
    /**
     * Mapa CT → teste automatizado que o prova (reposo ao `repos.<repo>.test`
     * como comando base). Formas aceitas:
     *   - string: caminho/glob do arquivo de teste (ex.: `sin.frontend/e2e/…spec.ts`)
     *   - objeto: `{ repo, test }` — o comando exato daquele CT
     * Sem mapa, o harness usa `repos.<repo>.test` com `--grep CT-xx` (convenção).
     */
    ctTests: z
      .record(
        z.string(),
        z.union([
          z.string().min(1),
          z.object({ repo: z.string().min(1), test: z.string().min(1) }),
        ]),
      )
      .optional(),
    /**
     * Comandos de teste por repo (o alvo declara; o harness executa).
     * Diferente de `repos.<repo>.test` (verificação do repo inteiro), aqui é o
     * comando que roda UM caso/arquivo filtrado.
     */
    testCommands: z
      .record(
        z.string(),
        z.object({
          /** Comando com `{ct}`/`{file}` substituídos pelo harness. */
          command: z.string().min(1),
          /** Timeout em ms (default 30 min). */
          timeoutMs: z.number().int().positive().optional(),
        }),
      )
      .optional(),
    probes: z
      .array(
        z.object({
          id: z.string().min(1),
          demand: z.string().optional(),
          repo: z.string().optional(),
          command: z.string().min(1),
          timeoutMs: z.number().int().positive().optional(),
        }),
      )
      .optional(),

    // ── O ciclo de auditoria, declarado pelo alvo ────────────────────────────
    demandSources: z.array(DemandSourceSchema).optional(),
    sprint: SprintRuleSchema.optional(),
    impact: ImpactRuleSchema.optional(),
    visual: VisualRuleSchema.optional(),
    budget: BudgetRuleSchema.optional(),
    autoBaseline: AutoBaselineRuleSchema.optional(),
    plan: PlanRuleSchema.optional(),
    package: PackageRuleSchema.optional(),
    auditDir: AuditDirRuleSchema.optional(),
    laudo: LaudoRuleSchema.optional(),
    decide: DecideRuleSchema.optional(),
    prose: ProseRuleSchema.optional(),
    run: RunRuleSchema.optional(),
    expectations: ExpectationsRuleSchema.optional(),
    state: StateRuleSchema.optional(),
    weakened: WeakenedRuleSchema.optional(),
    review: ReviewRuleSchema.optional(),
  })
  .strict();

export type AuditContract = z.infer<typeof AuditContractSchema>;

/** O contrato com todas as regras resolvidas (defaults aplicados). */
export type ResolvedAuditContract = AuditContract & {
  sprint: z.infer<typeof SprintRuleSchema>;
  impact: z.infer<typeof ImpactRuleSchema>;
  visual: z.infer<typeof VisualRuleSchema>;
  budget: z.infer<typeof BudgetRuleSchema>;
  autoBaseline: z.infer<typeof AutoBaselineRuleSchema>;
  plan: z.infer<typeof PlanRuleSchema>;
  package: z.infer<typeof PackageRuleSchema>;
  auditDir: z.infer<typeof AuditDirRuleSchema>;
  laudo: z.infer<typeof LaudoRuleSchema>;
  decide: z.infer<typeof DecideRuleSchema>;
  prose: z.infer<typeof ProseRuleSchema>;
  run: z.infer<typeof RunRuleSchema>;
  expectations: z.infer<typeof ExpectationsRuleSchema>;
  state: z.infer<typeof StateRuleSchema>;
  weakened: z.infer<typeof WeakenedRuleSchema>;
  review: z.infer<typeof ReviewRuleSchema>;
};

/**
 * Aplica os defaults de cada regra.
 *
 * Motivo de existir: no zod, `.default()` só age quando o objeto existe. Um
 * alvo que não declarou `decide` continua precisando saber que P0/P1 bloqueiam
 * — senão a regra de decisão viraria "depende de quem lembrar". Aqui a política
 * é resolvida UMA vez, e o resto do código nunca vê `undefined`.
 */
export function resolveAuditContract(raw: unknown): ResolvedAuditContract {
  const parsed = AuditContractSchema.safeParse(raw ?? {});
  const base = parsed.success ? parsed.data : {};

  return {
    ...base,
    sprint: SprintRuleSchema.parse(base.sprint ?? {}),
    impact: ImpactRuleSchema.parse(base.impact ?? {}),
    visual: VisualRuleSchema.parse(base.visual ?? {}),
    budget: BudgetRuleSchema.parse(base.budget ?? {}),
    autoBaseline: AutoBaselineRuleSchema.parse(base.autoBaseline ?? {}),
    plan: PlanRuleSchema.parse(base.plan ?? {}),
    package: PackageRuleSchema.parse(base.package ?? {}),
    auditDir: AuditDirRuleSchema.parse(base.auditDir ?? {}),
    laudo: LaudoRuleSchema.parse(base.laudo ?? {}),
    decide: DecideRuleSchema.parse(base.decide ?? {}),
    prose: ProseRuleSchema.parse(base.prose ?? {}),
    run: RunRuleSchema.parse(base.run ?? {}),
    expectations: ExpectationsRuleSchema.parse(base.expectations ?? {}),
    state: StateRuleSchema.parse(base.state ?? {}),
    weakened: WeakenedRuleSchema.parse(base.weakened ?? {}),
    review: ReviewRuleSchema.parse(base.review ?? {}),
  };
}

/**
 * Valida o bloco `audit` e devolve erros **legíveis**.
 *
 * `.strict()` de propósito: um campo que o alvo escreveu e o harness não
 * conhece é quase sempre um gate que ele acredita ter declarado. Falhar alto
 * é a única forma de descobrir isso na hora, e não no laudo.
 */
export function validateAuditContract(raw: unknown): {
  ok: boolean;
  errors: string[];
  value?: AuditContract;
} {
  const parsed = AuditContractSchema.safeParse(raw ?? {});

  if (parsed.success) return { ok: true, errors: [], value: parsed.data };

  const errors = parsed.error.issues.map((issue) => {
    const campo = issue.path.length > 0 ? issue.path.join('.') : 'audit';
    const chaves = (issue as unknown as { keys?: string[] }).keys;
    if (issue.code === 'unrecognized_keys' && chaves && chaves.length > 0) {
      return `audit.${campo}: campo desconhecido (${chaves.join(', ')}) — o harness não interpreta isso`;
    }
    return `audit.${campo}: ${issue.message}`;
  });

  return { ok: false, errors };
}
