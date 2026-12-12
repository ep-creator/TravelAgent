# Mapa do dia, correções do mapa e destino-país

> Data: 2026-10-05 · Origem: teste real do Enzo (viagem "Japão", 14 dias, família) com erros do mapa na tela e roteiro sem nenhum lugar real.

## 1. Erros vistos

| Erro na tela | Causa |
|---|---|
| `Cannot read properties of null (reading '0')` em `calcMatrices`, vindo de `map.resize()` (MapStage.tsx:70 e :359) | A matriz da câmera fica inválida (tamanho 0 ou coordenada NaN). Visto no navegador do Enzo: com a aba carregando escondida, `window.innerWidth` é 0 e o quadro do mapa nascia com 0 px de largura. O caminho exato até a falha não foi provado (o MapLibre troca um contêiner 0 por 400×300 internamente); a correção impede qualquer tamanho inútil e faz o quadro acompanhar o slot (rolagem, ponto de quebra, troca de página). Se o erro voltar, o próximo passo é capturar a pilha com a correção. |
| `Invalid LngLat object: (0, NaN)` em mousemove/mouseover/mouseout | Consequência do anterior: com a câmera num tamanho 0, qualquer evento do mouse vira coordenada NaN. |
| "This page couldn't load" | Os erros acima derrubam a página. |

## 2. Roteiro sem lugares (Japão)

"Japão" foi geocodificado como **país**: a coordenada é o centro do país. A planejadora escolheu bairros reais (Tóquio, Quioto…), mas a regra "descarta área a mais de 25 km do destino" jogou todos fora; sobrou o "Centro" do país, onde não há nada a 1,5 km. Resultado: 14 dias de tempo livre.

Regra nova: o destino guarda o **tipo** (`kind`: `city`, `region` ou `country`), vindo do código GeoNames que o geocode já recebe.

| kind | Códigos GeoNames | Distância máxima das áreas | Zoom do mergulho no chat |
|---|---|---|---|
| city | todo o resto (PPL*, etc.) | 25 km | 11,5 |
| region | ADM1, ADM2, ADMD, RGN, ISL, ISLS | 300 km | 7 |
| country | PCL, PCLI, PCLD, PCLF, PCLS, PCLIX | 5000 km (o centro do Brasil fica a ~2.200 km de Recife) | 5 |

Sem `kind` (perfis e viagens antigos): se o nome do destino é igual ao país, vale `country`; senão, `city`.

Para região e país, a planejadora escolhe cidades/bairros pelo território e agrupa dias seguidos na mesma cidade.

## 3. Mapa do dia (pedido do Enzo)

- O mapa da direita mostra o **traçado do dia**: os lugares do dia ligados na ordem da linha do tempo (já existe; voltará a aparecer com a correção 1 e com lugares reais pela correção 2).
- Ao **trocar de dia**, o traçado é refeito para o dia novo e o mapa enquadra o dia inteiro.
- Ao **clicar numa atividade** (Manhã, Almoço, Tarde…) que tem lugar, o mapa aproxima até aquele ponto, **sem apagar o traçado**, e o pino fica destacado. Clicar de novo na mesma atividade, trocar de dia ou usar "Ver o dia inteiro" volta a enquadrar o dia.
- Atividades sem lugar (tempo livre) não são clicáveis para o mapa.
- O traçado continua em linha reta tracejada (sem rota de ruas).

## 4. Análise de modelos (depois do código)

O Enzo ativou o faturamento no Google AI Studio. Depois das correções e do mapa, fazer uma análise com dados atuais (preço, limites do nível pago, modelos disponíveis) de quais modelos usar em cada papel (entrevistadora, planejadora, sugestões, troca), com custo estimado por conversa e por viagem, e recomendação de configuração (`CHAT_MODEL`, `PLANNER_MODEL` e reservas). Entregue como `docs/archive/ANALISE-MODELOS.md`.
