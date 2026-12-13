import type { Locale } from "@/lib/i18n/locale";

/** O que as ferramentas dizem ao modelo, por idioma (o português é o de sempre). */
export const TOOLS_TEXT = {
  pt: {
    NO_FRAME: "Ainda não há esqueleto; use proposeFrame.",
    findingNotOpen: "Esse achado não está aberto (já foi fechado ou o id está errado); nada mudou.",
    resolveLimit: (max: number) => `Já fechei ${max} achados neste turno, o máximo; nada mudou. Deixe os outros abertos e diga à pessoa quais ainda estão.`,
    answerRequired: "Esse achado é importante: para fechá-lo, passe em answer a resposta da pessoa que o resolve (curta, nas palavras dela); nada mudou.",
    FRAME_FAILED: "Não consegui montar o esqueleto agora.",
    ADJUST_FAILED: "Não consegui ajustar o esqueleto agora.",
    OLD_FORMAT: "Esqueleto anterior (formato antigo).",
    APPROVED_NOW: 'Esqueleto aprovado agora. Avise a pessoa que o botão "Montar roteiro" está liberado.',
    CALL_PROPOSE: "Agora chame proposeFrame.",
    FRAME_STALE: "O esqueleto ficou desatualizado; chame proposeFrame de novo.",
    replaced: (v: number) => `Esqueleto v${v} (substituído).`,
    discarded: (v: number) => `Esqueleto v${v} (descartado: o perfil mudou).`,
    rulesDropped: (n: number, max: number) =>
      `A viagem já tem o máximo de ${max} regras: ${n === 1 ? "1 regra ficou" : `${n} regras ficaram`} de fora. Não diga "Anotei a regra" para ${n === 1 ? "ela" : "elas"}; avise a pessoa do limite e ofereça tirar alguma regra para abrir espaço.`,
    factsDropped: (n: number, max: number) =>
      `A viagem já tem o máximo de ${max} fatos: ${n === 1 ? "1 fato ficou" : `${n} fatos ficaram`} de fora. Avise a pessoa do limite e ofereça tirar algum fato que não vale mais.`,
    lodgingNeedsType: "Não registrei a hospedagem: registre também o tipo de hospedagem (hotel, apartment, guesthouse ou hostel) junto com o café da manhã.",
    proposeFailedTurn: "Já houve falha ao montar o esqueleto neste turno; responda à pessoa agora sem chamar proposeFrame de novo.",
    stillMissing: (m: string) => `Ainda falta saber ${m}.`,
    frameExists: "Já existe um esqueleto; use adjustFrame.",
    conflict:
      "A viagem mudou fora desta conversa (em outra aba ou por um botão) e nada foi alterado. Avise a pessoa e peça para ela repetir o pedido; não tente de novo neste turno.",
    readyProfileOnly: (keys: string[]) =>
      `Com o roteiro pronto, o perfil só guarda regras, notas, comida, interesses e o que evitar; ficou de fora: ${keys.join(", ")}. Datas, bases, hospedagem e voo mudam com applyTripOps.`,
    ideasDown: "Sugestões de destino indisponíveis agora.",
    ideasFailed: "Não consegui pensar em destinos agora.",
    ideasPrompt: (profile: string, wish: string) => `Você ajuda a escolher destinos de viagem. Sugira 2 ou 3 destinos reais, variados entre si, para este viajante. Responda em português do Brasil. Em "why", dê uma frase com o motivo, pode citar uma faixa de custo estimada (dizendo que é estimativa), sem inventar notas ou horários.

Perfil atual (JSON): ${profile}
O que a pessoa quer: ${wish}`,
    desc: {
      geocode:
        "Encontra um lugar real e suas coordenadas. Use sempre que o viajante citar uma cidade, região ou país como destino. Se vier mais de um candidato plausível, pergunte qual é.",
      getClimate:
        "Clima típico do destino num mês (médias de máxima/mínima e chuva dos últimos 3 anos, dados observados). Use quando o mês da viagem for conhecido ou para comparar épocas. Não é previsão.",
      searchPlaces:
        "Lugares reais perto de um ponto (OpenStreetMap): restaurantes, cafés, atrações, museus, parques, mirantes, mercados, bares. Use para citar lugares concretos; só fale de lugares que vierem daqui. Não há notas nem preços nesses dados; se falar de custo, é só como faixa estimada.",
      updateTravelerProfile:
        "Registra no perfil da viagem algo que o viajante disse ou que você deduziu com segurança. Chame toda vez que aprender algo novo (companhia, datas, ritmo, comida, o que evitar, orçamento, origem). O que for importante e não couber nos outros campos vai em notes, uma frase curta por item. Para destination, use só coordenadas vindas de geocode e copie o kind do candidato (city, region ou country). Quando o viajante disser algo imperativo sobre a viagem (\"só\", \"nunca\", \"não quero\", \"tem que\", \"sem\"), registre em addRules: text com as palavras dele, kind (lodgingParking com parking onsite|nearby, breakfast, minNightsPerBase com value, noLuggageStops, maxTransferHours com value, ou free), baseName se valer só para uma cidade. Preferência fraca (\"seria bom\") não é regra. Quando o viajante contar algo factual sobre si ou sobre o que já tem (nacionalidade do passaporte, carteira internacional, ingresso já comprado, reserva já feita, restrição de saúde ou mobilidade), registre em addFacts, uma frase curta por fato; para tirar um fato que deixou de valer, removeFacts com o id. Fato não é regra: o que ele exige é regra; o que ele é ou já tem é fato (uma resposta pode gerar os dois).",
      proposeFrame:
        "Monta o esqueleto da viagem (bases e noites, bairros e hospedagem, voo, trechos e orçamento) com buscas reais. Chame assim que os obrigatórios estiverem completos. Só uma vez: com esqueleto já existente, use adjustFrame. Demora alguns segundos.",
      adjustFrame:
        "Aplica ao esqueleto UMA mudança que a pessoa pediu: noites de uma base (nights), tirar ou acrescentar base (removeBase, addBase), bairro (chooseArea, índice ou nome) ou estadia (chooseStay, índices ou nomes, como no resumo), tipo de hospedagem (stayType), carro numa base (car), opção de voo (chooseFlight), datas (dates, AAAA-MM-DD), deixar mais barato (cheaper) ou pedido livre/estrutural como trocar transporte entre bases, outro estilo de bairro ou bate-volta (custom). Devolve o esqueleto novo, de volta a rascunho.",
      approveFrame: "Marca o esqueleto como aprovado. Chame só quando a pessoa disser que aprova o esqueleto como está.",
      suggestDestinations:
        "Sugere 2 ou 3 destinos com o modelo mais forte. Use quando a pessoa não tem destino e quer ideias. Passe a vontade dela em uma frase. Apresente as opções com o motivo de cada uma; depois de escolhida, chame geocode.",
      suggestReplies:
        "Mostra de 1 a 4 respostas rápidas clicáveis para a pergunta que você acabou de fazer. São atalhos opcionais: o viajante sempre pode responder livremente. Nunca inclua \"Montar roteiro\". Use no máximo uma vez por resposta, depois do texto.",
      searchHotels:
        "Busca hotéis reais (Google Hotels) para uma base da viagem, nas datas e para o grupo da viagem; query troca o bairro por um texto livre. Só consulta: não muda nada. Para ficar com um deles, chame applyTripOps com pinHotel e o nome.",
      applyTripOps:
        "Muda a viagem: aplica de 1 a 10 operações como uma mudança só (tudo ou nada). Dias (day = número do dia; index = posição do item no dia, como no resumo): moveItem, moveToDay, updateItem, removeItem, addItem, updateDay, swapDays; swapStop troca uma parada por um lugar já da viagem (placeId); refineDays refaz um dia (day) ou a viagem toda com uma instrução. renameTrip; addRule e removeRule (id da regra); addFact (text) e removeFact (id do fato). Esqueleto (base = id ou nome): setHotel (bairro e estadia por índice ou nome), pinHotel (fixa um hotel pelo nome, ex.: vindo de searchHotels), setArea, setCar, setFlight (índice, cheapest ou best), setStayType; estruturais, que refazem só os dias afetados: setNights, removeBase, addBase (after = a base anterior), replaceBase, setDates (AAAA-MM-DD), cheaper e frameCustom (pedido livre). No máximo uma operação demorada (refineDays, setArea, setStayType, pinHotel e as estruturais) por chamada e uma chamada com ela por resposta. Itens de check-in são gerados pelo código: só podem ser removidos. Devolve ok: true com changes (o que mudou) e findings (achados da checagem), ou ok: false com o erro, e então nada mudou.",
      undoLastChange:
        "Desfaz a última mudança da viagem, seja da conversa ou de um botão (volta a versão anterior inteira). Chame só quando a pessoa pedir para desfazer.",
      resolveFinding:
        "Fecha um achado aberto da revisão (id da lista de achados abertos) que a resposta da pessoa resolveu: ele some da lista e o cartão dele na conversa fica como resolvido, com a resposta em answer à vista da pessoa (que pode reabrir). Em answer, a resposta da pessoa que o resolve, curta e nas palavras dela (obrigatória nos achados importantes). No máximo 2 por turno. Não muda a viagem: registre antes o fato ou a regra que a resposta trouxe.",
    },
  },
  en: {
    NO_FRAME: "There's no trip outline yet; use proposeFrame.",
    findingNotOpen: "That finding isn't open (it was already closed or the id is wrong); nothing changed.",
    resolveLimit: (max: number) => `Already closed ${max} findings this turn, the maximum; nothing changed. Leave the others open and tell the person which ones still are.`,
    answerRequired: "That finding is important: to close it, pass in answer the person's reply that settles it (short, in their words); nothing changed.",
    FRAME_FAILED: "Couldn't put the trip outline together right now.",
    ADJUST_FAILED: "Couldn't adjust the trip outline right now.",
    OLD_FORMAT: "Earlier trip outline (old format).",
    APPROVED_NOW: 'Trip outline approved just now. Tell the person the "Build itinerary" button is now available.',
    CALL_PROPOSE: "Now call proposeFrame.",
    FRAME_STALE: "The trip outline is out of date; call proposeFrame again.",
    replaced: (v: number) => `Trip outline v${v} (replaced).`,
    discarded: (v: number) => `Trip outline v${v} (discarded: the profile changed).`,
    rulesDropped: (n: number, max: number) =>
      `The trip already has the maximum of ${max} rules: ${n === 1 ? "1 rule was" : `${n} rules were`} left out. Don't say "Noted the rule" for ${n === 1 ? "it" : "them"}; tell the person about the limit and offer to drop a rule to make room.`,
    factsDropped: (n: number, max: number) =>
      `The trip already has the maximum of ${max} facts: ${n === 1 ? "1 fact was" : `${n} facts were`} left out. Tell the person about the limit and offer to drop a fact that no longer holds.`,
    lodgingNeedsType: "I didn't record the lodging: also record the type of lodging (hotel, apartment, guesthouse or hostel) together with breakfast.",
    proposeFailedTurn: "Building the trip outline already failed this turn; reply to the person now without calling proposeFrame again.",
    stillMissing: (m: string) => `Still need to know ${m}.`,
    frameExists: "A trip outline already exists; use adjustFrame.",
    conflict:
      "The trip changed outside this conversation (in another tab or with a button) and nothing was changed. Tell the person and ask them to repeat the request; don't try again this turn.",
    readyProfileOnly: (keys: string[]) =>
      `With the itinerary ready, the profile only keeps rules, notes, food, interests and what to avoid; left out: ${keys.join(", ")}. Dates, bases, lodging and flight change with applyTripOps.`,
    ideasDown: "Destination suggestions aren't available right now.",
    ideasFailed: "Couldn't come up with destinations right now.",
    ideasPrompt: (profile: string, wish: string) => `You help people choose travel destinations. Suggest 2 or 3 real destinations, varied from each other, for this traveler. Answer in English. In "why", give one sentence with the reason; you may mention an estimated cost range (saying it's an estimate), without making up ratings or opening hours.

Current profile (JSON): ${profile}
What the person wants: ${wish}`,
    desc: {
      geocode:
        "Finds a real place and its coordinates. Use it whenever the traveler mentions a city, region or country as a destination. If more than one plausible candidate comes back, ask which one.",
      getClimate:
        "Typical weather at the destination in a month (average highs/lows and rain over the last 3 years, observed data). Use it when the travel month is known or to compare seasons. It's not a forecast.",
      searchPlaces:
        "Real places near a point (OpenStreetMap): restaurants, cafes, attractions, museums, parks, viewpoints, markets, bars. Use it to mention specific places; only talk about places that come from here. This data has no ratings or prices; if you talk about cost, only as an estimated range.",
      updateTravelerProfile:
        "Records in the trip profile something the traveler said or that you safely inferred. Call it every time you learn something new (companions, dates, pace, food, what to avoid, budget, origin). Anything important that doesn't fit the other fields goes in notes, one short sentence per item. For destination, use only coordinates that came from geocode and copy the candidate's kind (city, region or country). When the traveler says something imperative about the trip (\"only\", \"never\", \"I don't want\", \"must\", \"without\"), record it in addRules: text in their own words, kind (lodgingParking with parking onsite|nearby, breakfast, minNightsPerBase with value, noLuggageStops, maxTransferHours with value, or free), baseName if it only applies to one city. A weak preference (\"it would be nice\") is not a rule. When the traveler states something factual about themselves or about what they already have (passport nationality, international driving permit, ticket already bought, booking already made, health or mobility restriction), record it in addFacts, one short sentence per fact; to drop a fact that no longer holds, removeFacts with its id. A fact is not a rule: what they demand is a rule; what they are or already have is a fact (one answer can produce both).",
      proposeFrame:
        "Builds the trip outline (bases and nights, neighborhoods and lodging, flight, legs and budget) from real searches. Call it as soon as the required details are complete. Only once: if an outline already exists, use adjustFrame. Takes a few seconds.",
      adjustFrame:
        "Applies ONE change the person asked for to the trip outline: nights at a base (nights), removing or adding a base (removeBase, addBase), neighborhood (chooseArea, index or name) or stay (chooseStay, indexes or names, as in the summary), type of lodging (stayType), car at a base (car), flight option (chooseFlight), dates (dates, YYYY-MM-DD), making it cheaper (cheaper) or a free-form/structural request like changing transport between bases, another neighborhood style or a day trip (custom). Returns the new outline, back in draft.",
      approveFrame: "Marks the trip outline as approved. Call it only when the person says they approve the outline as it is.",
      suggestDestinations:
        "Suggests 2 or 3 destinations using the stronger model. Use it when the person has no destination and wants ideas. Pass their wish in one sentence. Present the options with the reason for each; once one is chosen, call geocode.",
      suggestReplies:
        "Shows 1 to 4 clickable quick replies for the question you just asked. They're optional shortcuts: the traveler can always answer freely. Never include \"Build itinerary\". Use at most once per reply, after the text.",
      searchHotels:
        "Finds real hotels (Google Hotels) for a base of the trip, on the trip's dates and for its group; query replaces the neighborhood with free text. Read-only: changes nothing. To keep one, call applyTripOps with pinHotel and its name.",
      applyTripOps:
        "Changes the trip: applies 1 to 10 operations as a single change (all or nothing). Days (day = day number; index = the item's position in the day, as in the summary): moveItem, moveToDay, updateItem, removeItem, addItem, updateDay, swapDays; swapStop swaps a stop for a place already in the trip (placeId); refineDays redoes one day (day) or the whole trip from an instruction. renameTrip; addRule and removeRule (rule id); addFact (text) and removeFact (fact id). Outline (base = id or name): setHotel (neighborhood and stay by index or name), pinHotel (pins a hotel by name, e.g. from searchHotels), setArea, setCar, setFlight (index, cheapest or best), setStayType; structural ones, which redo only the affected days: setNights, removeBase, addBase (after = the base before it), replaceBase, setDates (YYYY-MM-DD), cheaper and frameCustom (free-form request). At most one long operation (refineDays, setArea, setStayType, pinHotel and the structural ones) per call, and one call with one per reply. Check-in items are generated by the code: they can only be removed. Returns ok: true with changes (what changed) and findings (check results), or ok: false with the error, and then nothing changed.",
      undoLastChange:
        "Undoes the trip's last change, whether from the conversation or a button (restores the whole previous version). Call it only when the person asks to undo.",
      resolveFinding:
        "Closes an open review finding (id from the open findings list) that the person's answer settled: it leaves the list and its card in the conversation reads resolved, showing answer to the person (who can reopen it). In answer, the person's reply that settles it, short and in their words (required for important findings). At most 2 per turn. Doesn't change the trip: record the fact or rule from the answer first.",
    },
  },
} satisfies Record<Locale, unknown>;
