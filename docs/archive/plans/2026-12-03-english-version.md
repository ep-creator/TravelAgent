# English Version Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an English version of TravelAgent (UI, API errors, formatting and the whole AI flow) while Portuguese stays the default and unchanged.

**Architecture:** A small typed i18n module (`src/lib/i18n/`) picks `"pt" | "en"` from a `ta_lang` cookie, falling back to `Accept-Language`. UI strings live in two typed dictionaries passed to client components by a React provider. AI-facing and code-generated text stays inside the module that uses it, as `{ pt, en }` tables selected by a `locale` argument that defaults to `"pt"`. Frames and trips record the language they were written in (`lang`), and every later write uses it.

**Tech Stack:** Next.js 16.3 App Router (read `node_modules/next/dist/docs/` before touching `cookies()`, `headers()`, `generateMetadata`, `manifest.ts`), React 19, TypeScript, zod 4, `ai` SDK 7 (Gemini), vitest 5.

**Spec:** `docs/superpowers/specs/2026-12-03-english-version-design.md`

## Global Constraints

- `type Locale = "pt" | "en"`; `DEFAULT_LOCALE = "pt"`; cookie `ta_lang`, 1 year, `path=/`, `SameSite=Lax`, not httpOnly.
- Intl/HTML tags: `pt → "pt-BR"`, `en → "en-US"`. SerpApi `hl`: `pt → "pt-BR"`, `en → "en"`; `gl` stays `"br"` in both.
- Every function that gains a locale takes it as the **last optional** parameter (or an optional `locale` field in an existing opts object) defaulting to `"pt"`. Existing call sites and existing tests stay untouched and keep passing.
- Portuguese strings and prompts stay **byte-for-byte** the same: move them, never reword them.
- No new runtime dependencies. No `/en` routes.
- `lang` on `TripFrameSchema` and `TripSchema` is optional; a missing value means `"pt"`.
- Currency default: BRL for `pt`, USD for `en`, when the profile has no valid 3-letter code.
- English copy: warm, short sentences. "Montar roteiro" → "Build itinerary"; "esqueleto" → "trip outline" in user-facing text; tool names (`proposeFrame`, etc.) never change.
- Done = `npm run typecheck`, `npm test`, `npm run lint` all pass.

## Review Focus

1. A garbage or stale `ta_lang` cookie (`"fr"`, `"EN"`, empty) → ignored, `Accept-Language` decides. *(Task 1 test.)*
2. `Accept-Language` with regional or wildcard tags (`pt-PT`, `en-GB;q=0.9`, `*`) → `pt-PT`→pt, `en-GB`→en, `*` alone→pt. *(Task 1 test.)*
3. A frame from an older client tab (sessionStorage, no `lang`) sent to `/api/chat` or `POST /api/trips` → still validates and is treated as `pt`. *(Task 6 and Task 7 tests.)*
4. An old Portuguese trip (no `lang`) refined or swapped from the English UI → the prompt and the new text are Portuguese. *(Task 8 test.)*
5. A user in English types "build itinerary" as a suggested reply → filtered out like "Montar roteiro" is today. *(Task 5 test.)*

---

### Task 1: Locale core

**Files:**
- Create: `src/lib/i18n/locale.ts`, `src/lib/i18n/server.ts`, `src/lib/i18n/format.ts`
- Test: `src/lib/i18n/locale.test.ts`, `src/lib/i18n/format.test.ts`

**Interfaces — Produces:**
- `locale.ts`: `type Locale`, `LOCALES`, `DEFAULT_LOCALE`, `LOCALE_COOKIE`, `isLocale(v: unknown): v is Locale`, `intlTag(l: Locale): "pt-BR" | "en-US"`, `pickLocale(cookie: string | undefined | null, acceptLanguage: string | undefined | null): Locale`, `localeOrDefault(v: unknown): Locale` (for stored `lang`), `pick<T>(table: Record<Locale, T>, l: Locale): T`.
- `server.ts`: `getLocale(): Promise<Locale>` (uses `cookies()` + `headers()` from `next/headers`), `localeFromRequest(req: Request): Locale` (reads the raw `cookie` and `accept-language` headers, with no Next APIs, so it works in tests).
- `format.ts`: `numberFmt(l)`, `ratingFmt(l)` (1 fraction digit), `dateFmt(l, opts?)`, `currencyFmt(l, currency, digits?)`, each returning a cached `Intl.*Format`.

- [ ] **Step 1: Write the failing tests** in `locale.test.ts`:
  - `pickLocale("en", "pt-BR")` → `"en"`; `pickLocale("pt", "en-US")` → `"pt"`.
  - `pickLocale("fr", "en-US,en;q=0.9")` → `"en"`; `pickLocale("EN", null)` → `"pt"`; `pickLocale("", "en")` → `"en"`.
  - `pickLocale(null, "pt-BR,en;q=0.8")` → `"pt"`; `pickLocale(null, "fr,en;q=0.5")` → `"en"`; `pickLocale(null, "en-GB;q=0.9,pt-PT;q=0.95")` → `"pt"`; `pickLocale(null, "fr")` → `"pt"`; `pickLocale(null, "*")` → `"pt"`; `pickLocale(null, "")` → `"pt"`.
  - `localeFromRequest(new Request("http://x", { headers: { cookie: "a=1; ta_lang=en", "accept-language": "pt-BR" } }))` → `"en"`.
  - `localeOrDefault(undefined)` → `"pt"`; `localeOrDefault("en")` → `"en"`.
  - In `format.test.ts`: `numberFmt("pt").format(1234)` → `"1.234"`, `numberFmt("en").format(1234)` → `"1,234"`.
- [ ] **Step 2:** `npx vitest run src/lib/i18n` → FAIL (modules missing).
- [ ] **Step 3: Implement.** `pickLocale` reads the cookie with an exact match only. It parses `Accept-Language` into `(tag, q)`, ignores `q=0` entries, takes the highest-q entry whose primary subtag is `pt` or `en` (ties resolved by order), and returns `"pt"` when none match.
- [ ] **Step 4:** `npx vitest run src/lib/i18n` → PASS.
- [ ] **Step 5: Commit** `feat(i18n): locale selection and formatters`.

### Task 2: UI plumbing: dictionaries, provider, layout, manifest, toggle

**Files:**
- Create: `src/lib/i18n/dict/pt.ts`, `src/lib/i18n/dict/en.ts`, `src/lib/i18n/dict/index.ts`, `src/lib/i18n/client.tsx`, `src/components/LanguageToggle.tsx`
- Modify: `src/app/layout.tsx`, `src/app/manifest.ts`, `src/components/SiteHeader.tsx`, logged-out pages that lack `SiteHeader` (`src/app/login/page.tsx`, `src/app/setup/page.tsx`, `src/app/invite/[token]/page.tsx`: check each)
- Test: `src/lib/i18n/dict.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces: `type Dict` (`= typeof pt` with string literals widened to `string`, functions keep their signatures); `getDict(l: Locale): Dict`; `"use client"` `LocaleProvider({ locale, children })`, `useLocale(): Locale`, `useT(): Dict`; `setLocaleCookie(l: Locale): void` (writes `document.cookie`).
- `en.ts` is declared as `export const en: Dict = {...}`, so a missing or extra key fails typecheck.

- [ ] **Step 1: Write the failing test** `dict.test.ts`. Walk `getDict("en")` recursively and assert every string leaf is non-empty and matches no `/[ãõçáéíóúâêôà]/i`. Call each function leaf with sample args (`1`, `"X"`) and apply the same check. Assert the key sets of `getDict("pt")` and `getDict("en")` are equal (runtime backup to the type).
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement.** Seed the dictionaries with the layout/metadata/manifest/header strings (`app.description` = "Uma agente de viagem que pergunta antes de sugerir." / "A travel agent that asks before it suggests.", `app.skipToContent`, `langToggle.*`). `layout.tsx`: `const locale = await getLocale()`, `<html lang={intlTag(locale)}>`, wrap the children in `LocaleProvider`, and replace `export const metadata` with `generateMetadata()` (same fields, localized description). `manifest.ts`: an async function reading `getLocale()` for `description` and `lang`. `LanguageToggle`: a "PT | EN" control styled like `ThemeToggle`, `aria-label` from the dict. On click it calls `setLocaleCookie` then `useRouter().refresh()`. Place it next to `ThemeToggle` in `SiteHeader`, and on any logged-out page that has no header.
- [ ] **Step 4:** `npx vitest run src/lib/i18n` and `npm run typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(i18n): dictionaries, provider, language toggle`.

### Task 3: Localize UI components and pages

**Files (modify):** every component and page with user-visible Portuguese: `src/app/{page,chat/page,admin/page,login/page,setup/page,invite/[token]/page,trip/new/page,trip/[id]/page}.tsx`, `src/components/{Concierge,Hero,ProfileCard,RouteDots,SiteHeader,ThemeToggle,PlacePhoto,Markdown}.tsx`, `src/components/auth/*`, `src/components/frame/*`, `src/components/map/*`, `src/components/trip/*`.
**Also:** `src/lib/trip/schema.ts` `SLOT_LABEL` → move the labels to the dict (`slots.morning`…), keep the `SLOT_LABEL` export as the pt table for existing importers.

**Interfaces:** Consumes Task 2 (`useT`, `useLocale`, `getDict`, `getLocale`) and Task 1 (`format.ts`).

- [ ] **Step 1:** List the targets: `grep -rnE "[ãõçáéíóúâêôà]" src/app src/components --include=*.tsx`, plus the unaccented UI strings in the same files (button labels, placeholders, `aria-label`, `title`, `alt`, `metadata`).
- [ ] **Step 2:** Move each string into `dict/pt.ts` verbatim and add the English in `dict/en.ts`. Client components use `useT()`. Server components/pages use `getDict(await getLocale())`, and page `metadata` becomes `generateMetadata`.
- [ ] **Step 3:** Replace every hard-coded `"pt-BR"` in `Intl.*`/`toLocaleString` (AdminPanel, FrameCard, AddStopForm, ItemRow, SwapPanel, TripView) with the `format.ts` helpers and `useLocale()`. Module-level formatter constants become per-render lookups.
- [ ] **Step 4:** `npm run typecheck && npm run lint && npm test` → PASS. The existing `Markdown.test.ts` and `UsageFooter.test.ts` stay green; if a tested pure helper gains a locale arg, it defaults to `"pt"`.
- [ ] **Step 5: Commit** `feat(i18n): English UI`.

### Task 4: Localized API errors

**Files:**
- Modify: `src/lib/auth/session.ts` (`requireApiUser`, `requireApiAdmin` messages), `src/lib/ratelimit.ts` (`tooManyRequests`), `src/lib/agent/fallback.ts` (`friendlyModelError`), all `src/app/api/**/route.ts` that return user-facing `error` strings, `src/lib/trip/body.ts` (`FRAME_REQUIRED`, `FRAME_REQUIRED_HINT`, `NOTHING_TO_BUILD`), `src/lib/auth/db.ts` (only messages surfaced to users).
- Test: `src/app/api/trips/route.test.ts`, `src/lib/agent/fallback.test.ts`

**Interfaces — Produces:** `requireApiUser(req?, locale?)`, `requireApiAdmin(req?, locale?)` (without an explicit locale they use `localeFromRequest(req)` when `req` is given, else `"pt"`); `tooManyRequests(retryAfterS, locale = "pt")`; `friendlyModelError(error, locale = "pt")`; `frameRequired(l)`, `frameRequiredHint(l)`, `nothingToBuild(l)` (keep the old constants as pt aliases).

- [ ] **Step 1: Failing tests:** `POST /api/trips` with a body that has no approved frame and header `cookie: ta_lang=en` → 400 with `error` equal to `frameRequired("en")`; the same with no cookie → the existing Portuguese string. `friendlyModelError(overloadError, "en")` contains no Portuguese diacritics and differs from the pt result.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement.** Each route computes `const locale = localeFromRequest(req)` once, then passes it along. Messages live in a `{ pt, en }` table in the module that owns them. The client already displays `error` verbatim.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(i18n): localized API errors`.

### Task 5: Chat agent in English

**Files:**
- Modify: `src/lib/profile.ts` (`TOPIC_LABEL`, `whenLabel`, `lodgingLabel`, `partyLabel`, `topicLabel` → `locale` param; `.describe()` texts in `ProfileFields`/`ProfilePatchSchema` → see below), `src/lib/chat/readiness.ts`, `src/lib/chat/notes.ts` (`MONTH_NAMES`, `toolNote`), `src/lib/profile-rows.ts`, `src/lib/agent/prompt.ts`, `src/lib/agent/tools.ts`, `src/lib/agent/run.ts`, `src/app/api/chat/route.ts`, `src/lib/tools/{climate,geocode,places}.ts` (tool-result messages; geocode `accept-language` = `"pt"` / `"en"`).
- Create: `src/lib/agent/prompt.en.ts` (the English system prompt body, mirroring `prompt.ts` section for section)
- Test: `src/lib/agent/prompt.test.ts`, `src/lib/agent/tools.test.ts`, `src/lib/chat/readiness.test.ts`, `src/lib/profile.test.ts`

**Interfaces — Produces:**
- `systemPrompt(profile, today?, frame?, locale: Locale = "pt")`.
- `buildTools(profile, fetchImpl?, now?, opts: { …existing, locale?: Locale })`.
- `runAgent({ …existing, locale?: Locale })`.
- `missingText(profile, locale = "pt")`, `readiness(profile, locale = "pt")`, `topicLabel(key, profile, locale = "pt")`, `toolNote(tool, output, locale = "pt")`, `profileRows(p, locale = "pt")`.
- `/api/chat` passes `localeFromRequest(req)` to `runAgent`. The frame that comes back from the client keeps its own `lang` (Task 6).

**Zod descriptions:** tool input schemas built from `.describe()` become `xxxSchema(locale)` factories that return the same shape with localized descriptions. Export the old constant name as the pt instance (`ProfilePatchSchema = profilePatchSchema("pt")`), so validation call sites don't change.

- [ ] **Step 1: Failing tests** in `prompt.test.ts`:
  - `systemPrompt(p)` === `systemPrompt(p, today, undefined, "pt")` for the existing fixture profiles (pt unchanged).
  - For an ASCII profile (destination "Lisbon", origin "New York") and for the empty profile, the frame-draft phase and the approved phase: `systemPrompt(…, "en")` matches `/English/` and contains no `/[ãõçáéíóúâêôà]/`.
  - **Parity:** the set of tool names mentioned (`/\b(updateTravelerProfile|geocode|getClimate|searchPlaces|suggestDestinations|suggestReplies|proposeFrame|adjustFrame|approveFrame)\b/g`) is equal between `pt` and `en` for each phase.
  - The en approved phase mentions `"Build itinerary"`.
  - `tools.test.ts`: in `en`, a `suggestReplies` call with `["Build itinerary now", "Yes"]` drops the first; the tool descriptions of `buildTools(…, { locale: "en" })` contain no Portuguese diacritics.
  - `readiness.test.ts`: `readiness(emptyProfile(), "en").text` starts with `"To propose the trip outline"`; `missingText(p, "en")` joins with `", "` and `" and "`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement.** `prompt.ts` keeps the pt text as is and dispatches to `prompt.en.ts` when `locale === "en"`. The English prompt says "You speak English" in place of "Fala português do Brasil". It states that when the traveler names no currency the budget is in USD. `isBuildShortcut` also matches normalized text starting with `"build"` that includes `"itinerary"`. Tool-result strings (`NO_FRAME`, `APPROVED_NOW`, …) become `{ pt, en }` tables.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(i18n): chat agent speaks English`.

### Task 6: Trip outline (frame) in English

**Files:**
- Modify: `src/lib/frame/schema.ts` (`lang: z.enum(["pt","en"]).optional()`), `src/lib/frame/propose.ts` (`framePrompt`, error texts), `src/lib/frame/build.ts` (`QUOTA_NOTE`, `LIMIT_NOTE`, `brDate` → locale-aware date label, flight/stay notes), `src/lib/frame/rules.ts` (warnings, `FramePlanSchema` describes → factory), `src/lib/frame/adjust.ts` (texts + custom-change prompt), `src/lib/frame/summary.ts`, `src/lib/frame/client.ts`, `src/lib/sources/{flights,stays,attractions,directions,serpapi,usage}.ts` (`hl` and query terms by locale, user-facing notes), `src/lib/trip/budget.ts` (`currencyOf`)
- Test: `src/lib/frame/propose.test.ts`, `src/lib/frame/adjust.test.ts`, `src/lib/frame/summary.test.ts`, `src/lib/trip/budget.test.ts`, `src/lib/sources/stays.test.ts`, `src/lib/sources/attractions.test.ts`

**Interfaces — Produces:**
- `currencyOf(profile, locale = "pt")`: invalid/missing → `"BRL"` for pt, `"USD"` for en.
- `proposeFrame({ …existing, locale?: Locale })` sets `frame.lang = locale` **only when `"en"`** (pt frames stay field-for-field identical to today's) and uses it for prompt, notes, currency and searches.
- `adjustFrame(frame, change, opts)` and `approveFrame(frame)` use `localeOrDefault(frame.lang)` and preserve `lang`.
- `frameSummary(frame, profile)` reads `frame.lang`.
- `framePrompt({ …existing, locale?: Locale })`.
- Source search functions take `locale?: Locale` in their query/ctx object and map it to `hl` (`"pt-BR"` / `"en"`) and the query terms (`"atrações turísticas"` / `"tourist attractions"`, `TYPE_TERM` pt/en). `gl` stays `"br"`.
- `buildTools` passes its `locale` to `proposeFrame`.

- [ ] **Step 1: Failing tests:**
  - `currencyOf({inferred:[]}, "en")` → `"USD"`; `currencyOf({inferred:[]})` → `"BRL"`; `currencyOf({ inferred: [], budget: { currency: "eur" } }, "en")` → `"EUR"`.
  - `framePrompt({...fixture, locale: "en"})` has no Portuguese diacritics, and `framePrompt(fixture)` is unchanged (existing snapshot/assertions).
  - `proposeFrame` with a mocked planner and `locale: "en"` → `frame.lang === "en"`, notes in English. With no locale → `frame.lang` is `undefined`.
  - `adjustFrame` on a frame with `lang: "en"` keeps `lang: "en"`; on one without `lang`, the output has no `lang` and Portuguese notes.
  - `TripFrameSchema.parse(fixtureFrame)` (no `lang`) still succeeds.
  - Stays/attractions: the captured SerpApi params for `locale: "en"` have `hl: "en"`, `gl: "br"` and English query terms. Without a locale they are identical to today's.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement** as specified. For pt frames, *omit* `lang` instead of writing `"pt"`, so existing frame fixtures and tests stay byte-equal.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(i18n): trip outline in English`.

### Task 7: Trip build in English

**Files:**
- Modify: `src/lib/trip/schema.ts` (`TripSchema.lang` optional; `PlanSchema`/`CostsSchema`/`EssentialsSchema`/`OverviewSchema` describes → `planSchema(locale)` factory, old exports = pt instances), `src/lib/trip/build.ts` (prompt, progress `detail` texts, errors), `src/lib/trip/meals.ts` (`BREAKFAST_TITLE` and meal item titles/notes → `{pt,en}`), `src/lib/trip/days.ts`, `src/lib/trip/areas.ts`, `src/lib/trip/brief.ts` and other `src/lib/trip/*` that write strings **into** the trip, `src/app/api/trips/route.ts`
- Test: `src/lib/trip/build.test.ts`, `src/lib/trip/meals.test.ts`, `src/app/api/trips/route.test.ts`

**Interfaces — Produces:**
- `buildTrip({ …existing })` derives `const locale = localeOrDefault(frame.lang)`, sets `trip.lang = "en"` only for English (pt trips omit it), and uses that locale for the prompt, schema, meals, sources and `currencyOf`.
- `BREAKFAST_TITLES: Record<Locale, string>` plus `isBreakfastTitle(title: string): boolean` (matches either). Keep `BREAKFAST_TITLE` as the pt value.
- `POST /api/trips` needs no locale input for content. It already passes `frame`; error messages use `localeFromRequest`.

- [ ] **Step 1: Failing tests:**
  - `buildTrip` with a mocked model and an approved frame with `lang: "en"` → `trip.lang === "en"`; the prompt captured by the mock has no Portuguese diacritics; the breakfast item title is `BREAKFAST_TITLES.en`.
  - The same with the existing pt frame fixture → no `lang` on the trip, and the prompt is byte-equal to the current behaviour (existing tests).
  - **Review Focus 3:** `POST /api/trips` with cookie `ta_lang=en` and an approved frame **without** `lang` → the stored trip has no `lang`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(i18n): itinerary built in the outline's language`.

### Task 8: Saved-trip writes use `trip.lang`; render-time text uses the UI locale

**Files:**
- Modify: `src/lib/trip/refine.ts`, `src/lib/trip/swap.ts`, `src/lib/trip/edit.ts`, `src/lib/trip/search-places.ts`, `src/app/api/trips/[id]/{route,refine/route,swap/route,places/route,share/route}.ts`, `src/lib/trip/{insights,dayview,view,zoom,links}.ts`, `src/lib/map/*` (labels), and their callers in `src/components/trip/*`
- Test: `src/lib/trip/refine.test.ts`, `src/lib/trip/swap.test.ts`, `src/lib/trip/insights.test.ts`, `src/lib/trip/dayview.test.ts`

**Interfaces — Produces:**
- `refineTrip`, `suggestSwaps`, `applySwap`, `applyTripEdit` and `searchPlacesForTrip` (whatever `search-places.ts` exports) derive the content locale from `localeOrDefault(trip.lang)` internally, so callers don't pass it. Their errors shown to users take the request locale from the route.
- Render-time helpers gain `locale = "pt"`: `analyzeDay(trip, day, locale)`, `dayHeader(…, locale)` (the badge becomes a key `"daytrip" | "travel" | "free"`, labelled via the dict in the component), `formatDuration(min, locale)`, `mealNote(day, i, locale)`, `legGuidance(walkMin, locale)`, `dayMobilitySummary(day, locale)`. Components pass `useLocale()`.
- `swap.ts` uses `isBreakfastTitle` instead of comparing to `BREAKFAST_TITLE`.

- [ ] **Step 1: Failing tests:**
  - **Review Focus 4:** `refineTrip` on a trip without `lang` and a mock model → the captured prompt equals today's pt prompt. On a trip with `lang: "en"` → no Portuguese diacritics.
  - `suggestSwaps` on an en trip → English prompt. `applySwap` on the breakfast item of an en trip behaves like it does on a pt trip.
  - `formatDuration(90, "en")` → `"1h 30min"` (or whatever the pt format is, translated: assert it equals the chosen English string); `analyzeDay(enTrip, day, "en")` texts contain no Portuguese diacritics; the pt calls are unchanged.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(i18n): saved trips keep their language`.

### Task 9: Sweep and end-to-end check

**Files:** any file still emitting user-facing Portuguese in English mode.

- [ ] **Step 1: Sweep.** Run `grep -rnE "[ãõçáéíóúâêôà]" src --include=*.ts --include=*.tsx | grep -v "\.test\." | grep -v "^\s*//"`. Every remaining hit must be a comment, a pt table entry, a console/log message, or a regex/term matcher that already handles both languages. Fix the rest.
- [ ] **Step 2:** `npm run typecheck`, `npm test`, `npm run lint` → all pass. Record the test count (≥ 664 + new).
- [ ] **Step 3: Manual run.** `npm run dev` with `AUTH_ENABLED=false` in the browser pane. Switch to EN and do a full chat: destination, details, outline proposed, one adjust, approve, then "Build itinerary". Check the trip page, one refine and one swap are all English. Switch to PT and open an old trip: the content is Portuguese, and refine still writes Portuguese. Check that the PT home page and chat look as before.
- [ ] **Step 4: Commit** any sweep fixes as `fix(i18n): remaining Portuguese in English mode`, together with the spec and plan docs (`docs(i18n): English version spec and plan`).
