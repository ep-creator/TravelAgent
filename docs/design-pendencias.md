# Pendências do código

O que o código ainda não cumpre do [DESIGN.md](../DESIGN.md), mais os defeitos de uso já encontrados. É a única lista: o DESIGN.md só tem regras.

Conferido no commit `d4c87b7`, em 13/12/2026, com dados fictícios, em 1440 e 390 px, nos dois temas e idiomas. Ao corrigir um item, apague a linha daqui. O número de um item não é reaproveitado.

**Prioridade:** **A** atrapalha a tarefa, perde algo ou quebra a regra em todo o app. **B** incomoda, mas há como contornar. **C** é acabamento. Itens marcados com (código) foram vistos só no código, não reproduzidos na tela.

## Compartilhado: cores, botões, textos

| Id | Prio. | O que acontece hoje | Onde | Alvo |
|---|---|---|---|---|
| P1 | A | Oito botões principais usam `bg-accent`; os outros, `bg-ink`. | `AdminPanel`, `InviteForm`, `SetupForm`, `Concierge`, `CardActions`, `AddStopForm`, `DayTimeline`, `SharePanel` | Tinta em todos |
| P2 | A | Excluir usa `--warn`. `--route` e `--danger` não existem; a cor da rota está fixa em `src/lib/map/style.ts`. | `Hero`, `TripMenu`, `AdminPanel`, `SwapPanel`, `ItemRow` | Criar os dois tokens |
| P3 | A | `--warn` claro é #b55c1b (contraste 4,1) e `--muted` escuro é #8294a8 (4,3 sobre `soft`). | `globals.css` | #a04f14 e #8e9fb3 |
| P6 | A | Mais de 20 tamanhos de texto, com 20 usos de 11 px. | Todas as telas | Sete papéis |
| P7 | B | O negrito da agente é simulado pelo navegador. | `Markdown` | Itálico |
| P8 | C | Espaços de 6, 10 e 14 px em muitos pontos. | Todas as telas | Grade de 4 px |
| P10 | A | Muitos controles têm menos de 44 px no celular: `min-h-8`, `min-h-9` e `min-h-10` somam 76 usos. | `ItemRow`, `TripMenu`, `Hero`, `AdminPanel` e outros | 44 px |
| P12 | B | Cartões no fluxo com `shadow-sm`; o caderno, que flutua, não tem sombra. | `Hero`, login, setup, convite, `Concierge` | Só o que flutua |
| P13 | B | Além dos três raios, há 6, 8 e 24 px. | `Hero`, `ItemRow`, `DayList`, `DayTimeline`, `AddStopForm`, login, setup, convite | Três raios |
| P14 | A | 126 linhas com `<button>` em 37 arquivos, sem componente compartilhado. | `src/components` | Um componente com as quatro variantes |
| P17 | C | O item selecionado usa tinta cheia. | `LodgingSection`, `AddStopForm` | `soft` com contorno |
| P22 | A | "Esqueleto" e "base" aparecem na tela, nos erros e na fala da agente; aeroportos só por código. | `i18n`, textos e prompts em `agent`, `frame`, `trip` e `review`; `FlightBlock`, `FlightsSection`, `RouteSection` | Palavras do DESIGN.md |
| P24 | B | Maiúsculas espaçadas em 17 arquivos. | Títulos de seção e origem de preço | Caixa normal |
| P27 | A | Aparecem erros técnicos ou em inglês: "Failed to fetch" e o nome da chave de IA. | `ChatMessages`, `i18n/api.ts`, `AddStopForm`, `SwapPanel`, `SharePanel`, `TripMenu`, `LodgingControls`, `TripBuilder`, telas de conta | Mensagem de falha do DESIGN.md |
| P28 | B | "Perdi a base…" só existe em português. | `frame/adjust/recheck.ts`, `i18n/api.ts` | Os dois idiomas |
| P29 | B | O mesmo voo aparece como "9 h 05" e "~9 h 05". | `frame/card/duration.ts`, `trip/display/dayview.ts` | Uma escrita só |
| P30 | A | O aviso temporário corta o texto no celular (409 px de texto em 319). | `TripView` | Texto inteiro |

## Início, conta e páginas avulsas

| Id | Prio. | O que acontece hoje | Onde | Alvo |
|---|---|---|---|---|
| P18 | C | O exemplo do campo é cortado em 390 px. | `Hero` | Texto mais curto |
| P23 | B | A página de "não encontrado" é a padrão do Next, branca e em inglês. | `src/app` | Página própria |
| P31 | B | A abertura diz "Where to?" também em português. | `Hero` | "Para onde?" |
| P32 | A | Se duplicar falha, nada aparece. Renomear e excluir têm o mesmo código (código). | `Hero` | Avisar e deixar tentar de novo |
| P33 | B | O login responde mais rápido quando o e-mail não existe, o que permite descobrir quem tem conta (código). | `auth/db-users.ts` | Mesmo trabalho nos dois casos |

## Conversa e plano da viagem

| Id | Prio. | O que acontece hoje | Onde | Alvo |
|---|---|---|---|---|
| P11 | B | No celular, as mensagens ficam com 423 dos 844 px. | `Concierge` | Dois terços |
| P16 | C | "Enviar" vazio fica ativo na conversa nova e desativado na gaveta. | `Concierge` | Desativado nos dois |
| P19 | B | Datas técnicas ("2026-12-29 → 2027-01-15") e "BRL 9.000" no caderno. | `profile-rows.ts` | Escrita do DESIGN.md |
| P34 | A | "Deixar mais barato" ignora, sem avisar, um bairro novo ou sem hotéis (código). | `frame/adjust/replan.ts` | Buscar ou avisar |
| P35 | B | Parar não interrompe a sugestão de destinos (código). | `agent/search-tools.ts` | Interromper |
| P36 | A | O foco do teclado se perde depois de escolher no cartão do plano. | `frame/card` | Foco no item escolhido |
| P37 | B | Em 390 px, o texto do hotel fica numa coluna de poucas letras. | `frame/card/LodgingArea` | Largura inteira |
| P38 | B | O crédito do mapa aparece sobre o caderno. | `Concierge`, `globals.css` | Crédito livre |
| P39 | B | Erro ao montar, no celular, aparece abaixo da parte visível. | `TripBuilder` | Erro à vista |

## Viagem

| Id | Prio. | O que acontece hoje | Onde | Alvo |
|---|---|---|---|---|
| P4 | A | Alertas e pontos da revisão têm nome, cor e caminho diferentes. | `DayList`, `DayTimeline`, `ChecksBlock`, `ReviewFindings`, `LodgingBase`, `TripChat` | "Para conferir" |
| P5 | B | O véu das fotos usa `ink`, que vira creme no escuro, com legenda escura. | `DayTimeline`, `Overview` | Cores fixas |
| P9 | A | Abre sempre na Logística. Em 390 × 844, a primeira atração começa a 1.634 px, o mapa já vem aberto e o dia escolhido pode ficar fora da faixa. | `TripView`, `DayList` | Dia Primeiro |
| P15 | B | Cinco ações com o mesmo peso no topo, com excluir entre elas; em 820 px, quebram em duas linhas. | `TripMenu`, `TripHeader` | Duas ações e um menu |
| P20 | C | O pino cobria o nome da cidade, e o destino aparecia duas vezes. Não reconferido. | `components/map` | Um nome, visível |
| P21 | B | No escuro, os créditos ficam claros sobre branco (contraste 1,6). | `globals.css` | Cores do tema |
| P40 | A | Mudar o texto e o dia de uma atividade juntos salva só o dia. | `ItemEditForm` | Salvar os dois |
| P41 | A | Horário ou duração inválidos viram vazio, sem aviso (código). | `item-edit.ts` | Avisar no campo |
| P42 | B | Campos da atividade sem rótulo visível; "120" sem unidade. | `ItemEditForm` | Rótulo e unidade |
| P43 | A | O foco do teclado se perde ao salvar na Logística e ao desfazer. | `logistics`, `useTripWrites` | Foco no item que mudou |
| P44 | B | Clicar em Editar aproxima o mapa sozinho; já foi relatado também um vaivém do zoom. | `components/map`, `TripView` | Mapa parado |
| P45 | B | No celular, Opções e Compartilhar empurram a página, e o mapa fica para trás, deixando um vazio. | `TripMenu`, `SharePanel`, `map-frame.ts` | Abrir por cima |
| P46 | C | Parada sem horário mostra a duração duas vezes. | `ItemRow` | Uma vez |
| P47 | C | O "×" do check-in fica solto; só o leitor de tela recebe o nome da ação. | `ItemRow` | Ação com nome |
| P48 | B | Erro ao trocar um lugar não oferece tentar de novo. | `SwapPanel` | Botão de repetir |
| P49 | B | No link compartilhado, o botão de tema fica espremido em 390 px e sai da tela em 360. | `TripHeader`, `SiteHeader` | Caber em 320 |
| P50 | A | No tema escuro, o PDF sai com texto quase invisível ou pálido. A primeira página sai quase vazia. | `globals.css`, `TripView` | Regra do PDF |

## Fase própria, depois desta

**Cartão do agora (P25).** O topo da viagem no celular, durante as datas dela. Uma parada só: horário, nome, como chegar e quanto falta. Uma ação principal ("Abrir rota") e uma secundária ("Mudar o resto do dia"). O resto do dia vem abaixo, em linhas simples. Falta decidir o que mostrar quando a pessoa se atrasa.

**Sugestões perto de onde a pessoa está.** Dependem de permissão de localização e de um desenho que funcione quando ela for negada.

## Ainda sem conferir

Celular de verdade, leitor de tela, Safari e Firefox, ruas do mapa e conversa com a IA real.
