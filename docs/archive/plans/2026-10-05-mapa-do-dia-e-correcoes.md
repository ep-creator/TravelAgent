# Mapa do dia, correções do mapa e destino-país — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Acabar com os erros do mapa ao trocar de página, fazer destinos-país gerarem lugares reais e deixar o mapa do roteiro mostrar o traçado de cada dia e aproximar na atividade clicada; depois, analisar os modelos do Gemini agora que o faturamento está ativo.

**Architecture:** Lógica pura nova em `src/lib/map/slot.ts` (qual elemento serve de quadro e se o tamanho é utilizável) e `src/lib/map/camera.ts` (que movimento de câmera fazer entre duas vistas), testadas sem navegador; o `MapStage` só aplica. O destino ganha `kind` vindo do geocode, e a escolha de áreas usa uma distância máxima por tipo.

**Tech Stack:** Next.js 16, React 19, MapLibre GL 6 (globo), AI SDK 7, Zod 4, Vitest, Playwright (verificação visual, já instalado no ambiente).

**Spec:** `docs/archive/specs/2026-10-05-mapa-do-dia-e-correcoes.md`

## Global Constraints

- O mapa nunca recebe tamanho menor que 2×2 px (nem `resize()` nesse estado).
- Distância máxima das áreas: city 25 km, region 300 km, country 5000 km (revisto na revisão final). Zoom do mergulho: city 11,5, region 7, country 5.
- Sem `kind`: nome do destino igual ao país (sem diferenciar maiúsculas/acentos) → `country`; senão `city`.
- Zoom ao clicar numa atividade: 16; o traçado do dia continua visível.
- Todo texto de interface em português do Brasil. Testes nunca acessam a rede.

## Review Focus

1. Navegar de `/trip/new` para `/trip/<id>` (mesmo slot, elemento trocado) → o mapa continua do tamanho do painel, sem erro no console (Task 1, verificação Playwright).
2. Trocar para "Visão geral" e voltar, e estreitar a janela até o slot do celular → nenhum resize 0×0 (Task 1).
3. Dia com 0 ou 1 lugar → sem traçado, clique não quebra, "Ver o dia inteiro" não aparece sem zoom (Task 2 + Task 3).
4. Viagem/perfil antigo sem `kind` cujo destino é um país → tratado como país (Task 4).
5. Clicar na mesma atividade duas vezes, ou trocar de dia com zoom ativo → volta ao dia inteiro (Task 2 + Task 3).

---

### Task 1: O mapa nunca fica 0×0

**Files:**
- Create: `src/lib/map/slot.ts`, `src/lib/map/slot.test.ts`
- Modify: `src/components/map/MapStage.tsx` (setRect ~63-71, withSlot ~84-96, slotObserver ~230-232, boxObserver ~356-361)

**Interfaces:**
- Produces: `isUsableRect(r: { width: number; height: number }): boolean` (largura e altura ≥ 2); `findSlot(ids: string, doc: Pick<Document, "getElementById">): HTMLElement | null` (primeiro id da lista, separado por espaços, cujo elemento está `isConnected` e tem `getBoundingClientRect()` utilizável).

- [ ] **Step 1: Testes que falham** (`slot.test.ts`, com objetos falsos no lugar do DOM)

```ts
it("tamanho utilizável", () => {
  expect(isUsableRect({ width: 0, height: 300 })).toBe(false);
  expect(isUsableRect({ width: 1.5, height: 300 })).toBe(false);
  expect(isUsableRect({ width: 2, height: 2 })).toBe(true);
});
it("primeiro slot visível e ainda na página", () => {
  const el = (w: number, connected = true) => ({ isConnected: connected, getBoundingClientRect: () => ({ width: w, height: 100 }) });
  const doc = { getElementById: (id: string) => ({ a: el(0), b: el(300), c: el(300, false) } as never)[id] ?? null };
  expect(findSlot("a b", doc)).toBe(doc.getElementById("b"));
  expect(findSlot("c a", doc)).toBeNull();
});
```

- [ ] **Step 2:** `npx vitest run src/lib/map/slot.test.ts` → FAIL (módulo não existe).
- [ ] **Step 3: Implementar e usar no MapStage.**
  - `setRect` ignora retângulos não utilizáveis (não mexe no quadro nem chama `resize`).
  - `withSlot` usa `findSlot`.
  - O observer do slot: se o slot saiu da página (`!slot.isConnected`) ou mediu tamanho inútil, desconecta e chama `withSlot(v.slot, …)` de novo para achar o elemento novo (mesma vista); senão `setRect` como hoje.
  - O observer do quadro (`boxObserver`) e qualquer `map.resize()` só rodam se `isUsableRect(box.getBoundingClientRect())`.
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit && npx eslint src --quiet` → PASS.
- [ ] **Step 5: Verificação no navegador** (script Playwright no scratchpad, fora do repo): `npx next build && npx next start -p 3124`; abrir `/trip/new` com `sessionStorage["ta:pending-profile"]` contendo o perfil de `.data/trips/demoRecife.json` e interceptar `POST /api/trips` (`page.route`) respondendo NDJSON `{"type":"progress",...}` e `{"type":"done","id":"demoRecife"}`; depois da navegação para `/trip/demoRecife`, mover o mouse sobre o mapa, trocar de aba ida e volta e redimensionar para 390×844 e voltar. Esperado: nenhum `pageerror`/`console.error` com "calcMatrices", "LngLat" ou "reading '0'"; o quadro `.map-stage` com largura e altura > 100 no fim. Encerrar com `fuser -k 3124/tcp`.
- [ ] **Step 6:** Commit `mapa: nunca redimensiona para 0×0 e reencontra o slot ao trocar de página`.

### Task 2: Câmera do dia e zoom na atividade

**Files:**
- Create: `src/lib/map/camera.ts`, `src/lib/map/camera.test.ts`
- Modify: `src/lib/map/view.ts`, `src/components/map/MapStage.tsx` (função `camera` em applyView)

**Interfaces:**
- Produces: `MapView` panel ganha `zoomTo?: string` (id de um ponto) e `MapFocus` ganha `zoom?: number`; `STOP_ZOOM = 16`; `type CameraMove = "dive" | "fit" | "zoomTo" | "center" | "none"`; `cameraMove(prev: MapView | null, next: Extract<MapView, { mode: "panel" }>, modeChanged: boolean): CameraMove`.

Regras de `cameraMove`, em ordem: foco novo (modo mudou, ou não havia foco, ou coordenada mudou) → `"dive"`; `zoomTo` definido e presente em `points` → `"zoomTo"`; havia `zoomTo` antes e agora não → `"fit"`; pontos com limites diferentes dos anteriores → `"fit"`; `activeId` definido → `"center"`; senão `"none"`.

- [ ] **Step 1: Testes que falham** — um teste por regra: `"dive"` com foco novo; `"zoomTo"` quando `zoomTo` aponta para um ponto da lista; `zoomTo` com id fora da lista → não é `"zoomTo"`; tirar `zoomTo` com os mesmos pontos → `"fit"`; trocar de dia (pontos novos) com `zoomTo` limpo → `"fit"`; mesmos pontos + `activeId` → `"center"`; nada mudou → `"none"`.
- [ ] **Step 2:** `npx vitest run src/lib/map/camera.test.ts` → FAIL.
- [ ] **Step 3: Implementar** `cameraMove` e trocar a decisão ad-hoc da função `camera` do MapStage por um `switch` nele. `"zoomTo"`: `flyTo({ center: ponto, zoom: STOP_ZOOM, padding: pad, duration: 1200 })` (`jumpTo` com movimento reduzido), pino com `is-active`, traçado mantido. `"dive"` usa `v.focus.zoom ?? CITY_ZOOM`.
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit && npx eslint src --quiet` → PASS.
- [ ] **Step 5:** Commit `mapa: decisão de câmera testável e zoom na atividade`.

### Task 3: Linha do tempo controla o mapa

**Files:**
- Modify: `src/components/trip/TripView.tsx`, `src/app/globals.css`
- Create: `src/lib/trip/zoom.ts`, `src/lib/trip/zoom.test.ts`

**Interfaces:**
- Consumes: `zoomTo` (Task 2).
- Produces: `nextZoom(current: string | undefined, clicked: string | null): string | undefined` (clicar na mesma → `undefined`; atividade sem lugar → mantém `current`; outra → a nova).

- [ ] **Step 1: Testes que falham** (`zoom.test.ts`): `nextZoom(undefined, "a") === "a"`, `nextZoom("a", "a") === undefined`, `nextZoom("a", "b") === "b"`, `nextZoom("a", null) === "a"`.
- [ ] **Step 2:** `npx vitest run src/lib/trip/zoom.test.ts` → FAIL.
- [ ] **Step 3: Implementar.**
  - Estado `zoomTo` no TripView, passado ao `useMapMode`; zera ao trocar de dia, ao trocar de aba e com Escape.
  - Na `DayTimeline`, a linha de uma atividade com lugar vira clicável (botão envolvendo número, horário e título; `aria-pressed` quando é a do zoom; o botão "Trocar" continua separado e não dispara o zoom). Linha selecionada com fundo `bg-soft`.
  - Com zoom ativo, um botão flutuante "Ver o dia inteiro" sobre o mapa (canto superior esquerdo do `#trip-map`, `pointer-events-auto`) limpa o zoom.
  - No celular, clicar também rola a página até a faixa do mapa (`#trip-map-mobile`) com `scrollIntoView({ behavior: "smooth", block: "nearest" })`, respeitando reduzir movimento.
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit && npx eslint src --quiet && npx next build` → PASS.
- [ ] **Step 5: Verificação no navegador** (Playwright, mesmo método da Task 1, com `/trip/demoRecife`): clicar na 2ª atividade → captura mostra o mapa aproximado com o pino 2 destacado e a linha do traçado; clicar "Ver o dia inteiro" → volta a enquadrar; trocar para o Dia 2 → traçado do Dia 2. Sem erros no console. Salvar as capturas no scratchpad.
- [ ] **Step 6:** Commit `roteiro: clicar numa atividade aproxima o mapa no traçado do dia`.

### Task 4: Destino com tipo (cidade, região, país)

**Files:**
- Modify: `src/lib/tools/geocode.ts`, `src/lib/profile.ts`, `src/lib/agent/tools.ts`, `src/lib/trip/areas.ts`, `src/components/Concierge.tsx`, `src/components/trip/TripView.tsx`
- Test: `src/lib/tools/geocode.test.ts`, `src/lib/trip/areas.test.ts`, `src/lib/profile.test.ts`

**Interfaces:**
- Produces: `type DestinationKind = "city" | "region" | "country"`; `kindFromFeatureCode(code?: string): DestinationKind`; candidatos do geocode com `kind`; `DestinationSchema` com `kind: DestinationKind.optional()`; `destinationKind(d: Destination): DestinationKind` (usa `kind`, senão a heurística nome = país); `AREA_MAX_KM: Record<DestinationKind, number>`; `FOCUS_ZOOM: Record<DestinationKind, number>`.

- [ ] **Step 1: Testes que falham**

```ts
expect(kindFromFeatureCode("PCLI")).toBe("country");
expect(kindFromFeatureCode("ADM1")).toBe("region");
expect(kindFromFeatureCode("PPLC")).toBe("city");
expect(kindFromFeatureCode(undefined)).toBe("city");
expect(destinationKind({ name: "Japão", country: "Japão", latitude: 36, longitude: 138 })).toBe("country");
expect(destinationKind({ name: "Recife", country: "Brasil", latitude: -8, longitude: -34.9 })).toBe("city");
const japao = { latitude: 36.2, longitude: 138.25 };
const toquio = { ...area, name: "Shinjuku", latitude: 35.69, longitude: 139.70 };
const quioto = { ...area, name: "Gion", latitude: 35.00, longitude: 135.78 };
expect(keepNearbyAreas([toquio, quioto], japao, AREA_MAX_KM.country)).toHaveLength(2);
expect(keepNearbyAreas([toquio, quioto], japao, AREA_MAX_KM.city)).toHaveLength(0);
// chooseAreas (planner simulado) com destino { name: "Japão", country: "Japão" } mantém Shinjuku e Gion
```

  Também: o geocode devolve `kind` no candidato (teste com `feature_code: "PCLI"`); o prompt de `chooseAreas` para país/região pede cidades e bairros pelo território, agrupando dias seguidos na mesma cidade (teste: o prompt de país contém "agrupe" e o de cidade contém "desta cidade").
- [ ] **Step 2:** `npx vitest run src/lib/tools src/lib/trip src/lib/profile.test.ts` → FAIL.
- [ ] **Step 3: Implementar.** `kindFromFeatureCode` com as listas da spec. `chooseAreas` usa `AREA_MAX_KM[destinationKind(destination)]` no lugar do 25 fixo. Descrição de `updateTravelerProfile` pede para copiar `kind` do geocode no destino. Concierge e TripView passam `zoom: FOCUS_ZOOM[destinationKind(dest)]` no `focus`.
- [ ] **Step 4:** `npx vitest run && npx tsc --noEmit && npx eslint src --quiet && npx next build` → PASS.
- [ ] **Step 5:** Commit `destino com tipo: país e região escolhem cidades e mergulham no zoom certo`.

### Task 5: Análise de modelos (pesquisa, sem código)

**Files:**
- Create: `docs/archive/ANALISE-MODELOS.md`

- [ ] **Step 1:** Pesquisar na web (documentação oficial do Gemini API e página de preços) os modelos disponíveis hoje no nível pago, preço por milhão de tokens de entrada/saída, limites (RPM/TPM/RPD) do nível 1, suporte a saída estruturada, ferramentas, "thinking" e cache de contexto.
- [ ] **Step 2:** Escrever `docs/archive/ANALISE-MODELOS.md`: modelo recomendado por papel (entrevistadora, sugestões de destino, escolha de bairros, roteiro, troca), nível de raciocínio, reservas, estimativa de custo por conversa típica (8 mensagens) e por viagem montada, o que muda ao sair do nível gratuito, e a configuração sugerida de `CHAT_MODEL`, `PLANNER_MODEL` e reservas. Fontes com link.
- [ ] **Step 3:** Commit `docs: análise de modelos no nível pago`.

### Task 6: Documentação e instalação

- [ ] **Step 1:** README: uma linha sobre o zoom na atividade e o tipo de destino; ANALISE-RECOMECO seção 8: uma linha com link para a spec.
- [ ] **Step 2:** `npx vitest run && npx next build` → PASS. Commit `docs: mapa do dia e destino com tipo`.
- [ ] **Step 3:** Instalar na pasta do Enzo como da última vez (conferindo md5).
