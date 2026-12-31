# R3 — `CliAgentRuntime` genérico (T-SBX-03 descartado) — 31/12/2026

## O que era
`CliAgentRuntime` (PHASE-04 U3) estava escrito como **o runtime do `kiro-cli`**: um
stub condicionado ao **T-SBX-03** (SSO do Kiro dentro do bwrap, BLOCKED). Isso viola o
princípio de **genericidade** (`docs/arquitetura.md` §8): *"Nenhum nome de modelo,
framework, container ou produto vive no `src/` — o que muda por alvo é o contrato."*

## Decisão
- **T-SBX-03 descartado**: é um teste de um provedor específico (SSO do `kiro-cli` no
  sandbox) — não serve a um harness que precisa funcionar com **qualquer CLI de
  qualquer provedor**.
- O `CliAgentRuntime` passa a ser **genérico**: executa o CLI que o **alvo declara**
  em `agents.cli` (ex.: `cline`, `kiro-cli`, `claude`, `codex`).

## Implementado
- `src/agents/runtimes/CliAgentRuntime.ts` — reescrito: lê `agents.cli` do contrato
  (`command`, `args` template com `{prompt}`/`{cwd}`/`{model}`/`{provider}`,
  `timeoutMs`, `parser` `text`|`cline-json`, `env`); spawn com timeout e `AbortSignal`;
  sem `agents.cli` → `unavailableReason` ("agents.cli não declarado…").
- `src/agents/runtimes/Runtime.ts` — contrato: `AgentTaskRequest.cwd?`; comentário sem
  T-SBX-03.
- `src/agents/runtimes/ClineCliRuntime.ts` — `parseClineJsonl` extraído (reuso pelo
  parser `cline-json`).
- `src/context/LocalContextLoader.ts` — schema `agents.cli` (zod).
- `src/cli/run-commands.ts` e `src/cli/command-registry.ts` — **`--runner cli`**
  (genérico) em `ai run step` e `ai build code`; **`--runner cline` segue como alias**
  (compat com o 6.4 e os checks existentes).
- Docs: `docs/glossario.md`, `.harness/context.json.example`, seção 3.2 do
  `docs/como-configurar-um-repositorio.md`.

## Evidência
- `check-agent-runtimes` → **12 ok**: `agents.cli` lido do contrato (sem binário fixo),
  argv com os placeholders, execução → `completed`, parser `cline-json`, **timeout →
  failed**, sem `agents.cli` → `unavailableReason` + `failed`.
- Mutação (remover a troca de placeholders) → o check **reprova**.
- Smoke CLI: `ai run start` + `ai run step --runner cli` → `T-1 done`, `allFinal=true`;
  `ai build code --runner cli` → stage concluído com o texto do CLI falso.
