# Pendências do código

O que o código ainda não cumpre do [DESIGN.md](../DESIGN.md). As marcas `[P1]`, `[P2]`… de lá apontam para esta lista.

Retrato do commit `0a87b07`, de 12/12/2026. Os números de linha envelhecem; o nome do arquivo é a referência. Ao corrigir um item, apague a linha daqui e a marca no [DESIGN.md](../DESIGN.md).

**Prioridade:** **A** atrapalha a tarefa ou quebra a regra em todo o app. **B** incomoda, mas há como contornar. **C** é acabamento.

| Id | Prio. | O que o código faz hoje | Onde | Alvo |
|---|---|---|---|---|
| P1 | A | Oito botões principais usam `bg-accent`; os outros usam `bg-ink`. No esqueleto, os dois aparecem juntos. | `AdminPanel:162`, `InviteForm:125`, `SetupForm:124`, `Concierge:293`, `CardActions:14`, `AddStopForm:173`, `TripView:706` e `1222` | Tinta em todos |
| P2 | A | Excluir usa `--warn`. `--route` e `--danger` não existem; a cor da rota está fixa em `src/lib/map/style.ts:225`. | `Hero`, `TripView`, `AdminPanel`, `SwapPanel`, `ItemRow` | Criar os dois tokens |
| P3 | A | `--warn` claro é #b55c1b (contraste 4,1). `--muted` escuro é #8294a8 (4,3 sobre `soft`). | `src/app/globals.css` | #a04f14 e #8e9fb3 |
| P4 | B | O indicador de achado usa `accent` na lista de dias e `warn` no cartão. | `TripView:913` e `1203` | `warn` nos dois |
| P5 | B | O véu das fotos usa `ink`, que vira creme no escuro, com legenda escura. | `TripView:1405` e `1487` | Cores fixas |
| P6 | A | 24 tamanhos de texto, com 21 usos de 11 px. | Todas as telas | Sete papéis |
| P7 | B | O negrito da agente é simulado pelo navegador. | `Markdown:17` | Itálico |
| P8 | C | Espaços de 6, 10 e 14 px em muitos pontos. | Todas as telas | Grade de 4 px |
| P9 | A | Em 390 × 844, a primeira parada começa a 1.414 px, e o dia escolhido fica fora da faixa visível. | `TripView` | Agora primeiro |
| P10 | A | 45 de 70 controles da viagem têm menos de 44 px no celular. `min-h-8`, `min-h-9` e `min-h-10` somam 77 usos. | `ItemRow`, `TripView`, `Hero`, `AdminPanel` e outros | 44 px |
| P11 | B | No celular, a área de mensagens fica com cerca de metade da tela. | `Concierge` | Dois terços |
| P12 | B | Cartões no fluxo com `shadow-sm`; o caderno, que flutua, não tem sombra. | `Hero:242`, login, setup, convite, `ProfileCard` | Só o que flutua |
| P13 | B | Oito raios diferentes: além dos três, há 6, 8, 18 e 24 px e um canto avulso. | `Hero`, `ItemRow`, `TripView`, `AddStopForm`, `ChatMessages`, login, setup, convite | Três raios |
| P14 | A | 128 `<button>` em 21 arquivos, sem componente compartilhado. | `src/components` | Um componente com as quatro variantes |
| P15 | B | Cinco ações com o mesmo peso no topo da viagem, com excluir entre elas. | `TripView` | Duas ações e um menu |
| P16 | C | "Enviar" vazio fica ativo na conversa nova e desativado na gaveta. | `Concierge:336` | Desativado nos dois |
| P17 | C | O item selecionado usa tinta cheia. | `LodgingSection:45`, `AddStopForm:117` e `124` | `soft` com contorno |
| P18 | C | O exemplo do campo da home é cortado em 390 px. | `Hero` | Texto mais curto |
| P19 | B | Datas em formato técnico: "2026-12-29 → 2027-01-15". | `src/lib/profile-rows.ts:74` | Data por extenso |
| P20 | C | O pino cobre o nome da cidade, e o destino aparece duas vezes. | `MapStage` | Um nome, visível |
| P21 | B | No escuro, os créditos ficam claros sobre branco (contraste 1,6). As regras de `.maplibregl-ctrl-attrib` não chegam ao fundo. | `src/app/globals.css` | Cores do tema |
| P22 | B | "Base" e "esqueleto" aparecem sem explicação; aeroportos só por código. | `src/lib/i18n/dict`, `Logistics`, `FrameCard` | Palavras comuns |
| P23 | B | Não há página de "não encontrado" própria: a 404 é a padrão do Next, branca e em inglês. | `src/app` | Página própria |
| P24 | B | Maiúsculas espaçadas em 32 pontos. | Títulos de seção e origem de preço em várias telas | Caixa normal |
| P25 | A | Não existe modo durante a viagem. | `TripView` | Cartão do agora |
| P26 | B | Estados de espera, vazio e falha não foram auditados nesta revisão. | Todas as telas | Conferir um a um |

**Em aberto, sem decisão:**

- A abertura da home diz "Where to?" também em português (`Hero:29`). Pode ser marca ou falha de tradução.
- Nível formal de acessibilidade, como registrado no [PRODUCT.md](../PRODUCT.md). As medidas daqui (4,5 e 44 px) valem de qualquer forma.
- Sugestões perto de onde a pessoa está: dependem de permissão de localização e de um desenho que funcione quando ela for negada.

**Ordem sugerida:** tokens (P2, P3), depois o componente de botão (P14, que leva P1, P10, P16 e P17), depois a escala de texto (P6, P7). O resto pode entrar quando cada tela for tocada.
