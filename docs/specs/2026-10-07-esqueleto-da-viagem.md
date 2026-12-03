# Esqueleto da viagem, dados reais do Google e roteiro guiado por atrações

> Data: 2026-10-07 · Origem: teste do Enzo depois da branch `precos-funil` + análise de roteiros de referência + design aprovado em 5 partes na conversa.

## 1. Problema

O que o Enzo viu no teste:

- O roteiro virou um **roteiro de comida**. As atrações, que deveriam ser o centro, quase não apareciam.
- A agente começava sem fechar **todas** as características-chave.
- Não olhou hotéis nem Airbnb, e não mostrou voos.
- O orçamento só foi **somado**, nunca **debatido** (o que é possível, o que a pessoa prefere).
- O lugar da estadia não entrou nas decisões, como alugar carro ou ter café da manhã incluso.

Causas no código:

- `buildTrip` busca 15 lugares por bairro misturando todos os tipos (`PER_AREA = 15`). Como o OpenStreetMap tem muito mais restaurantes e cafés que atrações, quase todos os 15 são de comida.
- Dois dos cinco períodos do dia (`lunch`, `evening`) são, na prática, de comida.
- Nada mede a importância de uma atração: um museu famoso pesa o mesmo que uma estátua de bairro.
- Não existe a noção de **base** (onde dormir e quantas noites), de **trecho** entre bases, nem de hospedagem escolhida.

## 2. O que os roteiros de referência ensinam

Foram analisados Nova Zelândia (oficial e um roteiro dia a dia da Ilha Sul com preços), Floresta Negra (3, 5 e 7 dias), um mês no Japão e a Itália (8, 15 e 20 dias).

| Prática boa | Onde aparece |
|---|---|
| **Bases antes dos dias**: escolher onde dormir e quantas noites, depois os passeios saindo de cada base | Japão, Floresta Negra, Itália |
| **Trecho entre bases** com meio de transporte, tempo e distância | Nova Zelândia, Itália |
| **Carro por trecho**, não para a viagem toda (trem entre cidades, carro só na Toscana ou na Floresta Negra) | Itália, Floresta Negra |
| **Hospedagem por faixa de preço** em cada parada | Ilha Sul |
| **Atração no centro do dia**, com duração e dicas práticas | Nova Zelândia, Ilha Sul |
| **Ritmo e descanso** (o ponto fraco do roteiro do Japão) | — |

Nenhum dos exemplos junta tudo. Os de inspiração não têm custo nem hospedagem, e o que tem preço é fixo e não conversa com o viajante. O app vai unir as duas coisas.

## 3. Decisões do Enzo

- A conversa sobre voo, hospedagem e carro acontece **antes** do roteiro, na própria conversa (abordagem A).
- Viram **obrigatórios**: orçamento, interesses, preferências de hospedagem e dirigir ou não, além dos atuais.
- Hospedagem: **bairro com motivo + hotéis reais + faixa de diária + links**.
- Dados do Google pela **SerpApi**: plano grátis (250 buscas/mês), com cache, contador e reserva (OpenStreetMap e estimativa) quando não houver chave, cota ou resposta. A chave fica no `.env.local` como `SERP_API_API_KEY`.

## 4. Fases da conversa

As fases são decididas pelo código, como o funil atual (`missingForItinerary` → `missingForFrame`):

1. **Entrevista.** A entrevistadora (modelo leve) faz perguntas até fechar todos os obrigatórios. Enquanto falta algo, o prompt proíbe falar de hospedagem, voo ou roteiro como se já desse para montar.
2. **Esqueleto.** Com os obrigatórios fechados, a entrevistadora chama `proposeFrame`, que roda no servidor com o modelo planejador e as fontes. O esqueleto aparece no chat. A pessoa discute, e a agente chama `adjustFrame` com o que mudou. Quando a pessoa aprova, a agente chama `approveFrame`.
3. **Roteiro.** O botão "Montar roteiro" só aparece com o esqueleto **aprovado**. A montagem preenche os dias e não muda bases, trechos nem hospedagem.

## 5. Obrigatórios

| Campo | Fechado quando |
|---|---|
| destino | geocodificado (como hoje) |
| quando | dias **e** (mês ou data de início), ou as duas datas (como hoje) |
| quem vai | `party.type` **e** `party.size`; com `children > 0`, `childrenAges` com o mesmo tamanho de `children` |
| ritmo | como hoje |
| origem | como hoje |
| orçamento | `budget.level` **ou** `budget.amount` |
| interesses | `interests` com pelo menos 1 item |
| hospedagem | `lodging.type` **e** `lodging.breakfast` definido |
| dirigir | `driving` definido |

Mudanças no perfil (`profile.ts`):

- `party.children?: number` e `party.childrenAges?: number[]` (0–17).
- `lodging` deixa de ser um enum e vira um objeto: `{ type: "hotel" | "apartment" | "guesthouse" | "hostel", breakfast: "required" | "nice" | "no", notes?: string }`. **Compatibilidade:** um perfil antigo com `lodging` em string vira `{ type: <mapa do valor antigo> }` na leitura (`z.preprocess`). Como `breakfast` fica faltando, a agente pergunta só isso.
- `driving?: "yes" | "no" | "if-worth"`.

`TOPIC_ORDER`: destino → quando → quem vai → ritmo → origem → orçamento → interesses → hospedagem → dirigir → (opcionais: comida, evitar).

A frase do que falta (`readiness`) e o rótulo do assunto (`topicLabel`) cobrem os campos novos com frases curtas: "o orçamento", "o que vocês querem ver", "o tipo de hospedagem e se fazem questão de café da manhã", "se alguém vai dirigir".

## 6. O esqueleto (`TripFrame`)

Fica em `src/lib/frame/schema.ts`. Cada número traz a origem: `source: "google" | "estimate" | "osm"` e `fetchedAt?` (ISO).

```
TripFrame {
  version: number                       // cresce a cada ajuste
  status: "draft" | "approved"
  currency: string                      // a do perfil (currencyOf)
  people: { adults, children, childrenAges }
  dates: { start, end, example: boolean }   // example = datas de exemplo no meio do mês
  bases: Base[]                         // na ordem da viagem
  legs: Leg[]                           // origem → base1 → … → baseN → origem
  flights: { options: FlightOption[]; chosen: number; typicalRange?: Range; level?: "low"|"typical"|"high"; searchUrl }
  car: { perBase: Record<baseId, { use: boolean; why: string }> }
  budget: FrameBudget                   // somado pelo código
  notes: string[]                       // avisos (cota acabou, datas de exemplo…)
}
Base { id, name, latitude, longitude, nights, why, anchors: string[] /*2–4 nomes*/, dayTrips: string[],
       areas: StayArea[], chosenArea: number, chosenStay: number | null }
StayArea { name, latitude, longitude, why, stays: Stay[] /*até 3*/ }
Stay { name, latitude?, longitude?, nightly?: Range, total?: Range, rating?, reviews?, amenities: string[],
       breakfast?: boolean, link?: string, source }
Leg { from, to, mode: "flight"|"train"|"bus"|"car"|"ferry", durationMin?, costPerPerson?: Range, source, why? }
FlightOption { label: "cheapest"|"best", price: Range /*total do grupo*/, airlines: string[], stops, durationMin, source, link? }
```

Regras da planejadora para bases (no prompt, com conferência pelo código):

- A soma das noites é `dias − 1`.
- Ritmo tranquilo: base com pelo menos 2 noites. Com criança menor de 6 anos: pelo menos 3, a não ser numa parada de 1 noite justificada (ex.: Hakone).
- Passeio de um dia sai de uma base e vai em `dayTrips`; ele não cria base nova.
- Carro só quando `driving` é `yes` ou `if-worth`, e só por base, com o motivo.
- Bases a mais de `AREA_MAX_KM[kind]` do destino são descartadas, como hoje com as áreas.

Orçamento parcial (`frame/budget.ts`), somado pelo código:

- **voo**: total do grupo da opção escolhida;
- **trechos**: soma de `costPerPerson × pessoas`;
- **hospedagem**: `nightly × noites` do `chosenStay`; se não houver, a faixa do bairro;
- **carro**: diária estimada × noites das bases com carro;
- **comida**: `foodPerDayPerPerson × dias × pessoas`, com `0,85×` quando o café está incluso;
- **transporte local**: estimado.

Saída: `{ lines, total, vsBudget?: { status: "under"|"within"|"over"; diff: Range } }`.

## 7. Ferramentas da conversa

As três ferramentas recebem o frame atual. O cliente manda `frame` no corpo de `/api/chat`, como já faz com `profile`, e cada ferramenta devolve o frame novo.

- `proposeFrame({})`: só funciona com `missingForFrame(profile)` vazio; senão devolve erro dizendo o que falta. Monta o esqueleto inteiro (§9).
- `adjustFrame({ change })`: `change` é uma união discriminada:
  - `{ kind: "nights", base, nights }`;
  - `{ kind: "removeBase", base }` / `{ kind: "addBase", name, nights, after }`;
  - `{ kind: "chooseArea", base, area }` / `{ kind: "chooseStay", base, area, stay }`;
  - `{ kind: "stayType", type }` (refaz as buscas de hospedagem);
  - `{ kind: "car", base, use }`;
  - `{ kind: "chooseFlight", option }`;
  - `{ kind: "dates", start, end }` (refaz o voo e a hospedagem);
  - `{ kind: "cheaper" }` (a planejadora propõe cortes e o código aplica).

  O código refaz as contas e só gasta busca quando a mudança exige. Mudanças estruturais (adicionar ou remover base) voltam ao modelo planejador, com o frame atual.
- `approveFrame({})`: muda `status` para `approved`. Qualquer `adjustFrame` posterior volta a `draft`.

**Tokens:** a saída das ferramentas para o modelo usa `toModelOutput` com um **resumo** (bases com noites, opções de hotel em uma linha, total). O frame completo vai só para a interface. Isso evita mandar o JSON inteiro a cada turno.

Prompt da entrevistadora:

- descreve as fases;
- proíbe inventar preços quando há frame (os números vêm do frame);
- manda chamar `adjustFrame` em vez de "prometer" mudanças;
- manda não chamar `proposeFrame` de novo quando já existe frame (usar `adjustFrame`).

## 8. Fontes de dados (`src/lib/sources/`)

Cada função devolve o mesmo formato, venha do Google ou da reserva, sempre com `source`.

| Função | SerpApi (principal) | Reserva |
|---|---|---|
| `findFlights` | `google_flights` (`departure_id`/`arrival_id` IATA, ida e volta, `adults`, `children`, `currency`, `hl=pt-BR`, `gl=br`). Usa `best_flights` / `other_flights` e `price_insights` (`lowest_price`, `typical_price_range`, `price_level`) | Estimativa do modelo planejador + link do Google Flights |
| `findStays` | `google_hotels` (`q` = "bairro, cidade", `check_in_date`/`check_out_date`, `adults`, `children`, `children_ages`, `currency`, `vacation_rentals=true` para `apartment`, `min_price`/`max_price` pelo nível de orçamento, `amenities` para café quando `breakfast = required`). Até 3 por bairro, ordenados por nota × avaliações dentro da faixa | OSM `tourism=hotel|guest_house|hostel|apartment` perto do bairro + diária estimada + links Booking/Airbnb |
| `findAttractions` | `google_maps` (`type=search`, `q` = "atrações turísticas" e um termo por interesse, `ll` da base). Ordena por `reviews` e guarda `rating`, `hours`, `price`, `gps_coordinates` | OSM com prioridade para `wikidata`/`wikipedia` (§10) |
| `findFood` | `google_maps` (`q` = "restaurantes", `ll` da âncora, zoom de bairro) | OSM food/cafe |
| `travelTime` | `google_maps_directions` (carro e transporte público) | Estimativa pela distância |

**Aeroportos:** a planejadora devolve os códigos IATA de origem e destino (vários separados por vírgula). O código valida `/^[A-Z]{3}(,[A-Z]{3})*$/`. Um erro da busca leva à reserva.

**Datas:** sem datas, `dates.example = true` com a ida no dia 10 do mês (ou no primeiro dia 10 futuro). A nota diz "datas de exemplo; diga as suas para refazer".

**Cliente SerpApi** (`sources/serpapi.ts`):

- Usa `fetch` com timeout de 20 s.
- Cache em disco em `.data/serp-cache/<sha1(params sem api_key)>.json`, válido por 6 h.
- Conta as buscas por esqueleto (até 20 para propor, até 6 por ajuste). Quando estoura, devolve `{ ok: false, reason: "budget" }` e a fonte usa a reserva.
- Trata como falha e manda para a reserva: chave ausente, HTTP 429, `error` contendo "run out of searches", timeout e qualquer erro.
- Nunca registra a URL com a chave.

**Contador:** `GET /api/usage` lê `https://serpapi.com/account.json` (não gasta busca) e devolve `{ used, limit, left }`, com cache de 5 min. Se falhar, usa um contador local por mês em `.data/serp-usage.json`.

## 9. Montagem do esqueleto (`frame/propose.ts`)

1. **Planejadora (modelo forte)**: recebe o dossiê (`buildBrief`) e devolve as bases (nome, coordenadas, noites, motivo, âncoras e bate-voltas), os trechos (meio, motivo), o carro por base, os aeroportos IATA, 2 ou 3 bairros por base com o motivo, e as estimativas de reserva (trechos, comida/dia, transporte local, carro/dia e voo, se a busca falhar).
2. **Código**: confere as noites, as distâncias e os IATA, e corrige ou descarta o que estiver fora da regra.
3. **Fontes**: o voo (1 busca); a hospedagem por bairro (até 3 bairros × bases, dentro do teto, começando pelo primeiro bairro de cada base); o `travelTime` dos trechos terrestres (até 3). O que não couber no teto usa a reserva.
4. **Código**: escolhe as opções padrão (`chosenArea = 0`, `chosenStay` = a melhor dentro da faixa, voo "best"), calcula o orçamento e devolve o frame.

Progresso: a ferramenta não faz streaming; a interface mostra "Montando o esqueleto…" enquanto a ferramenta roda. O limite é 45 s. Acima disso, sai o que estiver pronto, com reservas.

## 10. Roteiro guiado por atrações (mudanças em `trip/build.ts`)

- **Entrada**: perfil + frame aprovado. Sem frame aprovado, a rota recusa com "Aprove o esqueleto primeiro."
- **Buscas por base**:
  - `findAttractions`: até 20, nos interesses. Na reserva OSM, a consulta pede `sight|museum|park|viewpoint` separada da comida e ordena primeiro quem tem `wikidata`/`wikipedia`, depois pela distância.
  - `findFood`: só depois de o modelo escolher as âncoras de cada dia, num segundo passo leve. O código busca a comida perto das âncoras escolhidas (até 3 grupos de âncoras por base) e o próprio código encaixa as refeições (`assignMeals`: a mais bem avaliada a até 800 m da âncora do período). É determinístico e não gasta outra chamada ao modelo.
  - Sem cota: o mesmo, com o OSM.
- **Tipos de dia**: `normal | daytrip | travel | free`.
  - Ritmo tranquilo: 1 âncora + 1 secundária; moderado: 2 âncoras; intenso: 3.
  - Com criança menor de 6 anos ou ritmo tranquilo, o modelo inclui um meio dia livre a cada ~4 dias.
  - Os dias de deslocamento usam o trecho do frame e só uma atividade leve.
- **Itens**: ganham `role: "anchor" | "secondary" | "meal"`, `durationMin?`, `tip?`.
  - Refeição tem `near?: itemId`.
  - Café da manhã no hotel quando `breakfast` está incluso (item sem lugar).
  - Almoço e jantar ficam perto da âncora do período ou, sem lugar bom perto, como "livre perto de X".
- **Conferência pelo código**:
  - todo dia `normal` tem ao menos 1 item não-comida com lugar;
  - no máximo 2 refeições com lugar por dia;
  - lugares só da lista;
  - a base do dia bate com o frame (sequência de noites);
  - itens inválidos são removidos, com aviso.
- **Orçamento final** (`trip/budget.ts`): usa as linhas do frame (voo, trechos, hospedagem, carro) + ingressos das atrações (sem refeições) + comida/dia ajustada pelo café + transporte local. Cada linha tem `source`.
- **Trocar atividade**: âncora por outra atração da mesma base; refeição por outra perto da mesma âncora.
- **Viagens antigas**: sem `frame`, sem `role` e sem `type` do dia, abrem como hoje.

## 11. Interface

- **Cartão do esqueleto no chat** (`components/frame/FrameCard.tsx`): aparece para `tool-proposeFrame` / `tool-adjustFrame` concluídos. Só o último fica aberto; os anteriores aparecem recolhidos como "versão anterior". Seções:
  - **Rota**: origem ✈ bases (noites) ✈ origem, com meio, tempo e custo por trecho;
  - **Voo**: 2 opções, selo baixo/típico/alto e link;
  - **Hospedagem**: abas por base, bairros com o motivo, opções com diária/total/nota/comodidades/link e botão **Escolher**;
  - **Carro**: por base, com o motivo;
  - **Orçamento parcial**: linhas, total e comparação com o orçamento da pessoa;
  - **Aprovar esqueleto** e atalhos de ajuste.

  Botões mandam uma mensagem de texto pré-formatada ("Escolho o bairro X em Quioto, hotel Y"), e a agente aplica a mudança com `adjustFrame`. Cada número tem a marca da origem (Google + data, ou "estimativa").
- **Caderno**: seção "Esqueleto" com resumo e selo `rascunho`/`aprovado`. "Montar roteiro" só aparece com `approved`.
- **Mapa do chat**:
  - com frame, mostra as bases numeradas e a linha da rota (reaproveita o traçado do dia);
  - passar o mouse num bairro ou hotel do cartão faz um `peek` até o ponto.
- **Tela do roteiro**:
  - seção **Logística** antes dos dias (voo, trechos, hospedagem por base, carro, links);
  - cabeçalho do dia com base, hotel e selo do tipo;
  - âncoras em destaque (nome maior, duração, ingresso, dica) e refeições discretas abaixo da âncora;
  - no mapa do dia, o traçado começa e termina no hotel, com pino próprio;
  - orçamento com a origem de cada linha.
- **Rodapé do chat**: "Buscas Google este mês: N/250" (âmbar abaixo de 25), lido de `/api/usage`. Sem chave, o rodapé não aparece.
- **Passagem para a montagem**: `handoff` passa a levar também o `frame`, e a rota `/api/trips` valida que ele está `approved`.

## 12. Erros e limites

- Cada fonte cai na reserva sozinha, e o frame sempre sai.
- Uma nota no frame aparece uma vez no chat quando a cota acaba.
- `proposeFrame` sem os obrigatórios devolve erro em texto, que a agente lê e usa para perguntar o que falta.
- Se a planejadora devolver bases inválidas, há 1 nova tentativa com o erro no prompt. Se falhar de novo, a resposta é amigável: "não consegui montar o esqueleto agora".
- A chave nunca chega ao navegador. Logs e erros não incluem a URL.

## 13. Testes

- Fontes com respostas **gravadas** em `src/lib/sources/__fixtures__/`, com o formato da documentação da SerpApi, e `fetch` simulado. Os testes cobrem:
  - cache;
  - teto de buscas;
  - os quatro modos de falha (sem chave, 429, timeout e erro);
  - reserva OSM.

  Nenhum teste gasta cota.
- Frame: regras de noites, distância e IATA, `adjustFrame` (cada `kind`), o orçamento parcial e a compatibilidade de `lodging` antigo.
- Funil: `missingForFrame`, a ordem dos assuntos, as frases do que falta e o prompt por fase.
- Roteiro: a conferência (âncora por dia, refeições ≤ 2, base do dia), o orçamento final com origem e viagens antigas.
- **Verificação real no fim**, no computador do Enzo, com 2 ou 3 buscas: Recife → Tóquio (voo) e um bairro de Tóquio (hotéis).

## 14. Fora do escopo

- Reserva ou compra dentro do app.
- Tripadvisor, Travel Explore e promoções de voo.
- Rotas de rua no mapa (continua linha tracejada).
- Datas flexíveis de voo ("o mês mais barato").
- Multi-destino com voos internos comprados à parte além de um trecho de avião simples estimado.
