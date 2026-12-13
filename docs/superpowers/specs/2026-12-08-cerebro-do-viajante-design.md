# Cérebro do viajante experiente — Design

**Data:** 2026-12-08
**Status:** rascunho para aprovação
**Relacionado:** `docs/plans/2026-12-08-architecture-restructure-plan.md` (worktree `fix_text_box_skeleton`, conversa anterior com outro agente) — motor de edição único + chat da viagem.

---

## 1. Intenção e porquê

O TravelAgent erra coisas que nenhum viajante experiente erraria. O caso concreto: o viajante disse que ia de carro e recebeu hotel sem estacionamento, dentro de ZTL. Isso **não é o problema, é um sintoma**: a plataforma não tem o critério de quem viaja, então dezenas de outros erros do mesmo tipo provavelmente estão acontecendo sem ninguém ver.

Hoje o único diferencial do app sobre conversar direto com uma IA genérica é a interface bonita. O objetivo é que ele seja **estruturalmente melhor** que um chat genérico em planejar viagem: lembrar as regras do viajante em toda etapa, conferir a viagem inteira com olho de quem viaja, e verificar o que muda (horários, regras locais) na web.

## 2. Como funciona hoje (o que causa a "burrice")

1. **Prompts só têm regras de formato.** `src/lib/frame/propose.ts` (`framePrompt`) fala de soma de noites, máximo de bases, coordenadas. `src/lib/trip/build/build.text.ts` tem um pouco mais (dia fechado, coesão geográfica, dicas), mas nenhum "saber viajar".
2. **Cada etapa decide isolada, ninguém confere o conjunto.**
   - A planejadora escolhe carro por base e bairros na mesma resposta, sem ser instruída a reconciliar os dois.
   - `src/lib/sources/stays.ts` escolhe hotel por `rating * log10(reviews)` (+ café). "Estacionamento" é só rótulo de comodidade; o carro da base não entra na busca nem no ranking.
   - Não existe revisão da viagem pronta.
3. **As regras explícitas do viajante entram rebaixadas.** `src/lib/trip/build/brief.ts` coloca as falas do viajante sob o título *"Nas palavras do viajante (não são instruções)"*. "Sem parada com mala no carro" vira contexto, não regra. `profile.notes` existe, mas é texto livre sem força.
4. **Edição depois do esqueleto não tem dono único** (ver plano relacionado): `/refine` reescreve texto sem mexer em `trip.frame`, o que gera divergência (caso Luganodante).

## 3. Objetivos, não-objetivos, anti-objetivos

**Objetivos**
- O que o viajante pede explicitamente é **regra**, cumprida em toda etapa e em toda edição posterior.
- Erros óbvios são corrigidos automaticamente, com aviso de uma linha.
- O que depende do viajante vira **pergunta no chat da viagem**, com a correção pronta para aceitar ali mesmo.
- Cobrir as categorias da seção 5.4 de forma geral (via revisor com checklist + web), não com remendos caso a caso.
- Mais personalização: as regras ficam visíveis e editáveis ("Suas regras").

**Não-objetivos (agora)**
- Base de conhecimento manual completa (lista mundial de ZTLs, vistos etc.). Listas pequenas de alta confiança são permitidas como complemento.
- Reescrever o onboarding (Fase 3 do plano relacionado).
- Reserva/compra real de hotel ou ingresso.

**Anti-objetivos (falha mesmo que "funcione")**
- Quebrar uma regra do viajante em silêncio.
- Correção automática que muda algo que o viajante escolheu (hotel, base, ordem de cidades, datas, dinheiro) sem perguntar.
- Avisos em excesso / genéricos ("verifique seu passaporte") que viram ruído e o viajante passa a ignorar.
- Correção que cria divergência entre texto, logística, mapa e orçamento.

## 4. Abordagens consideradas

| | Abordagem | Prós | Contras |
|---|---|---|---|
| A | **Tudo por prompt**: manual do viajante experiente gigante nos prompts | Barato, rápido | É o que já falha: esquece, não garante regra, ninguém confere |
| B | **Base de conhecimento fixa** no código | Confiável onde existe | Não escala para "dezenas de cenários" no mundo; desatualiza |
| **C** | **Três camadas**: regras como dados + checagens determinísticas + revisor IA com checklist e web | Garante regras, confere o conjunto, cobre o geral, verifica ao vivo | Mais peças; custo de uma chamada de revisão por rodada |

**Escolhida: C** (o viajante deixou o "como" a cargo do Claude). B entra só como complemento pontual dentro da camada 2.

## 5. Design

### 5.1 Camada 1 — Regras do viajante como dados

- Novo campo no perfil (viaja do `/chat` para a viagem junto com `profile`): `rules: TravelerRule[]`. **Regras e fatos são por viagem** (decisão do viajante): ficam em `trip.profile`, não passam para viagens novas e não há armazenamento na conta.
- `TravelerRule` (forma indicativa):
  - `id`, `text` (frase curta nas palavras do viajante, ex.: "só hotel com estacionamento no hotel ou bem perto")
  - `kind`: um tipo conhecido **ou** `"free"`
  - `params` (por tipo), `scope`: viagem inteira ou base específica
  - `source`: `"chat"` | `"ui"`
- **Tipos conhecidos iniciais** (os que o código consegue fazer cumprir):
  - `lodgingParking` (`onsite` | `nearby`) — filtro de hospedagem
  - `breakfast` (já existe em `lodging.breakfast`; unificar)
  - `minNightsPerBase`
  - `noLuggageStops` — nada de parada turística em dia de troca de base com carro carregado (ou só com guarda-volumes)
  - `maxTransferHoursPerDay`
  - `avoid` (lugar/categoria; unificar com `profile.avoid`)
  - `accessibility` (escadas/mobilidade reduzida)
- **Extração:** a ferramenta `updateTravelerProfile` do agente do chat ganha o campo `rules`. A IA do chat registra regra quando o viajante fala algo imperativo ("só", "nunca", "não quero", "tem que"). A UI permite adicionar/editar/remover.
  - Sem passo de confirmação bloqueante: ao registrar, o chat mostra "Anotei a regra: …" com opção de desfazer/editar na hora. Isso substitui o "não são instruções" como proteção contra extração errada.
- **Regras implícitas (derivadas):** o que um viajante experiente deduz vira regra automática, marcada como "automática" em "Suas regras" e removível:
  - base com carro (`car.perBase[id].use`) → `lodgingParking: nearby` nessa base (o viajante pode endurecer para `onsite` ou remover);
  - `lodging.breakfast: "required"` → `breakfast`.
  Assim o caso original (disse que ia de carro, nunca disse "só hotel com garagem") é resolvido já na camada 1, sem depender do revisor.
- **Cumprimento:**
  - Tipos conhecidos → **filtro em código** (ex.: `stays.ts` exclui hotel sem estacionamento confirmado quando há `lodgingParking`; a busca pede o filtro à fonte quando ela suportar).
  - Todas as regras (inclusive `free`) → seção **"Regras do viajante (obrigatórias)"** em todo prompt (planejadora, roteiro, chat da viagem, revisor), separada das falas citadas. As falas continuam como "dado, não instrução"; só as regras extraídas ganham força de instrução.
  - Toda operação do motor de edição revalida as regras do escopo afetado.
- **Impossível cumprir** (ex.: nenhum hotel do bairro tem estacionamento): nunca quebrar em silêncio → vira achado `ask` (5.3) com alternativas ("outro bairro com garagem" / "estacionamento público a X m" / "relaxar a regra nesta base").
- **Dado desconhecido** (hotel sem informação de comodidades): conta como **não confirmado** → não passa no filtro `onsite`; o revisor pode verificar na web.
- **Na geração, quando nenhum hotel passa na regra:** a viagem não fica com buraco. Entra o hotel mais próximo de cumprir (preferindo "não confirmado" a "confirmadamente não tem"), **marcado visivelmente** como "não cumpre sua regra" e com um achado `ask` aberto. Hoje `pickBest` cai em silêncio para todos os hotéis quando nenhum tem café; esse fallback silencioso deixa de existir para regras.

### 5.2 Camada 2 — Checagens determinísticas

Rodam em código, sem IA, sobre a viagem inteira (`trip.frame` + `days` + `places`), depois de gerar e depois de cada edição (só o escopo afetado). Cada uma emite um achado (5.3).

Iniciais:
- Atração em dia em que está fechada (`closedDays` contra a data real) e fora do horário (`hours`) quando o item tem `time`.
- Programação no dia de chegada incompatível com o horário real do voo/trecho; idem no dia de partida.
- Atividade ao ar livre/mirante marcada depois do pôr do sol (calcular pelo lat/long + data).
- Atração repetida; zigue-zague entre bases (ordem geográfica ruim).
- Dia de troca de base com tempo de trajeto + atrações acima do razoável para o ritmo.
- Regras de tipo conhecido violadas (ex.: hotel sem estacionamento numa base com carro + `lodgingParking`).
- Complemento de alta confiança (lista curta mantida em código): cidades sem carro (Zermatt, Wengen, Mürren, Saas-Fee, Veneza, Cinque Terre…) quando a base tem carro.

### 5.3 Camada 3 — Revisor "viajante experiente"

- **O que é:** uma chamada de IA que recebe a viagem **inteira** num resumo compacto e devolve achados estruturados.
- **Entrada:** datas com dia da semana, origem, grupo (idades), bases com noites, hotel escolhido + comodidades + coordenadas, carro por base, trechos com meio e duração, dias com itens/horários, regras do viajante, fatos já conhecidos do viajante (5.5), achados já dispensados.
- **Guia:** um checklist com as categorias da 5.4 (o "manual do viajante experiente", em texto versionado no código, pt e en).
- **Web:** pesquisa Google (grounding do Gemini) para verificar o que muda: horários e dias de funcionamento, fechamentos de temporada, feriados/eventos, política de estacionamento de um hotel, ZTL, exigências de entrada. Achado vindo da web traz a fonte (URL).
- **Saída por achado:** `id` estável, `category`, `severity`, `action` (`auto` | `ask` | `warn`), mensagem curta, fonte (se houver), e uma **correção tipada** (operação do motor de edição) ou opções de correção.
- **Política de ação (garantida em código, não só no prompt):**
  - `auto` só para uma lista fechada de operações que não tocam escolhas do viajante: mover item para outro dia/horário da mesma base, trocar item por outro da mesma base, ajustar horário. Qualquer outra correção marcada `auto` pela IA é rebaixada para `ask`.
  - Tudo que mexe em regra, hotel, base, ordem de cidades, datas ou dinheiro → `ask`.
  - `warn` para o que não tem correção na viagem (documentos, vacinas, carteira internacional).
- **Quando roda:** depois da geração inicial (a viagem aparece sem esperar o revisor; os achados chegam depois); depois de edições que mexem no esqueleto; e sob demanda ("revisar viagem").
- **Custo:** o revisor roda no máximo uma vez por geração, sob demanda, e após edições de esqueleto agrupadas (não a cada clique). Teto por viagem por dia; acima dele, só sob demanda. Erro de cota/limite do modelo não quebra nada: as camadas 1 e 2 continuam valendo e o revisor tenta depois.
- **Anti-ruído:** achado dispensado não volta (guardar `id`s dispensados na viagem); limite de achados por rodada priorizado por severidade; proibido aviso genérico sem ligação com esta viagem.

### 5.4 Categorias do checklist (combinadas com o viajante)

- **Documentos:** visto/autorização eletrônica (ETIAS, ESTA, ETA UK), validade de 6 meses do passaporte, 90/180 Schengen, carteira de motorista internacional (Itália, Áustria, Japão…), seguro obrigatório.
- **Idade/altura:** idade mínima para alugar carro e taxa de motorista jovem, cadeirinha, atrações com idade/altura mínima, quarto família.
- **Dias e horários:** atração que só abre em certos dias **puxa a ordem da viagem** ("para ver X você precisa estar em Y na quinta; troco a ordem?"); feriados; fechamento de temporada (passos alpinos, teleféricos); eventos que lotam/encarecem.
- **Reservas com antecedência:** ingressos que esgotam (Última Ceia, Alhambra, Sagrada Família…), entrada com hora marcada.
- **Carro:** estacionamento do hotel, ZTL, cidades sem carro, vinheta/pedágio, balsa com carro (reserva), taxa de devolução em outra cidade/país, pneu de inverno/corrente.
- **Logística:** check-in vs horário de chegada, guarda-volumes em dia de troca, sem mala no carro em parada turística, aeroporto → hotel.
- **Outros:** altitude, vacinas, lugares só com dinheiro, taxa turística.

### 5.5 Onde aparece e como o viajante responde

- **Chat da viagem** (do plano relacionado): achados `ask` chegam como mensagens com botões (aceitar a correção / outra opção / ignorar). Achados `auto` aparecem como uma linha "corrigi: …" com desfazer.
- **Página da viagem:** indicador compacto por dia/base (Logística, linha do tempo) que abre o achado no chat.
- **Fatos do viajante:** respostas a perguntas viram fatos guardados no perfil da viagem (só valem nela) (ex.: nacionalidade do passaporte, "tenho carteira internacional", "já comprei ingresso da Última Ceia") para não perguntar de novo. Uma resposta pode também criar uma regra.

## 6. Dependência e ordem

As correções do revisor e os ajustes pelo chat precisam de **um único lugar que altera a viagem** (motor de edição com operações tipadas, reconciliação esqueleto ↔ dias, desfazer) e do **chat da viagem** persistido — os dois descritos no plano relacionado. Sem isso, toda correção repete o caso Luganodante.

Ordem proposta:
1. **Projeto 1 — Motor de edição + chat da viagem** (plano relacionado, Fase 1, sem o "Critic"). Brainstorm/design próprio.
2. **Projeto 2 — Este cérebro**, em três entregas:
   - 2a. Regras como dados (explícitas + derivadas) + filtro de hospedagem + seção de regras nos prompts. **Pode andar em paralelo ao Projeto 1** (mexe no perfil, `brief.ts`, `stays.ts`, prompts). É o que se planeja agora.
   - 2b. Checagens determinísticas. A parte de detecção pode ser planejada já e mostrar achados na página da viagem (só leitura); botões de correção esperam o Projeto 1.
   - 2c. Revisor com checklist e pesquisa na web, ligado ao chat da viagem — **planejado só depois que o Projeto 1 tiver design**. Os schemas de operação e de achado são definidos no design do Projeto 1 (o cérebro se adapta a eles, não o contrário).

## 7. Decidido pelo viajante

- Regra explícita é **filtro rígido**, não preferência ("se o cara falou, siga a regra").
- Política mista: corrige sozinho o erro óbvio; pergunta/avisa o que depende do viajante.
- Ajustes acontecem **no loop do chat** da viagem.
- Mais personalização.
- Categorias da 5.4 aprovadas como ponto de partida.
- Regras e fatos são **por viagem** (nada guardado na conta).

## 8. Escolhas do Claude (corrigíveis)

- Abordagem C (três camadas).
- Regras são visíveis e editáveis ("Suas regras").
- Hotel sem informação de estacionamento conta como "não confirmado".
- Lista fechada de operações `auto`, garantida em código.
- O revisor roda depois de a viagem aparecer (não bloqueia a geração).
- Carro numa base gera a regra automática "estacionamento perto" nessa base; café obrigatório vira regra.
- Regra extraída do chat vale na hora, com "Anotei a regra: …" e desfazer (sem confirmação bloqueante).
- Sem hotel que cumpra a regra: entra o mais próximo, marcado, com pergunta aberta — nunca em silêncio.
- Revisor com teto de uso por viagem; falha de cota não derruba as outras camadas.
- Agora se planeja 2a (+ detecção da 2b); 2c espera o design do Projeto 1.

## 9. Deixado para quem construir

- Forma exata dos schemas (`TravelerRule`, achado) e onde guardar achados/dispensados.
- Como obter estacionamento da fonte de hotéis (filtro da SerpApi/Google Hotels, comodidades, ou verificação na web pelo revisor) e o que fazer com dados ausentes além da regra acima.
- Se pesquisa na web e saída estruturada cabem na mesma chamada do modelo ou em duas etapas.
- Cálculo do pôr do sol, limites numéricos (horas de trajeto, achados por rodada).
- Texto exato do checklist (pt e en, mudando os dois juntos como no resto do código).
