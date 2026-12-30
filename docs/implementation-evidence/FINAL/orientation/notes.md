# Orientação de afunilamento — fonte única + portão

## O que era (medido no 6.4)
- O texto de afunilamento estava **copiado em 3 arquivos** e divergia: `KiroAgentSync`
  (2×), `ClineAgentSync` (2×), `UmbrellaSync` (1×).
- **`ai run step` e `ContextAssembler` (plano interno) não recebiam nada** → o agente
  explorava à força (215 comandos numa sessão de 820s).
- `templates/.../core.md` só dizia "minimize context" (sem o como).
- Não havia verificação.

## O que foi feito
1. `src/context/AgentOrientation.ts` — **fonte única**: `FUNNEL` (`knowledge show` →
   `graphify query` → `repo_map` → `tools_search`), `RULES`, `orientationFor()`,
   `orientationOneLiner()`. Fala de capacidades do harness, **não de provedor**.
2. Consomem o módulo: `KiroAgentSync`, `ClineAgentSync`, `UmbrellaSync`,
   `ContextAssembler.buildSystemPrompt` (plano interno), `ai run step --runner cline`.
   Os literais duplicados foram removidos.
3. `templates/kiro-v5/steering/core.md` recebeu o bloco de afunilamento; `templates.lock`
   regenerado no mesmo commit.
4. `scripts/check-agent-orientation.mjs` — **portão**: o módulo tem o funil/regras
   (export), os 5 montadores usam o módulo e **não** duplicam o literal, `core.md` orienta,
   e o texto **não cita provedor**. Mutação: tirar `repo_map` do FUNNEL reprova.
5. `docs/arquitetura.md` §8, `docs/README.md` e `spec/.../IMPLEMENTATION_MASTER_SPEC.md`
   (princípio 7) registram a premissa.

## Bug de escopo (6.4) — T-2 era `out_of_scope` com o trabalho certo
- `VerificationEngine.inScope`: escopo de **basename puro** (sem `/` e sem curinga) casa
  pelo `basename` do arquivo (`X.vue` → `src/.../X.vue`); escopo com caminho continua fechado.
- Caso no `check-verification-engine` + mutação (desligar o basename → reprova).
