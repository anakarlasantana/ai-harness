# R1 — 6.3 com modelo real: disparo com prompt reduzido (deepseek) — 31/12/2026

## Desenho do disparo

- **Problema (R1)**: com o `templates/kiro-v5` padrão o prompt do stage `code` tem
  **28 425 chars** (~7 k tokens; core + persona + 2 skills de ~20 k) + fan-out de 2
  especialistas — o que fez o Ollama local estourar o tempo e o deepseek custar caro.
- **Ajuste**: `--templates <dir>` com um template **mínimo** (só `steering/core.md`
  curto + `agents/developer/developer.json` curto; sem `skills/`). Medido no
  `--dry-run`: **1 082 chars** (26× menor que 28 425).
- Comando (fixture `/tmp/r1/ws`: repo git + `.harness/tasks/T-1.json`):

  ```bash
  ai build code T-1 'implemente uma funcao soma(a,b) em src/soma.js' --sem-spec \
    --templates /tmp/min-tpl --provider openai --model deepseek-flash \
    --sequential --max-iterations 2
  ```

  `HARNESS_PROVIDER=openai HARNESS_BASE_URL=https://api.deepseek.com/v1`
  `HARNESS_MODEL=deepseek-flash`, chave do `openai-compatible` do Cline.

## Veredito do disparo (medido)

| Item | Resultado |
| :--- | :--- |
| Stage | `code` concluiu (`✓ Concluído: iterações=1 toolCalls=0`) |
| Chamadas ao modelo | **3** (test-engineer, code-reviewer, developer — fan-out `--sequential`) |
| Duração | **6,8 s** (2,7 s + 2,6 s + 1,5 s pelas marcas da `executionTrace`) |
| Iterações | 1 por agente (`--max-iterations 2`) |
| Resposta | o deepseek devolveu o código de `src/soma.js` (em texto) e pediu a stack |
| Registro | `status: coded`; `cost: [{stage: code, model: deepseek-flash, credits: 1, units: 1}]` |
| Log | `r1-real-model-deepseek.txt` |

## Ajustes / diagnósticos do disparo

- **`--templates` mínimo é o botão de prompt reduzido** — reutilizável para testar o
  caminho real-model sem pagar o prompt de 28 k. O template padrão (com skills) continua
  sendo o de produção.
- **Especialistas sem persona no template mínimo**: o log mostra
  `ContextAssembler: falha ao ler agente agents/developer/test-engineer.json` (e
  `code-reviewer.json`) — os 2 especialistas rodaram só com o `core` mínimo. Esperado e
  inofensivo para o teste de funcionalidade; no template padrão eles existem.
- **`toolCalls=0` e o arquivo NÃO foi escrito**: o plano interno não tem ferramenta de
  arquivo (só `repo_map`/`tools_search` nativas) — o modelo responde o código em texto.
  Quem escreve é o chat/Cline (`--runner cline`); é o diagnóstico já registrado.
- **`filesChanged` extraídos do texto** (`src/soma.js`, `package.js`, …) — é a função
  `extractFilesFromText`, não um diff real.

## Leitura para o 6.5

R1 sai de **não medido** para **medido com ressalva de escopo**: o caminho de
**modelo real** funciona de ponta a ponta (HTTP deepseek → stage `code` → conclusão →
registro de custo), com prompt reduzido. O que **não** foi medido continua sendo os
cenários S3/S6 com o Supervisor decidindo sobre decomposição/replanejamento com
modelo real (as decisões do Supervisor são módulos determinísticos; o modelo entra na
execução das etapas).
