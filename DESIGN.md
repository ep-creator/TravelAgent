---
name: TravelAgent
description: O caderno de quem já foi, na paleta Kyoto Dusk
colors:
  ink: "#0a1533"
  ink-2: "#243452"
  muted: "#4e5e73"
  bg: "#f5f1ea"
  surface: "#fbf9f5"
  soft: "#eae3d7"
  line: "rgb(10 21 51 / 0.12)"
  line-strong: "rgb(10 21 51 / 0.26)"
  accent: "#1e3d6e"
  route: "#c66c27"
  warn: "#a04f14"
  danger: "#a3302a"
  ink-dark: "#f2ece3"
  ink-2-dark: "#c5cdd8"
  muted-dark: "#8e9fb3"
  bg-dark: "#0a1533"
  surface-dark: "#111f44"
  soft-dark: "#1a2d5a"
  line-dark: "rgb(242 236 227 / 0.12)"
  line-strong-dark: "rgb(242 236 227 / 0.26)"
  accent-dark: "#ebae7e"
  route-dark: "#ebae7e"
  warn-dark: "#e08d4f"
  danger-dark: "#f0907f"
typography:
  display:
    fontFamily: "Instrument Serif, serif"
    fontSize: "clamp(52px, 15vw, 168px)"
    fontWeight: 400
    lineHeight: 0.9
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Instrument Serif, serif"
    fontSize: "44px"
    fontWeight: 400
    lineHeight: 1.02
  title:
    fontFamily: "Instrument Serif, serif"
    fontSize: "32px"
    fontWeight: 400
    lineHeight: 1.1
  subtitle:
    fontFamily: "Instrument Serif, serif"
    fontSize: "24px"
    fontWeight: 400
    lineHeight: 1.2
  voice:
    fontFamily: "Instrument Serif, serif"
    fontSize: "20px"
    fontWeight: 400
    lineHeight: 1.45
  body:
    fontFamily: "Instrument Sans, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Instrument Sans, sans-serif"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: 1.3
  caption:
    fontFamily: "Instrument Sans, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.4
rounded:
  media: "12px"
  card: "16px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  2xl: "32px"
  3xl: "40px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.bg}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    height: "44px"
    padding: "0 20px"
  button-primary-dark:
    backgroundColor: "{colors.ink-dark}"
    textColor: "{colors.bg-dark}"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    height: "44px"
    padding: "0 16px"
  button-secondary-hover:
    backgroundColor: "{colors.soft}"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.ink-2}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    height: "44px"
    padding: "0 12px"
  button-danger:
    backgroundColor: "{colors.danger}"
    textColor: "{colors.surface}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    height: "44px"
    padding: "0 20px"
  button-danger-dark:
    backgroundColor: "{colors.danger-dark}"
    textColor: "{colors.bg-dark}"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.media}"
    height: "44px"
    padding: "0 14px"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "16px"
  traveler-message:
    backgroundColor: "{colors.soft}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.card}"
    padding: "12px 16px"
---

# Design System: TravelAgent

> **Como ler.** Este documento descreve o sistema ideal, decidido em 12/12/2026, e não um retrato do app. O que existe hoje só virou regra quando é bom.
> `[P1]`, `[P2]`… apontam para a lista [Pendências do código](#pendências-do-código), no fim.
> Regra sem marca já é cumprida ou ainda não foi conferida em todas as telas. Em tela nova ou alterada, siga o documento, não o código vizinho.

## Overview

**Creative North Star: "O caderno de quem já foi"**

Um amigo que viaja muito abre o caderno dele ao seu lado e vai preenchendo com você. O papel é calmo, a letra dele tem personalidade, os dados ficam organizados na margem e o que falta saber é uma lacuna pontilhada. Nada ali é folheto: é anotação de quem foi, com opinião e motivo.

Isso decide os casos que nenhuma regra cobre. **A serifa é a voz do amigo; a sem serifa é o dado e o controle.** O mapa é o cenário atrás do caderno. A paleta Kyoto Dusk vem do céu ao anoitecer: azul-noite, azul, pêssego e terracota, sobre papel claro ou sobre a própria noite.

O caderno muda conforme o momento. No computador, fica aberto inteiro: conversa, dias e mapa juntos. No celular, na rua, é uma página só: a de hoje, com o que vem agora no topo.

**Key Characteristics:**

- Papel e tinta: fundo calmo, contraste alto, pouca cor.
- Uma ação principal por vez, sempre na cor da tinta.
- A cor quente aponta o caminho ou pede atenção; nunca enfeita.
- A origem do dado está sempre à vista, como nota de margem.
- Claro e escuro têm o mesmo peso: toda regra vale nos dois.

## Colors

Tinta sobre papel, com o calor do fim de tarde reservado ao caminho. Cada cor tem um papel, e o papel não muda entre os temas.

Os nomes abaixo são os das variáveis em `src/app/globals.css`. No frontmatter, o sufixo `-dark` é o valor da mesma variável no tema escuro. `--route` e `--danger` ainda não existem no código `[P2]`.

### Primary

- **Tinta** (`--ink`, #0a1533 no claro, #f2ece3 no escuro): texto principal e botão principal.

### Secondary

- **Azul do anoitecer / Pêssego** (`--accent`, #1e3d6e / #ebae7e): onde você está e quanto falta. Pinos do mapa, número da parada, barra de progresso, foco do teclado e selo de estado aprovado. Nunca preenche botão `[P1]`.

### Tertiary

- **Terracota do caminho** (`--route`, #c66c27 / #ebae7e): só a linha da rota no mapa. Não serve para texto: no claro, o contraste com o mapa é 3,2.
- **Terracota de aviso** (`--warn`, #a04f14 / #e08d4f): "olhe isto antes de seguir". Achados da revisão, alertas da viagem, erro de formulário e cota baixa. O valor do claro é mais escuro que o atual, para ser legível como texto `[P3]`.
- **Vermelho de exclusão** (`--danger`, #a3302a / #f0907f): só para apagar algo sem volta `[P2]`.

### Neutral

- **Papel** (`--bg`, #f5f1ea / #0a1533): fundo da página.
- **Folha** (`--surface`, #fbf9f5 / #111f44): cartões, campos e gavetas.
- **Dobra** (`--soft`, #eae3d7 / #1a2d5a): item selecionado, hover, fala do viajante e dica.
- **Tinta clara** (`--ink-2`, #243452 / #c5cdd8): texto corrido de apoio.
- **Lápis** (`--muted`, #4e5e73 / #8e9fb3): legenda, origem e rótulo. O valor do escuro é um pouco mais claro que o atual `[P3]`.
- **Pauta** (`--line` e `--line-strong`): divisória discreta e contorno de controle.

### Named Rules

**The Tinta Rule.** Botão principal é tinta, em todas as telas e nos dois temas. Se dois botões cheios aparecem juntos, um deles está errado.

**The Um Papel Rule.** Uma cor não acumula significados. Rota é caminho, aviso é atenção, vermelho é perda. O mesmo achado tem a mesma cor na lista de dias, no cartão e na conversa `[P4]`.

**The Nunca Só Cor Rule.** Toda cor com significado vem com palavra ou ícone. No escuro, pêssego e terracota são vizinhos, e só a cor não basta.

**The Foto Não Tem Tema Rule.** O véu e a legenda sobre foto usam cores fixas, véu #0a1533 e texto #f2ece3, nos dois temas `[P5]`.

## Typography

**Display Font:** Instrument Serif (400 e itálico).
**Body Font:** Instrument Sans (400, 500 e 600).

A serifa condensada é a letra do amigo: aparece em títulos, nomes de lugar e falas da agente. A sans cuida de tudo o que se lê rápido ou se toca.

### Hierarchy

Sete tamanhos, mais a abertura da home. Nenhum outro `[P6]`.

| Papel | Tamanho | Fonte e peso | Uso |
|---|---|---|---|
| **Display** | 52 a 168 px | Serif 400 | Só a abertura da home |
| **Headline** | 44 px | Serif 400 | Nome da viagem ou do destino no topo da tela |
| **Title** | 32 px | Serif 400 | Título de dia e de seção grande; headline no celular |
| **Subtitle** | 24 px | Serif 400 | Parada principal, título de cartão e gaveta; title no celular; logotipo |
| **Voice** | 20 px | Serif 400 | Fala da agente, na conversa e na gaveta; valor total |
| **Body** | 16 px | Sans 400 (600 no nome de uma parada comum) | Texto corrido, fala do viajante, campos |
| **Label** | 14 px | Sans 600 (500 em atalho) | Botões, abas, atalhos e linhas de dados |
| **Caption** | 13 px | Sans 400 (600 em número de pino) | Origem, duração, nota, rótulo de apoio |

Linha de leitura entre 65 e 75 caracteres. Números que se comparam usam `tabular-nums`.

**Para migrar:** 11, 12 e 13 viram 13. 14 fica. 15 vira 16 em texto e 14 em controle. 16 e 17 viram 16. De 18 a 22 vira 20. De 24 a 28 vira 24. De 32 a 36 vira 32. 44 e 52 viram 44.

### Named Rules

**The Duas Vozes Rule.** Se o amigo está falando ou nomeando um lugar, é serifa. Se é dado, controle ou instrução de tela, é sans.

**The Sem Negrito Falso Rule.** Instrument Serif só tem peso 400. Ênfase na fala da agente é *itálico*; `font-semibold` dentro da serifa é proibido `[P7]`.

**The Treze Rule.** Nada abaixo de 13 px, em nenhuma tela.

**The Caixa Normal Rule.** Nada de maiúsculas espaçadas. Título de seção dentro de uma página, como "Trechos", é Label de 14 px em `ink`, com espaço acima para separar. Origem de preço também: "Estimativa", "Google, 3 dez" `[P24]`.

## Layout

Grade de 4 px. Espaços em uso: 4, 8, 12, 16, 24, 32 e 40. Grupos juntos, seções bem separadas, e mais espaço acima de um título do que abaixo. Fora dessa lista, nenhum valor `[P8]`.

**Medidas de referência:** cabeçalho com 68 px de altura, conversa com 600 px, lista de dias com 264 px, mapa da viagem com 38% até 560 px, gaveta da conversa com 440 px e gaveta de troca com até 520 px.

**Pontos de quebra:** `sm` 640 px, `md` 768 px, `lg` 1024 px. O mapa ao lado só aparece a partir de `lg`. Componente que vive em coluna estreita reage à própria largura, como a parada do roteiro, que muda em 600 px.

### Named Rules

**The Agora Primeiro Rule.** No celular, o dia atual fica visível na lista de dias e a primeira parada aparece na primeira tela, sem rolar. O mapa abre quando a pessoa pede `[P9]`.

**The Polegar Rule.** Todo controle tem pelo menos 44 px de altura e 8 px de distância do vizinho. Ícone pequeno pode continuar pequeno; a área de toque, não `[P10]`. No celular, a ação principal fica na metade de baixo da tela.

**The Conversa Respira Rule.** No celular, o que é fixo na conversa (topo, progresso e campo) ocupa no máximo um terço da tela `[P11]`.

## Elevation & Depth

O papel é plano. A profundidade vem de tom (papel, folha, dobra) e de contorno fino. Sombra tem um único significado: **isto está por cima de outra coisa.**

### Shadow Vocabulary

- **Flutuante** (claro `0 12px 32px rgb(10 21 51 / 0.16)`, escuro `0 12px 32px rgb(0 0 0 / 0.45)`): caderno sobre o mapa, gavetas e aviso temporário. Sempre junto com o contorno `line-strong`, porque no escuro a sombra quase some.

### Named Rules

**The Só Flutua Quem Flutua Rule.** Cartão no fluxo da página não tem sombra, só contorno `[P12]`.

**The Anel É Foco Rule.** Halo sem deslocamento só existe em foco, pino do mapa e destaque breve de um cartão. Não é decoração.

## Shapes

Três raios, por função `[P13]`:

- **Pílula** (`9999px`): tudo o que se toca ou resume um estado. Botões, atalhos, selos e o campo da conversa com o botão dentro.
- **Cartão** (`16px`): folhas que agrupam conteúdo. Cartão de viagem, caderno, esqueleto e fala do viajante.
- **Mídia** (`12px`): o que fica dentro de um cartão ou linha. Fotos, campos de formulário, dica e item da lista de dias.

A fala do viajante tem o canto inferior direito em 6 px, para apontar quem fala. Gavetas encostam na borda da tela e não têm canto. Contorno tem 1 px. A linha da rota é tracejada, e a lacuna do caderno é pontilhada: são as duas únicas linhas não contínuas da interface.

## Components

Cada receita abaixo é um componente único e compartilhado. Uma tela escolhe a variante; não reescreve a aparência `[P14]`.

### Buttons

Firmes e discretos: um diz o que fazer, os outros esperam.

- **Principal:** tinta, texto na cor do papel, 44 px, pílula, rótulo de 14 px em peso 600. No máximo um por região de decisão. Na conversa, o botão de enviar cede a vez quando há uma aprovação pendente: "Aprovar esqueleto" é o principal e "Enviar" vira secundário `[P1]`.
- **Secundário:** transparente, contorno `line-strong`. Hover com fundo `soft`.
- **Discreto:** sem contorno, texto `ink-2`. Para editar, mover e renomear.
- **Excluir:** discreto em repouso, com texto `danger`, e cheio em `danger` apenas na confirmação. Fica dentro de um menu, nunca ao lado das ações comuns `[P2]` `[P15]`.
- **Estados:** foco com contorno de 2 px em `accent` e afastamento de 2 px. Pressionado encolhe para 0,97. Desativado com fundo `soft` e texto `muted`, sempre com o motivo por perto quando não for óbvio. Enviar com o campo vazio fica desativado em todos os chats `[P16]`. Ocupado troca o rótulo pelo que está acontecendo ("Copiando…") e mantém a largura.

O rótulo diz a ação e o objeto: "Aprovar esqueleto", "Copiar link". "Confirmar" sozinho não basta.

### Chips

- **Resposta sugerida:** aparência de botão secundário, em peso 500. Até quatro, só na última mensagem.
- **Selecionado:** fundo `soft` com contorno `ink`. Não usa tinta cheia, para não parecer botão principal `[P17]`.
- **Selo de estado:** pílula de 13 px, sem ação. Aprovado em `accent`; rascunho só com contorno.

### Cards / Containers

- Fundo `surface`, contorno `line-strong`, raio de 16 px, sem sombra, 16 px por dentro (24 px em cartão longo, a partir de `sm`).
- Nunca um cartão dentro de outro. Para dividir, use uma linha `line`.
- Não ponha barra colorida na lateral.

### Inputs / Fields

- Fundo `surface`, contorno `line-strong`, raio de 12 px, 44 px, texto de 16 px em qualquer largura. Abaixo disso, o iPhone dá zoom ao tocar.
- Foco: contorno `ink` e anel de `accent` a 30%.
- Erro: frase em `warn` perto do campo, dizendo o problema e a saída. O que a pessoa digitou não some.
- O exemplo dentro do campo precisa caber inteiro em 390 px `[P18]`.

### Navigation

- **Cabeçalho:** logotipo em serifa, ações da tela, idioma e tema. Até duas ações visíveis; o resto vai para um menu `[P15]`.
- **Abas:** texto com traço de 2 px em `ink`.
- **Lista de dias:** item atual com fundo `soft` e peso 600. No celular, rola sozinha até o dia atual `[P9]`.

### Caderno da viagem

A assinatura do produto. Rótulo em sans à esquerda, resposta em serifa à direita, lacuna pontilhada no que falta e "deduzido" em itálico no que a agente supôs. Uma informação nova assenta com um carimbo breve. Datas são escritas como gente fala: "29 dez a 15 jan" `[P19]`.

### Fala da agente

Serifa de 20 px, sem balão: é o caderno falando. A fala do viajante fica em balão `soft`, em sans. Consultas e mudanças viram nota de margem, em `muted` e 13 px, com a origem.

### Cartão do agora

O topo da viagem no celular, durante as datas da viagem `[P25]`. Uma parada só: horário, nome em serifa de 24 px, como chegar e quanto falta. Uma ação principal ("Abrir rota") e uma secundária ("Mudar o resto do dia"). O resto do dia vem abaixo, em linhas simples.

### Estados de espera, vazio e falha

Normais neste produto, porque as fontes têm cota e gerar demora. Todos falam na voz do amigo e deixam um próximo passo `[P26]`.

- **Espera:** diz o que está sendo feito agora. Só há barra ou contagem quando o número é real.
- **Vazio:** diz o que vai aparecer ali e como começar.
- **Dado ausente:** lacuna ou "não achei o horário". Nunca some em silêncio, nunca é inventado.
- **Fonte reserva:** mostra o valor com a origem trocada para "Estimativa".
- **Falha:** o que houve, o que foi preservado e o botão para tentar de novo.

### Desfazer

Mudança no roteiro acontece na hora e oferece "Desfazer" no aviso temporário. Pedir confirmação antes fica para o que não tem volta.

### Achado da revisão

Marca em `warn`, onde fica (dia ou cidade) em peso 600, uma frase com o problema e a saída, e então as ações. Parece conselho de amigo, não mensagem de erro. Gravidade também é dita em texto para leitor de tela.

### Mapa

Segue o tema. Pino redondo de 28 px em `accent` com número. O pino não cobre o nome da cidade `[P20]`. Os créditos são obrigatórios e legíveis nos dois temas `[P21]`.

### Movimento

Uma entrada na home; no resto, o movimento responde a uma ação. Entre 160 e 320 ms, com saída suave (`cubic-bezier(0.23, 1, 0.32, 1)`). O progresso mostrado é o real. Com `prefers-reduced-motion`, tudo vira um esmaecer curto ou nada.

## Do's and Don'ts

### Do:

- **Do** use tinta no botão principal, e só em um por região de decisão.
- **Do** mostre a origem ao lado de preço, nota e horário, em 13 px e `muted`.
- **Do** teste cada tela nos dois temas e em 390 px de largura antes de considerar pronta.
- **Do** mantenha contraste de 4,5 ou mais em texto e de 3 em contorno de foco, pino e linha de rota.
- **Do** escreva "base" como "cidade onde vocês dormem" ou "hospedagem", e explique "esqueleto" na primeira vez que aparecer `[P22]`.
- **Do** dê saída a toda tela de erro, no idioma da pessoa `[P23]`.
- **Do** recomende uma opção e diga o porquê em uma frase; as alternativas vêm depois.

### Don't:

- **Don't** crie um oitavo tamanho de texto, um quarto raio ou uma segunda sombra.
- **Don't** escreva cor, tamanho ou raio direto na tela; use o token.
- **Don't** use terracota para excluir nem para enfeitar.
- **Don't** use negrito na serifa.
- **Don't** ponha sombra em cartão que está no fluxo da página.
- **Don't** aplique uma variável que inverte com o tema sobre fotografia.
- **Don't** mostre código de aeroporto sozinho: escreva a cidade.

## Pendências do código

Retrato do commit `0a87b07`, de 12/12/2026. Os números de linha envelhecem; o nome do arquivo é a referência. Ao corrigir um item, apague a linha daqui e a marca no texto.

**Prioridade:** **A** atrapalha a tarefa ou quebra a regra em todo o app. **B** incomoda, mas há como contornar. **C** é acabamento.

| Id | Prio. | O que o código faz hoje | Onde | Alvo |
|---|---|---|---|---|
| P1 | A | Oito botões principais usam `bg-accent`; os outros usam `bg-ink`. No esqueleto, os dois aparecem juntos. | `AdminPanel:162`, `InviteForm:125`, `SetupForm:124`, `Concierge:293`, `FrameCard:422`, `AddStopForm:173`, `TripView:706` e `1222` | Tinta em todos |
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
| P17 | C | O item selecionado usa tinta cheia. | `FrameCard:256`, `AddStopForm:117` e `124` | `soft` com contorno |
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
- Nível formal de acessibilidade, como registrado no PRODUCT.md. As medidas daqui (4,5 e 44 px) valem de qualquer forma.
- Sugestões perto de onde a pessoa está: dependem de permissão de localização e de um desenho que funcione quando ela for negada.

**Ordem sugerida:** tokens (P2, P3), depois o componente de botão (P14, que leva P1, P10, P16 e P17), depois a escala de texto (P6, P7). O resto pode entrar quando cada tela for tocada.
