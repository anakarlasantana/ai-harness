# Plano de Testes — HU-TESTE-001 (HU de teste — monitor do harness)

**Título:** HU de teste — monitor do harness (campus como home)
**Tipo de demanda:** User Story
**Sprint alvo:** n/a (teste local) · **Branch:** `n/a`
**Fontes:** `qa-harness/auditorias/HU-TESTE-001/card.json`

## 1. Testabilidade

- **Por API:** `GET /`, `GET /campus`, `GET /api/tests`, `GET /api/traces`, `GET /events`, `GET /api/events`.
- **Por UI:** `/` (campus) e `/campus` no dashboard servido por `ai ops dashboard`.
- HU de teste local, sem perfil/permissoes (ferramenta de dev).

## 2. Requisitos consolidados

| ID | Requisito | Origem |
| :--- | :--- | :--- |
| R1 | `/` serve o campus (nao o HTML antigo) | AC-1 |
| R2 | `/campus` serve o mesmo campus | AC-2 |
| R3 | `/api/tests` e `/api/traces/:id` sao 404 | AC-3 |
| R4 | `npm run check` verde | AC-4 |

## 3. Mapa de impacto

Fonte: `impacto.md` (`ai verify audit HU-TESTE-001 --impact`). HU de teste local.

## 4. Abordagem

| Nível | Execução |
| :--- | :--- |
| Unitário | `node scripts/check-agent-event.mjs` |

## 5. Casos de teste

| ID | Caso | Módulo | Prioridade | Tipo | Caminho | Resposta | Requisito | Perfil | Tema |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| CT-001 | `GET /` devolve o campus (text/html, palco + HUD) | dashboard | Crítica | API | feliz | | AC-1 | n/a | n/a |
| CT-002 | `GET /campus` devolve o campus | dashboard | Alta | API | feliz | | AC-2 | n/a | n/a |
| CT-003 | `GET /api/tests` responde 404 | dashboard | Alta | API | triste | | AC-3 | n/a | n/a |
| CT-004 | `GET /api/traces/:id` responde 404 | dashboard | Alta | API | triste | | AC-3 | n/a | n/a |
| CT-005 | `npm run check` passa | harness | Alta | CLI | regressao | | AC-4 | n/a | n/a |

## 6. Cenários BDD (pt-BR)

```gherkin
Funcionalidade: Monitor do harness (campus como home)
  Cenário: CT-001 a home mostra o campus
    Quando abro o dashboard em /
    Então vejo o campus (palco + HUD)
  Cenário: CT-003 a rota antiga nao existe
    Quando peco /api/tests
    Então recebo 404
```

## 7. Limitações desta execução

- `n/a caminho:permissao: ferramenta de dev, sem controle de acesso`
- `n/a caminho:duplicidade: nao ha chave natural unica`
