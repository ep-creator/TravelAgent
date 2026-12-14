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

> **Como ler.** Aqui só há regras: como o app deve ser. O que o código ainda não cumpre está em [Pendências do código](docs/design-pendencias.md).
> Em tela nova ou alterada, siga este documento, não o código vizinho.

## Overview

**Creative North Star: "O caderno de quem já foi"**

Um amigo que viaja muito abre o caderno dele ao seu lado e vai preenchendo com você. O papel é calmo, a letra dele tem personalidade, os dados ficam organizados na margem e o que falta saber é uma lacuna pontilhada. Nada ali é folheto: é anotação de quem foi, com opinião e motivo.

Isso decide os casos que nenhuma regra cobre. **A serifa é a voz do amigo; a sem serifa é o dado e o controle.** O mapa é o cenário atrás do caderno. A paleta Kyoto Dusk vem do céu ao anoitecer: azul-noite, azul, pêssego e terracota, sobre papel claro ou sobre a própria noite.

O caderno muda conforme o momento. No computador, fica aberto inteiro: conversa, dias e mapa juntos. No celular, na rua, é uma página só: a de hoje.

**Key Characteristics:**

- Papel e tinta: fundo calmo, contraste alto, pouca cor.
- Uma ação principal por vez, sempre na cor da tinta.
- A cor quente aponta o caminho ou pede atenção; nunca enfeita.
- A origem do dado está sempre à vista, como nota de margem.
- Claro e escuro têm o mesmo peso: toda regra vale nos dois.

## Colors

Tinta sobre papel, com o calor do fim de tarde reservado ao caminho. Cada cor tem um papel, e o papel não muda entre os temas.

Os nomes abaixo são os das variáveis em `src/app/globals.css`. No frontmatter, o sufixo `-dark` é o valor da mesma variável no tema escuro.

### Primary

- **Tinta** (`--ink`, #0a1533 no claro, #f2ece3 no escuro): texto principal e botão principal.

### Secondary

- **Azul do anoitecer / Pêssego** (`--accent`, #1e3d6e / #ebae7e): onde você está e quanto falta. Pinos do mapa, número da parada, barra de progresso, foco do teclado e selo de estado aprovado. Nunca preenche botão.

### Tertiary

- **Terracota do caminho** (`--route`, #c66c27 / #ebae7e): só a linha da rota no mapa. Não serve para texto: no claro, o contraste com o mapa é 3,2.
- **Terracota de aviso** (`--warn`, #a04f14 / #e08d4f): "olhe isto antes de seguir". Pontos para conferir, erro de formulário e cota baixa.
- **Vermelho de exclusão** (`--danger`, #a3302a / #f0907f): só para apagar algo sem volta.

### Neutral

- **Papel** (`--bg`, #f5f1ea / #0a1533): fundo da página.
- **Folha** (`--surface`, #fbf9f5 / #111f44): cartões, campos e gavetas.
- **Dobra** (`--soft`, #eae3d7 / #1a2d5a): item selecionado, hover, fala do viajante e dica.
- **Tinta clara** (`--ink-2`, #243452 / #c5cdd8): texto corrido de apoio.
- **Lápis** (`--muted`, #4e5e73 / #8e9fb3): legenda, origem e rótulo.
- **Pauta** (`--line` e `--line-strong`): divisória discreta e contorno de controle.

### Named Rules

**The Tinta Rule.** Botão principal é tinta, em todas as telas e nos dois temas. Se dois botões cheios aparecem juntos, um deles está errado.

**The Um Papel Rule.** Uma cor não acumula significados. Rota é caminho, aviso é atenção, vermelho é perda. O mesmo ponto para conferir tem a mesma cor na lista de dias, no dia e na conversa.

**The Nunca Só Cor Rule.** Toda cor com significado vem com palavra ou ícone. No escuro, pêssego e terracota são vizinhos, e só a cor não basta.

**The Foto Não Tem Tema Rule.** O véu e a legenda sobre foto usam cores fixas, véu #0a1533 e texto #f2ece3, nos dois temas.

## Typography

**Display Font:** Instrument Serif (400 e itálico).
**Body Font:** Instrument Sans (400, 500 e 600).

A serifa condensada é a letra do amigo: aparece em títulos, nomes de lugar e falas da agente. A sans cuida de tudo o que se lê rápido ou se toca.

### Hierarchy

Sete tamanhos, mais a abertura da home. Nenhum outro.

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

### Named Rules

**The Duas Vozes Rule.** Se o amigo está falando ou nomeando um lugar, é serifa. Se é dado, controle ou instrução de tela, é sans.

**The Sem Negrito Falso Rule.** Instrument Serif só tem peso 400. Ênfase na fala da agente é *itálico*; `font-semibold` dentro da serifa é proibido.

**The Treze Rule.** Nada abaixo de 13 px, em nenhuma tela.

**The Caixa Normal Rule.** Nada de maiúsculas espaçadas. Título de seção dentro de uma página, como "Trechos", é Label de 14 px em `ink`, com espaço acima para separar. Origem de preço também: "Estimativa", "Google, 3 dez".

## Layout

Grade de 4 px. Espaços em uso: 4, 8, 12, 16, 24, 32 e 40. Grupos juntos, seções bem separadas, e mais espaço acima de um título do que abaixo. Fora dessa lista, nenhum valor.

**Medidas de referência:** cabeçalho com 68 px de altura, conversa com 600 px, lista de dias com 264 px, mapa da viagem com 38% até 560 px, gaveta da conversa com 440 px e gaveta de troca com até 520 px.

**Pontos de quebra:** `sm` 640 px, `md` 768 px, `lg` 1024 px. O mapa ao lado só aparece a partir de `lg`.

**Tela média (640 a 1023 px):** uma coluna, como no celular, com o mapa atrás de um botão. As ações ficam em uma linha só; a que não cabe vai para o menu.

**Tela estreita:** até 320 px, nada some, se espreme ou rola para o lado. Só a lista de dias rola na horizontal.

Componente que vive em coluna estreita reage à própria largura, como a parada do roteiro, que muda em 600 px.

### Named Rules

**The Dia Primeiro Rule.** A viagem abre em um dia, nunca na Logística: no de hoje durante a viagem, no Dia 1 fora dela. No celular, esse dia fica visível na lista de dias, a primeira parada aparece na primeira tela, sem rolar, e o mapa começa fechado.

**The Polegar Rule.** Todo controle tem pelo menos 44 px de altura e 8 px de distância do vizinho. Ícone pequeno pode continuar pequeno; a área de toque, não. No celular, a ação principal fica na metade de baixo da tela.

**The Conversa Respira Rule.** No celular, o que é fixo na conversa (topo, progresso e campo) ocupa no máximo um terço da tela.

## Elevation & Depth

O papel é plano. A profundidade vem de tom (papel, folha, dobra) e de contorno fino. Sombra tem um único significado: **isto está por cima de outra coisa.**

### Shadow Vocabulary

- **Flutuante** (claro `0 12px 32px rgb(10 21 51 / 0.16)`, escuro `0 12px 32px rgb(0 0 0 / 0.45)`): caderno sobre o mapa, gavetas e aviso temporário. Sempre junto com o contorno `line-strong`, porque no escuro a sombra quase some.

### Named Rules

**The Só Flutua Quem Flutua Rule.** Cartão no fluxo da página não tem sombra, só contorno.

**The Anel É Foco Rule.** Halo sem deslocamento só existe em foco, pino do mapa e destaque breve de um cartão. Não é decoração.

## Shapes

Três raios, por função:

- **Pílula** (`9999px`): tudo o que se toca ou resume um estado. Botões, atalhos, selos e o campo da conversa com o botão dentro.
- **Cartão** (`16px`): folhas que agrupam conteúdo. Cartão de viagem, caderno, plano da viagem e fala do viajante.
- **Mídia** (`12px`): o que fica dentro de um cartão ou linha. Fotos, campos de formulário, dica e item da lista de dias.

A fala do viajante tem o canto inferior direito em 6 px, para apontar quem fala. Gavetas encostam na borda da tela e não têm canto. Contorno tem 1 px. A linha da rota é tracejada, e a lacuna do caderno é pontilhada: são as duas únicas linhas não contínuas da interface.

## Components

Cada receita abaixo é um componente único e compartilhado. Uma tela escolhe a variante; não reescreve a aparência.

### Buttons

Firmes e discretos: um diz o que fazer, os outros esperam.

- **Principal:** tinta, texto na cor do papel, 44 px, pílula, rótulo de 14 px em peso 600. No máximo um por região de decisão. Na conversa, o botão de enviar cede a vez quando há uma aprovação pendente: "Aprovar plano da viagem" é o principal e "Enviar" vira secundário.
- **Secundário:** transparente, contorno `line-strong`. Hover com fundo `soft`.
- **Discreto:** sem contorno, texto `ink-2`. Para editar, mover e renomear.
- **Excluir:** discreto em repouso, com texto `danger`, e cheio em `danger` apenas na confirmação. Excluir uma viagem fica no fim de um menu, nunca ao lado das ações comuns.
- **Estados:** foco com contorno de 2 px em `accent` e afastamento de 2 px. Pressionado encolhe para 0,97. Desativado com fundo `soft` e texto `muted`, sempre com o motivo por perto quando não for óbvio. Enviar com o campo vazio fica desativado em todos os chats. Ocupado troca o rótulo pelo que está acontecendo ("Copiando…") e mantém a largura.

O rótulo diz a ação e o objeto: "Aprovar plano da viagem", "Copiar link". "Confirmar" sozinho não basta.

### Chips

- **Resposta sugerida:** aparência de botão secundário, em peso 500. Até quatro, só na última mensagem.
- **Selecionado:** fundo `soft` com contorno `ink`. Não usa tinta cheia, para não parecer botão principal.
- **Selo de estado:** pílula de 13 px, sem ação. Aprovado em `accent`; rascunho só com contorno.

### Cards / Containers

- Fundo `surface`, contorno `line-strong`, raio de 16 px, sem sombra, 16 px por dentro (24 px em cartão longo, a partir de `sm`).
- Nunca um cartão dentro de outro. Para dividir, use uma linha `line`.
- Não ponha barra colorida na lateral.

### Inputs / Fields

- Fundo `surface`, contorno `line-strong`, raio de 12 px, 44 px, texto de 16 px em qualquer largura. Abaixo disso, o iPhone dá zoom ao tocar.
- Foco: contorno `ink` e anel de `accent` a 30%.
- Rótulo sempre visível, acima do campo. O exemplo dentro do campo não substitui o rótulo e cabe inteiro em 390 px.
- A unidade fica escrita ao lado do valor: "120 minutos".
- Erro: frase em `warn` perto do campo, dizendo o problema e a saída. Valor que não serve é avisado, nunca descartado em silêncio. O que a pessoa digitou não some.
- Salvar grava tudo o que foi mudado no formulário, ou diz o que não gravou.
- **Lista de escolha, liga/desliga e mais/menos:** mesma altura, contorno e foco dos outros campos. O nome do que muda está no rótulo ("Noites em Lisboa"), e um "×" ou "+" sozinho tem nome para leitor de tela.

### Navigation

- **Cabeçalho:** logotipo em serifa, ações da tela, idioma e tema. Até duas ações visíveis; o resto vai para um menu.
- **Abas:** texto com traço de 2 px em `ink`.
- **Lista de dias:** item atual com fundo `soft` e peso 600. No celular, rola sozinha até o dia aberto.

### Menu e gaveta

- Abrem por cima do conteúdo e não empurram a página. Um de cada vez.
- Fecham com Esc, com toque fora e com um botão de fechar visível na gaveta.
- Com a gaveta aberta, o teclado não sai dela.

### Foco do teclado

- Ao fechar menu, gaveta ou formulário, o foco volta para o que abriu.
- Depois de salvar ou desfazer, fica no item que mudou. Se ele sumiu, vai para o vizinho ou para o título da seção.
- O foco nunca volta para o começo da página.

### Caderno da viagem

A assinatura do produto. Rótulo em sans à esquerda, resposta em serifa à direita, lacuna pontilhada no que falta e "deduzido" em itálico no que a agente supôs. Uma informação nova assenta com um carimbo breve.

### Fala da agente

Serifa de 20 px, sem balão: é o caderno falando. A fala do viajante fica em balão `soft`, em sans. Consultas e mudanças viram nota de margem, em `muted` e 13 px, com a origem.

### Estados de espera, vazio e falha

Normais neste produto, porque as fontes têm cota e gerar demora. Todos falam na voz do amigo e deixam um próximo passo.

- **Espera:** diz o que está sendo feito agora. Só há barra ou contagem quando o número é real.
- **Vazio:** diz o que vai aparecer ali e como começar.
- **Dado ausente:** lacuna ou "não achei o horário". Nunca some em silêncio, nunca é inventado.
- **Fonte reserva:** mostra o valor com a origem trocada para "Estimativa".
- **Falha:** o que houve, o que foi preservado e o botão para tentar de novo, perto de onde a pessoa tocou. No idioma dela, sem nome de chave, código ou mensagem do navegador: "Não consegui salvar. O que você escreveu continua aqui." Toda ação que falha avisa.
- **Parar:** interrompe de verdade o que está em andamento.

### Aviso temporário

Mostra o texto inteiro, em até três linhas. Fica 5 segundos; com ação ou erro, 10, e não some enquanto o ponteiro ou o foco estiver nele. É lido pelo leitor de tela sem tirar o foco do lugar.

### Desfazer

Mudança no roteiro acontece na hora e oferece "Desfazer" no aviso temporário. Pedir confirmação antes fica para o que não tem volta.

### Para conferir

Uma lista só para o que as regras automáticas e a revisão com IA encontraram. A pessoa não precisa saber de qual das duas veio.

- **No topo da viagem:** "3 pontos para conferir". Sem nada pendente, a linha não aparece. No link compartilhado e no PDF, também não.
- **No dia e na lista de dias:** a mesma marca em `warn`, com texto: "1 para conferir". Toda marca abre a mesma lista.
- **Cada ponto:** onde fica (dia ou cidade) em peso 600, uma frase com o problema e a saída, e então as ações. Parece conselho de amigo, não mensagem de erro. Gravidade também é dita em texto.
- **Sugestão é outra coisa:** "Noite sem sugestão de jantar" fica dentro do dia, sem `warn` e fora da contagem.

### Mapa

Segue o tema. Pino redondo de 28 px em `accent` com número. O pino não cobre o nome da cidade. Os créditos são obrigatórios, legíveis nos dois temas e não cobrem nem ficam atrás de cartão. Na viagem, o mapa só se move quando a pessoa escolhe um dia ou um lugar; abrir um formulário não mexe nele.

### PDF

Sempre em fundo claro, com as cores do tema claro, mesmo com o app no escuro. A primeira página já traz conteúdo da viagem. Botões, mapa e marcas de conferência ficam de fora.

### Movimento

Uma entrada na home; no resto, o movimento responde a uma ação. Entre 160 e 320 ms, com saída suave (`cubic-bezier(0.23, 1, 0.32, 1)`). O progresso mostrado é o real. Com `prefers-reduced-motion`, tudo vira um esmaecer curto ou nada.

## Words & Formats

Valem na interface, na fala da agente e nas mensagens de erro, em português e inglês.

| Na tela | Em inglês | Nunca |
|---|---|---|
| Plano da viagem: cidades, noites, transporte e onde dormir | Trip plan | Esqueleto, outline |
| Roteiro: o dia a dia | Itinerary | |
| Cidade, ou onde vocês dormem | City, where you're staying | Base |
| Para conferir | To check | Alerta, achado, ponto da revisão |
| Para onde? (abertura da home) | Where to? | |

- **Mesmo dado, mesma escrita** em todas as telas.
- **Duração:** "45 min", "2 h", "9 h 05". O "~" na frente só quando é estimativa: "~2 h". Aparece uma vez por item.
- **Dinheiro:** símbolo, não código: "R$ 9.000", "R$ 80–150".
- **Data:** como gente fala: "29 dez a 15 jan", "Dec 29 to Jan 15".
- **Aeroporto:** a cidade junto do código: "Lisboa (LIS)".

## Do's and Don'ts

O que vale para qualquer tela e não coube nas seções acima.

### Do:

- **Do** teste cada tela nos dois temas, nos dois idiomas, só com o teclado e em 390 px, 820 px e 1440 px antes de considerar pronta.
- **Do** mantenha contraste de 4,5 ou mais em texto e de 3 em contorno de foco, pino e linha de rota.
- **Do** mostre a origem ao lado de preço, nota e horário, em 13 px e `muted`.
- **Do** recomende uma opção e diga o porquê em uma frase; as alternativas vêm depois.
- **Do** dê saída a toda tela de erro, inclusive à de página não encontrada.

### Don't:

- **Don't** crie um oitavo tamanho de texto, um quarto raio ou uma segunda sombra.
- **Don't** escreva cor, tamanho ou raio direto na tela; use o token.
