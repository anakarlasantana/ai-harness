# Plano de Testes — MON-012 (Escritorio 3D com three local (sem CDN) para validar visual)

> Gerado por `ai spec new`. Este é o **plano** da auditoria: ele é **executado
> depois da implementação**, quando a feature já está no código — é aí que se
> sabe quais caminhos tristes são reais. Custo de geração: zero crédito de
> modelo.
>
> Regras de preenchimento:
> 1. Todo `CA-n` do `requisito.md` precisa de ao menos **um caso `feliz`**.
> 2. Todo plano executável precisa de ao menos **um caso `triste`**.
> 3. As categorias tristes exigidas pelo alvo (`audit.plan.requiredSadPaths`)
>    precisam aparecer em algum caso `triste` — ou ser dispensadas na seção 7
>    com `n/a caminho:<categoria>: <motivo>`.
> 4. A coluna `Caminho` aceita: `feliz`, `triste`, `regressao`.
> 5. `ai verify audit MON-012 --plan` recusa rodar sem implementação detectada.

**Título:** Escritorio 3D com three local (sem CDN) para validar visual
**Tipo de demanda:** <Improvement | User Story | Ticket | Incident>
**Sprint alvo:** <Sprint-AAAA-NNN> · **Branch:** `<branch>@<hash>`
**Fontes:** <AC do card, comentários, tasks filhas>

## 1. Testabilidade

<O que é testável por API e por UI. Dependências de dados. Perfis (com e sem
permissão). Temas e larguras exigidos. Se não houver protótipo, diga.>

## 2. Requisitos consolidados

| ID | Requisito | Origem |
| :--- | :--- | :--- |
| R1 | <requisito em uma frase> | <AC-n / comentário / CA da task> |

## 3. Mapa de impacto

Fonte: `impacto.md` (`ai verify audit MON-012 --impact`).

| Área (rota/tela) | Por que é afetada | CT(s) de regressão | Ou n/a: motivo |
| :--- | :--- | :--- | :--- |
| `exemplo` | <chamador alterado> | CT-001 | |

## 3.1 Matriz de variações (por tela tocada)

| Tela | Claro | Escuro | 1920 | 1366 | Perfis com acesso | Perfil sem acesso | Vazio | Texto longo | Erro API | Teclado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| <tela> | CT-001 | CT-001 | CT-001 | CT-001 | CT-001 | CT-002 | CT-002 | CT-002 | CT-003 | CT-002 |

## 4. Abordagem

| Nível | Execução |
| :--- | :--- |
| Unitário | <comando declarado em audit.repos> |
| Integração/API | <comando> |
| Sistema/Aceitação | <harness declarado em audit.budget.command> |

Critérios de entrada: <branch atualizada, ambiente, migrations>.
Critérios de saída: todo CT com resultado e evidência; nenhum P0/P1 aberto;
caminho feliz e triste cobertos.

## 5. Casos de teste

| ID | Caso | Módulo | Prioridade | Tipo | Caminho | Resposta | Requisito | Perfil | Tema |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| CT-001 | | | Crítica | | feliz | | | | n/a |
| CT-002 | | | Crítica | | triste | | | | n/a |

- **Um CT feliz por critério:** CA-1, CA-2 (preencha e apague o que não se aplicar).
- **Categorias tristes que o alvo cobra:** `permissao` (sem permissão (401/403, item oculto, URL direta)), `dado-invalido` (dado inválido (obrigatório vazio, tipo errado, limite)), `duplicidade` (duplicidade recusada com mensagem), `nao-encontrado` (recurso inexistente (404) sem vazar detalhe interno), `erro-api` (erro de API (5xx) com mensagem genérica).
- **Preencha com o código já implementado:** o plano é executado na auditoria, não antes.
- Dispensa de categoria: `n/a caminho:<categoria>: <motivo>` na seção 7 (sem motivo, o portão reprova).
- **Coluna `Resposta` (cobertura de respostas do fluxo):** cada variante de `audit.plan.responseFamilies` cujo `detect` casa com o diff precisa de um CT que a cite (ex.: `operador-aritmetico`, `inicial-nome`, `titulo-gigante`); dispensa `n/a resposta:<variante>: <motivo>` na seção 7. Mede: `scripts/check-response-coverage.mjs`.

## 6. Cenários BDD (pt-BR)

```gherkin
Funcionalidade: <nome da funcionalidade>
  Contexto:
    Dado que sou <perfil com acesso>

  Cenário: CT-001 <caminho feliz>
    Quando <ação>
    Então <resultado observável>

  Cenário: CT-003 <caminho triste: sem permissão>
    Dado que sou <perfil SEM acesso>
    Quando <ação>
    Então <bloqueio observável>
```

## 7. Limitações desta execução

<O que não é possível verificar e por quê. Use `n/a <item>: <motivo>` para
dispensar itens no portão — sem motivo, o portão reprova. Exemplos de
dispensa válida:>

- `n/a caminho:duplicidade: a entidade não tem chave natural única`
- `n/a caminho:permissao: a tela não tem controle de acesso próprio`
