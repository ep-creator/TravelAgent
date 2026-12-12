# Entrevistadora + Planejadora: dois modelos, um para cada trabalho

> Data: 2026-10-05 · Motivo: no primeiro teste real, o Gemini 3.8 Flash estourou o limite gratuito de 5 pedidos por minuto, respostas pararam no meio e a busca de lugares falhou, gerando um roteiro genérico.

## 1. O que aconteceu no teste

| Sintoma | Causa |
|---|---|
| Resposta cortada ("Decidir entre amigos fica…") | Cada mensagem virava de 3 a 6 pedidos ao modelo (uma etapa por ferramenta). Com 5 pedidos/minuto, a etapa seguinte levava 429 no meio da resposta. |
| Lentidão | Esperas de nova tentativa + troca de modelo, gastando a cota dos reservas também. |
| Tokens | Não eram o problema: ~20 mil de 250 mil por minuto. |
| "Não consegui buscar lugares agora" | Duas consultas pesadas ao Overpass em paralelo, sem identificação (User-Agent) e sem servidor reserva. O motivo real (429? 504? timeout?) não aparecia em lugar nenhum. |
| Roteiro sem lugares, "Noite de bares" sem bar | Consequência da falha acima, e a montagem nunca buscava bares (`nightlife`) nem olhava bairros: só um raio em volta do centro. |

## 2. A ideia do Enzo

Um modelo mais simples (ou local) conduz a conversa e organiza os requisitos num documento grande; só esse documento vai para o modelo forte, que monta o roteiro final e usa as conexões para buscar lugares reais.

### Análise

**A divisão está certa.** São dois trabalhos diferentes:

- *Entrevistar* é extrair fatos do que a pessoa diz e decidir a próxima pergunta. Exige pouca "inteligência" e acontece muitas vezes (toda mensagem).
- *Planejar* é combinar perfil, geografia, clima e lugares reais num roteiro coerente. Exige o melhor modelo e acontece uma vez por viagem.

Hoje o modelo forte faz os dois, e é a parte frequente (entrevista) que esgota a cota.

**O agente fica menos inteligente?** Na conversa, um pouco menos espirituoso; no resultado, não. O que um modelo fraco faz pior:

1. Escolher a próxima pergunta com bom senso (pode repetir pergunta ou esquecer um assunto).
2. Sugerir destinos quando a pessoa não sabe para onde ir (exige conhecimento de mundo).
3. Registrar fatos sutis ("homens de 19–20 anos" → público jovem, noite importa).

Como compensar cada um:

1. **O funil passa a ser do código, não do modelo.** O código sabe o que falta no perfil e diz ao modelo qual é o próximo assunto. O modelo só escreve a pergunta de forma natural. Resultado: o funil fica *mais* consistente que hoje, não pior.
2. **Sugerir destinos é delegado ao modelo forte**, por uma ferramenta (`suggestDestinations`). Custa 1 pedido do modelo forte só quando a pessoa não tem destino.
3. **Anotações livres no caderno** (`notes`): tudo que não cabe nos campos fixos vira uma frase curta. E o documento final também leva as próprias palavras do viajante, então nada se perde se o modelo fraco resumir mal.

**O "documento grande" não precisa ser escrito por um modelo.** O código monta o dossiê a partir do perfil, das anotações e das mensagens do viajante. É determinístico, não gasta pedido e não "alucina".

**Modelo local (Ollama no PC): agora não.** Motivos:

- Precisa de GPU para responder rápido; em CPU, um modelo de 7–8B leva vários segundos por resposta.
- Modelos locais pequenos chamam ferramentas com menos confiabilidade, ainda mais em português.
- Não funciona quando o app for publicado num servidor.
- O Flash Lite no nível gratuito já resolve o problema de cota (15 pedidos/minuto) e responde rápido.

Como o modelo da conversa passa a ser configurável por variável de ambiente e o AI SDK aceita provedores compatíveis com a API da OpenAI, trocar por um modelo local no futuro é uma mudança pequena. Fica registrado como opção, não como tarefa.

## 3. Solução

### Papéis

| Papel | Modelo padrão | Variáveis | Faz |
|---|---|---|---|
| Entrevistadora | `gemini-flash-lite-latest` → reserva `gemini-3.7-flash` | `CHAT_MODEL`, `CHAT_FALLBACK_MODELS` | Conversa, registra perfil e anotações, geocode, clima, atalhos de resposta, trocas de atividade |
| Planejadora | `gemini-3.8-flash` → reserva `gemini-3.7-flash` | `PLANNER_MODEL`, `PLANNER_FALLBACK_MODELS` | Sugerir destinos; escolher bairros; montar o roteiro |

`GEMINI_MODEL` e `GEMINI_FALLBACK_MODELS` deixam de existir.

### Orçamento de pedidos

| Momento | Pedidos | Modelo |
|---|---|---|
| Cada mensagem na conversa | 2 (ferramentas → texto + atalhos; para ao chamar `suggestReplies`) | Lite |
| Pessoa sem destino pede sugestões | +1 | Forte |
| Montar roteiro | 2 (bairros → roteiro) | Forte |
| Trocar atividade | 1 | Lite |

Com 15 pedidos/minuto no Lite, dá para ~7 mensagens por minuto. Uma viagem completa usa 2–3 pedidos do modelo forte (limite de 5 por minuto).

### Funil por código

Ordem dos assuntos: destino (ou vontade) → quando/quantos dias → quem vai → ritmo → interesses → comida → hospedagem → orçamento → saindo de → evitar. A função `nextTopic(profile)` devolve o primeiro que falta; o prompt diz "Próximo assunto: …". Quando os 4 obrigatórios estão preenchidos, o prompt diz que já dá para montar e que os outros são opcionais.

### Dossiê

`buildBrief(profile, userTexts)` monta um texto em markdown: os campos do perfil em português, as anotações e "Nas palavras do viajante" (as mensagens dele, cortadas para caber). Vai para a planejadora no lugar do JSON do perfil.

### Planejadora em duas etapas

1. **Bairros:** com o dossiê, o modelo forte escolhe de 2 a 5 áreas da cidade (nome, coordenada aproximada, tipos de lugar para buscar, motivo). O código descarta área a mais de 25 km do destino; se nada sobrar, usa o centro.
2. **Lugares:** o código busca no OpenStreetMap em volta de cada área (raio de 1,5 km), uma consulta de cada vez, incluindo bares quando o perfil pede noite.
3. **Clima:** como hoje.
4. **Roteiro:** o modelo forte monta os dias com o dossiê e a lista de lugares (agrupados por área).
5. **Conferência:** como hoje.

### Busca de lugares mais resistente

- Cabeçalho `User-Agent` identificando o app.
- Lista de servidores Overpass (`OVERPASS_URLS`, separada por vírgula), tentada em ordem quando um responde 429/5xx ou estoura o tempo.
- O motivo real da falha vai para o terminal e para o detalhe da etapa.

### Erros de limite

Quando o Gemini responde 429, a mensagem diz que o limite gratuito foi atingido e quantos segundos esperar (quando o Google informa). O texto já recebido continua na tela.

## 4. Fora do escopo

Modelo local; banco de dados; conjunto automático de conversas de avaliação (continua como próximo passo).
