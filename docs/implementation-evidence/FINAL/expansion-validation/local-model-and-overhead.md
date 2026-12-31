# P3-A (6.3 com modelo real local) e P4-A (overhead sem modelo) — 31/12/2026

## P4-A — overhead do harness SEM modelo (`--fake-cline`)
`scripts/bench-real-64.mjs --fake-cline`: um `cline` falso (`CLINE_BIN`) lê o escopo do
prompt, escreve um arquivo dentro dele e devolve `run_result` com `usage` 0.
Roda o MESMO driver do 6.4, sem token e em segundos.

Medido (demanda 71354, base `a99163d70`, 1 execução por fluxo, 0 token):

| Fluxo | latência (ms) | arquivos | chamadas | tokens |
| :--- | ---: | ---: | ---: | ---: |
| antigo (`ai build code --runner cline`) | ~9 000 | 1 | 1 | 0 |
| novo (`ai run start` + `ai run step --runner cline`) | ~3 400 | 4 | 4 | 0 |

Leitura: sem o modelo, o fluxo novo é **mais rápido** que o antigo (não paga a
montagem de prompt/contexto da etapa `code`); o que o encareceu no 6.4 real foi o
Cline + deepseek (tokens). `arquivos` conta untracked (o fake cria arquivo novo) e
ignora `.harness/` e `spec/`.

**Limite**: as demandas **média** (70154) e **complexa** (71356) são multi-repo
(`sin.frontend` + `sin.backend`) e o driver ainda tem `--repo` único → não rodaram.

## P3-A — 6.3 com “modelo real” local (Ollama, custo 0 de API)
A máquina tem Ollama em `127.0.0.1:11434` (API `/v1` OpenAI-compatible) com
`qwen2.5-coder:3b`, `qwen3:1.7b`, `llama3.2:3b`, `deepseek-r1:1.5b` etc.
O harness aceita: `HARNESS_PROVIDER=openai HARNESS_BASE_URL=http://127.0.0.1:11434/v1
HARNESS_API_KEY=ollama HARNESS_MODEL=qwen3:1.7b`.

Tentativa (`ai build code T-1 ... --provider openai --model qwen3:1.7b --sequential`):
- prompt do stage `code` = **28 425 chars** (~7 k tokens) + fan-out de especialistas;
- com o timeout padrão (120 s) → `Falha do provedor na iteração 1: aborted due to timeout`;
- `HARNESS_PROVIDER_TIMEOUT_MS` (novo, default 120 s) permite 600 s, mas em CPU/GPU
  compartilhada o modelo local não concluiu a 1ª chamada → **não medido**.

### O que isso quer dizer
- O **6.3 determinístico** segue provado (9 capacidades, `autonomy.md`).
- O 6.3 “com modelo real” continua **não medido**: nem o deepseek (custo) nem o
  Ollama local (lento demais para o prompt do stage).
- Caminho para medir sem custo: modelo local maior/melhor com GPU dedicada, ou
  reduzir o prompt do stage (o `code` monta contexto + fan-out).
