# Preços estimados, funil mais exigente e robustez da conversa

> Data: 2026-10-06 · Origem: teste real do Enzo (Japão em família, 14 dias) depois da divisão entrevistadora/planejadora.

## 1. O que o teste mostrou (com evidência)

| Sintoma | Causa (log `.next/dev/logs/next-development.log` do Enzo) |
|---|---|
| "A agente teve um problema para responder" | `AI_InvalidToolInputError` em `suggestReplies`: o modelo leve mandou **1** atalho (`["Montar roteiro"]`) e o esquema exige no mínimo 2 — a resposta inteira cai. |
| Conversa travada (toda mensagem dá erro) | `AI_MissingToolResultsError: Tool result is missing for tool call …`: uma busca de lugares demorou mais de 30 s, a resposta foi cortada e o histórico ficou com uma chamada de ferramenta sem resultado; dali em diante todo pedido falha. |
| "Não consegui buscar lugares agora" (sempre) | Na rede do Enzo, `overpass-api.de` responde **429** e `overpass.private.coffee` / `overpass.kumi.systems` estouram o tempo — até numa consulta mínima (medido no navegador dele). `overpass.openstreetmap.fr` respondeu em 3,3 s. |
| A agente diz "já dá para montar" cedo demais | O texto do prompt ainda manda "quando o perfil estiver completo, diga que já dá" e o modelo leve antecipa; e os obrigatórios eram só destino, dias, quem e ritmo — faltavam **época** e **de onde sai**. |
| Globo não mostra o lugar ao passar o mouse num atalho (pior no hemisfério sul) | O "espiar" gira o globo 48° fixos; o ponto cai fora da faixa visível do arco (medido: Recife em y=1530, Quioto em y=1426, tela com 777 px). No sul, a latitude do centro passa de −80° e é cortada. |
| Textos estranhos | "falta saber o destino e quando e por quantos dias"; "Tóquio, Tóquio, Japão"; "Japão em família" aparecendo como destino; nota de lugares sem o motivo; textos da tela inicial e do roteiro dizendo "nenhum preço". |

## 2. Decisões

### Obrigatórios para montar o roteiro
destino concreto (geocodificado) · **quando**: número de dias **e** mês/época (ou datas) · quem vai · ritmo · **de onde sai**.
A agente só fala em montar o roteiro quando o código diz que está tudo pronto; antes disso o prompt **proíbe** dizer que já dá.

### Preços (pedido do Enzo)
- Preços passam a ser permitidos **como estimativa**, sempre em faixa (mínimo–máximo) e marcados como estimativa, na moeda do perfil (padrão BRL).
- **Voos e hospedagem**: estimativa por pessoa (voo ida e volta saindo da cidade de origem) e por noite (no estilo de hospedagem do perfil); a agente pode conversar sobre isso no chat (o que cabe no orçamento, época mais barata), sempre como estimativa.
- **Atrações e restaurantes**: faixa de preço por pessoa em cada atividade do roteiro (0 quando é grátis).
- **Orçamento final estimado** na visão geral: voos, hospedagem, comida, transporte local e atividades, com total mínimo–máximo. **O código soma** (não confia no total do modelo): voos × pessoas, noites × diária, dias × pessoas × comida e transporte, soma das atividades × pessoas.
- Continua proibido inventar **notas**, **horários** e **lugares**.

### Robustez da conversa
- `suggestReplies` aceita de 1 a 4 atalhos; "Montar roteiro" nunca vira atalho (é o botão).
- Antes de mandar o histórico ao modelo, o servidor remove chamadas de ferramenta sem resultado.
- Busca de lugares na conversa com prazo de 15 s; na montagem continua 30 s.
- Servidores Overpass padrão, nesta ordem: `overpass.openstreetmap.fr`, `overpass-api.de`, `overpass.private.coffee`. Um servidor que falhou fica de fora por 5 minutos (memória do processo).
- A nota de lugares mostra o motivo real quando falha.

### Globo "espiando"
O deslocamento do centro é calculado pela geometria do horizonte para o ponto cair na faixa visível (a ~35% da altura visível do arco, a partir do topo do globo). Se o centro precisar passar de −80° (destinos bem ao sul), o globo gira de cabeça para baixo (bearing 180) e o centro vai para o norte do ponto.

### Textos
- Juntar itens com vírgula e "e" corretamente ("o destino, quando, e de onde sai" → "o destino, quando e de onde vocês saem").
- Nome do destino sem repetição ("Tóquio, Japão").
- Ideia de destino aparece como "Ideia" no caderno, não como "Destino".
- Tela inicial e roteiro: trocar "nenhum preço inventado" por "preços são estimativas".
