# English version of TravelAgent — design

Date: 2026-12-03
Status: draft, awaiting approval

## Intent

TravelAgent is entirely in Brazilian Portuguese today: the UI, the API's error messages, the AI agent's
conversation, and the trips it generates. The owner wants an English version as well, so English-speaking
invitees can plan a trip from start to finish in English. Portuguese stays the default and must behave
exactly as it does now.

## Decisions (made with the owner)

| Question | Decision |
|---|---|
| How the language is chosen | **Browser + toggle.** A saved choice (cookie) wins; without one, the browser's `Accept-Language` decides (English if it prefers English over Portuguese, otherwise Portuguese). A PT/EN switch saves the choice in a cookie. |
| Does the AI switch too? | **Yes, fully.** In English mode the chat agent talks in English and the generated trip (titles, notes, tips, overview, code-written notes) is English. |
| Existing saved trips | **Kept as written.** The UI around them switches language; their stored text does not. Each new trip records the language it was written in, and refine/swap keep writing in that language. |
| Default currency | **USD in English, BRL in Portuguese**, when the traveler names none. Any currency the traveler names still wins. |
| Prompts | **Full English copies** of every AI prompt, not "Portuguese prompt + reply in English". A test keeps the two languages in step. |
| URLs | **No locale prefix** (my call): no `/en/...` routes. The app is invite-only, so search indexing doesn't matter, and the prefix would mean moving every route under `app/[lang]`. |
| Library | **None** (my call): a small typed dictionary module. `next-intl` and similar add a dependency for features this two-language app doesn't need. |

## Goals

- Every user-visible string in the UI, page titles/metadata, the manifest, `<html lang>`, API error
  messages shown to users, and date/number/currency formatting follows the chosen language.
- The whole AI flow works in English: interview chat, suggested replies, destination suggestions,
  skeleton/frame (planner prompt, adjust, approve), trip build, refine, swap, and the code-generated
  notes/labels that end up in a trip.
- Portuguese output is unchanged: the same prompts, the same strings and the same formatting. The 664
  existing tests pass without edits to their expectations.
- New tests cover language selection, the dictionary, and prompt localization.

## Non-goals

- Translating trips that already exist (no "translate this trip" action).
- More than two languages. Nothing should make a third language hard, but no generic plural/ICU engine.
- Localized URLs or slugs.
- Translating code comments, server logs (`console.*`) or internal error names.
- A per-account language setting in the database (the choice is per device/browser).

## Anti-goals: these would make it a failure even if it technically works

- Any change in what a Portuguese user sees or gets from the AI.
- English mode with Portuguese leaking into the agent's replies or a new trip's text: button names the
  agent quotes, tool-result messages, zod `.describe()` texts, time-of-day labels, meal notes and warnings.
- A refine or swap on an old Portuguese trip, done from the English UI, that mixes English into it.

## How it works

### Locale model (`src/lib/i18n/`)

- `type Locale = "pt" | "en"`, `DEFAULT_LOCALE = "pt"`, `LOCALES`, and a tag map for `Intl` / HTML /
  external APIs: `pt → "pt-BR"`, `en → "en-US"`.
- `LOCALE_COOKIE = "ta_lang"`: one year, `path=/`, `SameSite=Lax`, not httpOnly (the client toggle writes it).
- `pickLocale(cookieValue, acceptLanguage): Locale` is a pure function. A valid cookie wins. Otherwise
  parse `Accept-Language` with q-values and take the highest-ranked of `pt*` / `en*`. With neither, use `pt`.
- Server helpers: `getLocale()` (server components / metadata: `cookies()` + `headers()`) and
  `localeFromRequest(req)` (route handlers: the request's `cookie` and `accept-language` headers).
- Dictionaries: `dict/pt.ts` holds the Portuguese strings (moved out of the components, unchanged), and
  `dict/en.ts` is typed against the same shape, so a missing or extra English key fails `typecheck`.
  Strings with values are plain functions (`(n: number) => string`); no template mini-language.
- Client: a `LocaleProvider` (set in the root layout from `getLocale()`) and `useLocale()` / `useT()`
  hooks. Server components call `getDict(locale)` directly.
- `format.ts`: number, date, currency and rating formatters keyed by locale, replacing the ~22 hard-coded
  `"pt-BR"` uses.

### UI

- `app/layout.tsx`: `<html lang>` from the locale; `metadata` becomes `generateMetadata`; the skip-link text
  is localized. Pages with their own `metadata` titles switch to `generateMetadata` too.
- `app/manifest.ts` reads the locale (description and `lang`). The browser fetches it with cookies, so an
  installed app gets the language that was active at install time.
- A PT/EN toggle in `SiteHeader` (and on the logged-out pages: login, setup and invite, which may not
  render the header). It sets the cookie and calls `router.refresh()`. Switching mid-chat is allowed: the
  next agent turn follows the new language.
- Display labels computed at render time (e.g. `SLOT_LABEL` "Manhã/Morning", topic labels, readiness
  texts, profile rows) follow the **UI** language, because they come from enum keys rather than stored text.

### API

- Route handlers resolve `localeFromRequest(req)` and return localized `error` messages (auth, invites,
  trips, refine, swap, share, places, route, chat, rate limit, `friendlyModelError`).
- `requireApiUser` / `requireApiAdmin` / `tooManyRequests` take the locale (or the request) so their
  messages are localized.

### Content language vs UI language

- **Chat**: the agent's language is the request's locale, so it follows the toggle on its next turn.
- **Frame**: `TripFrameSchema` gets `lang` (optional; missing means `"pt"`). `proposeFrame` sets it from
  the request's locale, and `adjustFrame` keeps the frame's own `lang`: the frame's text (area `why`,
  budget labels, flight note) and its currency are written once, in one language. *(My call.)* If someone
  switches language after the frame exists, the agent's replies switch, but the frame stays in its
  language until it is proposed again (it is re-proposed when destination, origin, group or dates change).
- **Trip**: `TripSchema` gets `lang: z.enum(["pt","en"]).optional()`. `POST /api/trips` stores the
  **frame's** `lang` (the frame is always present: an approved frame is required). Without a frame
  `lang`, it falls back to the request's locale. A missing `lang` (old trips) means `"pt"`. *(My call: a
  Portuguese frame never becomes an "English" trip with Portuguese text in it.)*
- **Every write to a saved trip uses `trip.lang`**, not the UI locale: refine, swap, the add-stop place
  search (`/api/trips/[id]/places`), edits and the SerpApi/Nominatim calls behind them. *(My call.)*
  Matching of stored titles (e.g. `BREAKFAST_TITLE` in `swap.ts`) accepts both languages.
- **Render-time text on a saved trip** that is computed, not stored (`trip/display/insights.ts`, `trip/display/dayview.ts`
  meal notes, day warnings, mobility summaries, `formatDuration`, slot labels) follows the **UI** language,
  like the rest of the screen chrome. *(My call.)* Text stored in the trip JSON (titles, notes, tips,
  overview, meal items written at build time) stays in `trip.lang`.
- Currency default: `resolveCurrency(profile, contentLocale)`. A missing or invalid currency gives BRL for
  `pt` and USD for `en`. Today's rule turns anything non-ISO into BRL; for `pt` that stays the same. On a
  saved trip the content locale is `trip.lang`, and a new trip's currency comes from its frame, as today.

### AI prompts and AI-facing text

Each piece of AI-facing text gets an English version alongside the Portuguese one, selected by the
content locale:

- Chat agent system prompt (`agent/prompt.ts`): `systemPrompt(profile, today, frame, locale = "pt")`.
- Tool descriptions, tool-result messages and input-schema `.describe()` texts (`agent/tools.ts`),
  including `isBuildShortcut` recognising the English button name too.
- Frame planner prompt, adjust/approve messages, frame rules and warnings, frame summary
  (`frame/*`); `profile.ts` topic labels and `chat/readiness.ts` missing-field text.
- Trip build prompt and `PlanSchema` / `CostsSchema` / `EssentialsSchema` `.describe()` texts
  (`trip/build/build.ts`, `trip/schema.ts`); code-written notes stored in trips (`trip/build/meals.ts`,
  `trip/display/insights.ts`, `trip/display/dayview.ts`, `trip/days.ts`, `chat/notes.ts` and similar).
- Refine and swap prompts (`trip/build/refine.ts`, `trip/build/swap.ts`).

**Schemas.** The zod shapes stay identical. Only the descriptions vary, built by a factory
(`planSchema(locale)`) or a describe-map, so stored trips validate the same way in both languages.

**External searches** use the content locale for **language only**: SerpApi `hl` (`pt-BR` / `en`) in
attractions, flights, stays and directions, plus the literal query terms (`"atrações turísticas"` →
`"tourist attractions"`, the `TYPE_TERM` values in `stays.ts`); Nominatim `accept-language` in geocode.
`gl` stays `"br"` in both languages *(my call)*: language is not market, prices already follow the
explicit `currency` parameter, and changing the market would change prices and results for the same
Brazilian traveller just because they switched the UI. Google Maps links (`trip/display/links.ts`) use the UI
locale. Portuguese parameters and terms stay exactly as they are. The attraction-type regex already
accepts English and Portuguese types.

**Parity.** The Portuguese prompt text stays byte-for-byte the same; existing prompt tests are the guard.
The English versions say the same things: same tools, same phases, same honesty rules, same limits.

## Testing

- `pickLocale`: cookie wins; an invalid cookie is ignored; Accept-Language with q-values (`en-US,en;q=0.9`,
  `pt-BR,en;q=0.8`, `fr,en;q=0.5` → en, `fr` → pt, empty → pt).
- Dictionaries: the type check enforces the shape. A runtime test checks no English entry is empty and no
  English string contains Portuguese diacritics (`ãõçáéíóúâêô`).
- Prompt localization: `systemPrompt(..., "en")` names the same tools as the pt version, states English,
  and has no Portuguese diacritics for an ASCII profile; the same for the frame-planner, build, refine and
  swap prompts. `systemPrompt(...)` without a locale equals `systemPrompt(..., "pt")`.
- Content language: refine/swap on a trip without `lang` use Portuguese; a trip built from an English
  frame stores `lang: "en"`, and one built from a Portuguese frame stores `"pt"` even when the request is
  English; `adjustFrame` keeps the frame's `lang`. The currency default is USD/BRL by locale.
- API: one or two route tests showing an English error message when the cookie says `en`.
- `npm run typecheck`, `npm test`, `npm run lint` all pass.

## Constraints

- Next.js 16.3 App Router with no `cacheComponents`. Reading `cookies()`/`headers()` in the root layout
  makes pages dynamic, and they already are because of auth. Follow `node_modules/next/dist/docs/` for
  `generateMetadata`, `cookies()`, `headers()` and the manifest route.
- No new runtime dependencies.
- The trip JSON on disk stays backward compatible (`lang` optional).

## Left to the builder

- File layout inside `src/lib/i18n/` and where each prompt's English copy lives (next to the Portuguese
  one or under a `prompts/` folder), as long as the selection is by a `Locale` argument with `"pt"` as the
  default.
- Dictionary key names and grouping.
- The exact look of the PT/EN toggle (matching `ThemeToggle`).
- English wording: natural, warm, short sentences, mirroring the Portuguese tone. "Montar roteiro" →
  "Build itinerary", "esqueleto" → "trip outline" in UI text (the tool names `proposeFrame` and the rest
  don't change).
