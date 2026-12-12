# Análise de modelos — nível pago do Gemini (outubro de 2026)

> Contexto: o faturamento do projeto no Google AI Studio foi ativado. O app tem dois papéis (spec `docs/archive/specs/2026-10-05-entrevistadora-e-planejadora.md`): a **entrevistadora** (conversa, muitas chamadas pequenas) e a **planejadora** (bairros + roteiro, poucas chamadas grandes).
> Preços consultados em 2026-10-05 na página oficial de preços. Valores em dólar, por 1 milhão de tokens.

## 1. O que mudou com o faturamento

- **Saiu do nível gratuito** (5 pedidos/min no 3.8 Flash) para o **nível 1**: limites bem maiores, mas o Google não publica os números; eles aparecem por modelo em [aistudio.google.com/rate-limit](https://aistudio.google.com/rate-limit). O nível 1 tem um teto de gasto de US$ 250 na conta de faturamento.
- **Ferramentas novas liberadas**: "Grounding" com Google Search e com Google Maps só existe no nível pago (5.000 consultas/mês grátis, compartilhadas entre os modelos Gemini 3; depois US$ 14 por mil).
- **Atenção à data**: os preços do 3.6/3.7/3.8 Flash **dobram em 1º de janeiro de 2027** (entrada US$ 0,75 → 1,50; saída US$ 3,75 → 7,50).

## 2. Modelos que interessam

| Modelo | Entrada | Saída | Para quê, segundo o Google |
|---|---|---|---|
| `gemini-3.8-flash` | 0,75 (1,50 em 2027) | 3,75 (7,50 em 2027) | agentes, tarefas longas — já inclui "thinking" no preço de saída |
| `gemini-3.7-flash` | 0,75 (1,50 em 2027) | 3,75 (7,50 em 2027) | agentes e fluxos complexos |
| `gemini-3.5-flash-lite` | 0,30 | 2,50 | "o mais rápido e econômico" |
| `gemini-3.1-flash-lite` | 0,25 | 1,50 | barato, com cache de contexto a 0,025 |
| `gemini-3.1-pro-preview` | 2,00 | 12,00 | raciocínio mais forte; ainda em *preview* |

`gemini-flash-lite-latest` (o padrão atual do `CHAT_MODEL`) é um apelido: o Google não diz para qual modelo aponta, e ele pode mudar sem aviso. Melhor fixar o nome.

## 3. Quanto custa hoje (estimativa)

Medidas aproximadas do app atual: prompt de sistema + ferramentas ≈ 3 mil tokens; cada mensagem gera 2 pedidos; o histórico cresce até 40 mensagens.

| Momento | Modelo | Tokens (entrada / saída) | Custo |
|---|---|---|---|
| Conversa típica (8 mensagens, 16 pedidos) | 3.5 Flash-Lite | ~100 mil / ~5 mil | ≈ US$ 0,04 |
| Mesma conversa | 3.8 Flash | ~100 mil / ~5 mil | ≈ US$ 0,09 |
| Sugestão de destinos (1 pedido) | 3.8 Flash | ~3 mil / ~1 mil | ≈ US$ 0,006 |
| Montar viagem de 14 dias (bairros + roteiro) | 3.8 Flash | ~12 mil / ~8 mil com thinking | ≈ US$ 0,04 (0,08 em 2027) |
| Mesma montagem | 3.1 Pro preview | ~12 mil / ~8 mil | ≈ US$ 0,12 |
| Trocar atividade | 3.5 Flash-Lite | ~4 mil / ~0,5 mil | ≈ US$ 0,003 |

Uma viagem completa (conversa + roteiro + algumas trocas) fica em **5 a 15 centavos de dólar**. O custo não é o problema; a qualidade e a velocidade são.

## 4. Recomendação por papel

| Papel | Modelo | Reserva | Raciocínio (thinking) | Por quê |
|---|---|---|---|---|
| Entrevistadora | `gemini-3.5-flash-lite` | `gemini-3.1-flash-lite` | mínimo | resposta rápida; o funil é decidido pelo código; a reserva é outro modelo, com cota própria (as cotas são por modelo) |
| Sugerir destinos | `gemini-3.8-flash` | `gemini-3.7-flash` | baixo | precisa de conhecimento de mundo, 1 chamada só |
| Escolher bairros | `gemini-3.8-flash` | `gemini-3.7-flash` | baixo | saída curta, mas precisa conhecer a cidade |
| Montar roteiro | `gemini-3.8-flash` | `gemini-3.7-flash` | médio | é onde a qualidade aparece; a estimativa do item 3 já conta ~8 mil tokens de saída com raciocínio |
| Trocar atividade | `gemini-3.5-flash-lite` | `gemini-3.1-flash-lite` | mínimo | escolhe entre lugares já encontrados |

Configuração sugerida no `.env.local`:

```
CHAT_MODEL=gemini-3.5-flash-lite
CHAT_FALLBACK_MODELS=gemini-3.1-flash-lite
PLANNER_MODEL=gemini-3.8-flash
PLANNER_FALLBACK_MODELS=gemini-3.7-flash
```

**Pro (3.1 preview)**: só vale testar no roteiro, comparando lado a lado com o 3.8 Flash em 3 ou 4 viagens. Custa ~3× mais e, por ser *preview*, pode mudar ou sair do ar.

## 5. O que o código ainda não faz (próximos passos)

1. **Nível de raciocínio por papel.** Hoje a conversa não define o "thinking" e a planejadora usa o padrão do modelo. Ligar `thinkingLevel` por papel (mínimo/baixo/médio, tabela acima) via `providerOptions` deixa a conversa mais rápida e o roteiro mais pensado.
2. **Grounding com Google Maps** como reforço da busca de lugares (Overpass/OpenStreetMap). Prós: dados do Google (lugares mais conhecidos, mais atualizados). Contras que pesam aqui:
   - a documentação diz que funciona **só com prompts e respostas em inglês**;
   - devolve nomes e links do Maps, **sem coordenadas** documentadas — os pinos e o traçado precisariam de outra fonte;
   - exige mostrar a atribuição "Google Maps" junto de cada lugar;
   - 5.000 consultas/mês grátis, depois US$ 14 por mil.
   Sugestão: manter o OpenStreetMap como base e testar o Maps só para a escolha de bairros/destaques, em inglês, com o texto final ainda em português.
3. **Fixar os nomes dos modelos** (sem `-latest`) e rever em janeiro de 2027, quando o preço do 3.8 Flash dobra.

## Fontes

- [Preços da Gemini API](https://ai.google.dev/gemini-api/docs/pricing)
- [Limites de uso (níveis)](https://ai.google.dev/gemini-api/docs/rate-limits) e [painel no AI Studio](https://aistudio.google.com/rate-limit)
- [Modelos disponíveis](https://ai.google.dev/gemini-api/docs/models)
- [Grounding com Google Maps](https://ai.google.dev/gemini-api/docs/maps-grounding)
