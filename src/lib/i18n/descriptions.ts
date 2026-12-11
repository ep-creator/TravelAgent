/**
 * Descrições dos campos dos esquemas (o que o modelo lê sobre cada campo), do português para o inglês.
 * A chave é o texto exato do `.describe()` em português; um teste garante que nenhuma fica sem tradução.
 */
export const DESCRIPTIONS_EN: Record<string, string> = {
  // geocode, clima, lugares
  "Nome do lugar, ex.: 'Recife' ou 'Kyoto'": "Place name, e.g. 'Recife' or 'Kyoto'",
  "Código ISO de 2 letras para desambiguar, ex.: 'BR'": "2-letter ISO code to disambiguate, e.g. 'BR'",
  "Mês da viagem, 1 = janeiro": "Month of the trip, 1 = January",
  "Raio da busca em metros": "Search radius in meters",
  "Tipos de lugar": "Kinds of place",
  // perfil
  "Nome da cidade/região como o usuário vai reconhecer": "City/region name as the user will recognize it",
  "Estado/província": "State/province",
  "Copie o 'kind' do geocode: city, region ou country": "Copy the 'kind' from geocode: city, region or country",
  "Quando ainda não há destino fixo: a vontade em texto (ex.: 'montanha e comida boa')":
    "When there's no fixed destination yet: the wish in words (e.g. 'mountains and good food')",
  "Cidade de onde o viajante sai": "City the traveler leaves from",
  "Quantas crianças (menores de 18) vão": "How many children (under 18) are going",
  "Idade de cada criança": "Age of each child",
  "Ex.: 'com criança de 4 anos'": "E.g. 'with a 4-year-old'",
  "Mês ou época, ex.: 'novembro'": "Month or season, e.g. 'November'",
  "ISO yyyy-mm-dd": "ISO yyyy-mm-dd",
  "required = faz questão de café da manhã; nice = seria bom; no = tanto faz": "required = breakfast is a must; nice = would be good; no = doesn't matter",
  "Alguém vai dirigir? yes, no ou if-worth (se valer a pena)": "Will anyone drive? yes, no or if-worth (if it's worth it)",
  "Anotações curtas (uma frase) sobre o que for importante e não couber nos outros campos":
    "Short notes (one sentence each) on anything important that doesn't fit the other fields",
  "Campos deste patch que você DEDUZIU, em vez de o usuário ter dito": "Fields in this patch that you INFERRED instead of the user saying them",
  "Campos que o usuário corrigiu e devem ser apagados": "Fields the user corrected that must be cleared",
  "Regras novas que o viajante exige": "New rules the traveler demands",
  "A regra nas palavras do viajante": "The rule in the traveler's own words",
  "Só em lodgingParking": "Only for lodgingParking",
  "minNightsPerBase (noites) / maxTransferHours (horas)": "minNightsPerBase (nights) / maxTransferHours (hours)",
  "Ausente = viagem inteira": "Absent = the whole trip",
  "Ids de regras a remover; id 'auto-*' desliga a regra automática": "Ids of rules to remove; an 'auto-*' id turns the automatic rule off",
  "Fatos novos sobre o viajante ou o que ele já tem (documento, carteira, ingresso comprado, reserva feita, saúde), uma frase cada":
    "New facts about the traveler or what they already have (document, driving permit, ticket bought, booking made, health), one sentence each",
  "Ids de fatos a remover": "Ids of facts to remove",
  // sugestões de destino
  "Nome do lugar (cidade ou região)": "Place name (city or region)",
  "Uma frase com o motivo, ligada ao que a pessoa quer": "One sentence with the reason, tied to what the person wants",
  // roteiro dia a dia (PlanSchema)
  "Número do dia, igual ao do plano de dias": "Day number, the same as in the day plan",
  'Dia "travel" fica "travel"; num dia "normal" use "normal", "daytrip" (bate-volta) ou "free" (livre)':
    'A "travel" day stays "travel"; on a "normal" day use "normal", "daytrip" (day trip) or "free" (free day)',
  "Título curto do dia": "Short title for the day",
  "Uma frase sobre o espírito do dia": "One sentence about the spirit of the day",
  "Horário sugerido de início (ex.: '09:30') quando horário/fila importa, ou null se flexível":
    "Suggested start time (e.g. '09:30') when timing or lines matter, or null if flexible",
  "id EXATO da atração na lista (ex.: 'P1'), ou null para tempo livre": "EXACT id of the attraction in the list (e.g. 'P1'), or null for free time",
  "Nome da atração da lista, ou algo como 'Tarde livre'": "Name of the attraction from the list, or something like 'Free afternoon'",
  "Por que encaixa neste viajante, em 1 frase": "Why it fits this traveler, in 1 sentence",
  "anchor = o centro do período; secondary = complemento perto dela": "anchor = the center of the time slot; secondary = a nearby complement",
  "Tempo sugerido no lugar, em minutos": "Suggested time at the place, in minutes",
  "Dica prática curta (horário, ingresso, fila), ou null": "Short practical tip (timing, tickets, lines), or null",
  "Ingresso estimado por pessoa (0–0 se grátis); null sem lugar": "Estimated ticket per person (0–0 if free); null without a place",
  "Visto, passaporte, vacinas e seguro-viagem para quem sai da origem": "Visa, passport, vaccines and travel insurance for someone leaving from the origin",
  "Moeda local, cartão vs espécie, impostos (ex.: sales tax) e cultura de gorjetas": "Local currency, card vs cash, taxes (e.g. sales tax) and tipping culture",
  "Tomadas, voltagem e dica de internet/eSIM": "Plugs, voltage and an internet/eSIM tip",
  "Como ir do aeroporto ao hotel, passe de transporte local, pedágios e estacionamento": "Getting from the airport to the hotel, local transport passes, tolls and parking",
  "O que levar na mala considerando o clima real da época e os passeios": "What to pack for the real weather of the season and the outings",
  "Cuidados reais de segurança, golpes comuns e etiqueta local": "Real safety precautions, common scams and local etiquette",
  "O que precisa reservar com antecedência (atrações disputadas, parques, carro, restaurantes) e quando":
    "What needs booking in advance (popular attractions, parks, car, restaurants) and when",
  "Voo ida e volta por pessoa, saindo da cidade de origem": "Round-trip flight per person, from the origin city",
  "Diária de hospedagem para o grupo todo, no estilo do perfil": "Nightly lodging for the whole group, in the profile's style",
  "Comida por dia por pessoa": "Food per day per person",
  "Transporte local por dia por pessoa": "Local transport per day per person",
  // ajuste e troca do roteiro
  "1 a 2 frases em português explicando o que mudou": "1 to 2 sentences in English explaining what changed",
  "1 frase: por que atende ao pedido": "1 sentence: why it meets the request",
  "Dica prática curta para este lugar, ou null": "Short practical tip for this place, or null",
  "Duração sugerida em minutos, ou null": "Suggested duration in minutes, or null",
  // planejadora do esqueleto
  "Nome real do bairro, como os moradores chamam": "Real neighborhood name, as locals call it",
  "Latitude aproximada do coração do bairro": "Approximate latitude of the heart of the neighborhood",
  "Longitude aproximada do coração do bairro": "Approximate longitude of the heart of the neighborhood",
  "Por que se hospedar aqui, em 1 frase": "Why stay here, in 1 sentence",
  "Cidade onde o viajante dorme": "City where the traveler sleeps",
  "Noites nesta base": "Nights at this base",
  "Por que esta base, em 1 ou 2 frases": "Why this base, in 1 or 2 sentences",
  "2 a 4 atrações-âncora desta base": "2 to 4 anchor attractions for this base",
  "Passeios de um dia que saem desta base (podem ficar vazios)": "Day trips that leave from this base (can be empty)",
  "2 ou 3 bairros para se hospedar, o melhor primeiro": "2 or 3 neighborhoods to stay in, best first",
  "Custo estimado por pessoa (0–0 nos voos de ida e volta)": "Estimated cost per person (0–0 for the round-trip flights)",
  "Na ordem: origem → base 1 → … → última base → origem": "In order: origin → base 1 → … → last base → origin",
  "Uma entrada por base": "One entry per base",
  "Código IATA do aeroporto de origem (ex.: REC); vários separados por vírgula": "IATA code of the origin airport (e.g. REC); several separated by commas",
  "Código IATA do aeroporto de chegada (ex.: NRT,HND)": "IATA code of the arrival airport (e.g. NRT,HND)",
  "Voo de ida e volta por pessoa, se a busca falhar": "Round-trip flight per person, if the search fails",
  "Diária de hospedagem para o grupo todo": "Nightly lodging rate for the whole group",
  // ajustes do esqueleto
  "Id ou nome da base (sem distinguir maiúsculas nem acentos)": "Base id or name (case- and accent-insensitive)",
  "Cidade da nova base": "City of the new base",
  "Base depois da qual a nova entra": "Base after which the new one goes",
  "Índice ou nome do bairro": "Neighborhood index or name",
  "Índice ou nome da estadia": "Stay index or name",
  "Índice da opção ou cheapest/best": "Option index or cheapest/best",
  "Pedido livre para ajustar o esqueleto (ex.: trocar transporte para trem, pedir bairro mais boêmio, incluir bate-volta)":
    "Free-form request to adjust the trip outline (e.g. switch transport to train, ask for a livelier neighborhood, add a day trip)",
  // mudanças na viagem pronta (applyTripOps) e busca de hotéis
  "Operações aplicadas juntas, na ordem, como uma mudança só (tudo ou nada)": "Operations applied together, in order, as a single change (all or nothing)",
  "A resposta da pessoa que resolve o achado, curta e nas palavras dela (obrigatória se o achado for importante)":
    "The person's reply that settles the finding, short and in their words (required if the finding is important)",
  "Base da viagem: id ou nome, como no resumo": "Base of the trip: id or name, as in the summary",
  "Texto livre no lugar do bairro, ex.: 'perto da estação'": "Free text instead of the neighborhood, e.g. 'near the station'",
};
