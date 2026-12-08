# Plano de Testes — <ID> (<título>)

> Modelo genérico do `ai-harness`. O alvo pode sobrescrever este arquivo em
> `.harness/templates/plano-testes.md`. O harness lê a tabela da seção
> **Casos de teste**: a coluna `ID` (padrão `CT-\d{3}`) e a coluna `Tipo`
> (`UI`, `API`, `Estático`) são o que ele usa para medir cobertura e evidência.

**Título:** <título>
**Tipo de demanda:** <Improvement | User Story | Ticket | Incident>
**Sprint alvo:** <Sprint-AAAA-NNN> · **Branch:** `<branch>@<hash>`
**Fontes:** <AC do card, comentários, tasks filhas>

## 1. Testabilidade

<O que é testável por API e por UI. Dependências de dados. Perfis necessários.>

## 2. Requisitos consolidados

| ID | Requisito | Origem |
| :--- | :--- | :--- |
| R1 | <requisito em uma frase> | <AC-n / comentário / CA da task> |

## 3. Mapa de impacto

Fonte: `impacto.md` (`ai verify audit <ID> --impact`).

| Área (rota/tela) | Por que é afetada | CT(s) de regressão | Ou n/a: motivo |
| :--- | :--- | :--- | :--- |
| `/exemplo` (rota GET) | <chamador alterado> | CT-001 | |
| `index.vue` (tela) | <cita a rota> | CT-012 | |

## 3.1 Matriz de variações (por tela tocada)

| Tela | Claro | Escuro | 1920 | 1366 | Perfis com acesso | Perfil sem acesso | Vazio | Texto longo | Erro API | Teclado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| <tela> | CT-012 | CT-012 | CT-012 | CT-012 | CT-012 | CT-020 | CT-013 | CT-012 | CT-019 | CT-021 |

## 4. Abordagem

| Nível | Execução |
| :--- | :--- |
| Unitário | <comando declarado em audit.repos> |
| Integração/API | <comando> |
| Sistema/Aceitação | <harness declarado em audit.budget.command> |

Critérios de entrada: <branch atualizada, ambiente, migrations>.
Critérios de saída: todo CT com resultado e evidência; nenhum P0/P1 aberto.

## 5. Casos de teste

| ID | Caso | Módulo | Prioridade | Tipo | Requisito | Perfil | Tema |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| CT-001 | <o que o caso prova> | <módulo> | Crítica | API | R1 | <perfil> | n/a |
| CT-002 | <o que o caso prova> | <módulo> | Alta | UI | R2 | <perfil> | claro+escuro |

## 6. Limitações desta execução

<O que não é possível verificar e por quê. Use `n/a <item>: <motivo>` para
dispensar itens no portão — sem motivo, o portão reprova.>
