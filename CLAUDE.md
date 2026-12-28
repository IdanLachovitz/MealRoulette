# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A Hebrew, fully RTL PWA for planning a week of home cooking, with a roulette for picking dishes. React 18 + TypeScript + Vite, local data in IndexedDB (Dexie), optional sync through Supabase. The product spec is `MealRouletteFiles/meal-planner-spec-he-v1.1.md`, and code comments cite its requirement IDs (`FR-5.5`, `FR-7.3`, …). `README.md` is in Hebrew and covers setup, sync, and install-on-phone.

## Commands

```bash
npm run dev                              # Vite dev server (port 5173)
npm test                                 # vitest run — all tests
npx vitest run src/engine/fridge.test.ts # one test file
npx vitest run -t "ranks a fully"        # tests whose name matches
npx tsc -b --noEmit                      # typecheck (npm run build = tsc -b && vite build)
```

There is no linter. Tests run in the `node` environment and only pick up `src/**/*.test.ts`, so there are no component or UI tests. `vite.config.ts` blanks the Supabase settings for tests, so none of them can reach the live backend. A test that touches Dexie must `import 'fake-indexeddb/auto'` before anything that imports `src/db/db.ts` (see `src/services/week.test.ts`).

Without `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` in `.env`, the app runs fully local with no sync and no AI features.

## Deploy

- **The site:** every push to `master` runs `.github/workflows/deploy.yml`, which runs the tests, builds, and publishes to GitHub Pages.
- **Edge functions:** `supabase/functions/*` are Deno functions that proxy Groq (`openai/gpt-oss-20b`) so the API key stays server-side. Deploy them with `npx supabase functions deploy <name> --project-ref dibyvpxckflmemmtyhze`. The project is already linked in `supabase/.temp`.
- **Server schema:** `supabase/schema.sql` is meant to be re-runnable. A new column on an existing table goes in as `alter table … add column if not exists …`, next to the `create table`.

## Architecture

**Local-first writes.** Every synced write goes through `save` / `saveMany` / `remove` in `src/db/repo.ts`. These write the Dexie row and an `outbox` row in one transaction; the UI reads with `useLiveQuery` and never waits on the network. `src/sync/sync.ts` pushes the outbox by upserting whole rows per table (skipping rows the server has newer, and rows of another household), then pulls everything past each table's watermark, and at most every ten minutes compares ids and stamps (`reconcile`) to catch edits that were made offline and arrived late. A row two phones may create on their own (a week plan, its days, an automatic shopping line) gets its id from `stableId` (`src/db/ids.ts`) so they make the same row; empty ones are written with `saveInitial`, which any real edit beats. Nothing syncs on a timer: a sync follows a local change, a realtime message, a reconnect, coming back to the app or online, or a failure (retried with growing waits). Conflicts are last-write-wins on `updated_at`, except that a locally locked cook session always wins. Deletes are soft (`deleted_at`), so filter with `alive()` / `!deleted_at`.

**Adding a field to a synced type** (anything extending `Synced` in `src/types.ts`) needs a matching Postgres column. Rows are pushed whole, so an unknown key makes that table's whole upsert batch fail, and the outbox stops draining for every row. Apply the column to the live DB (`npx supabase db query --remote --yes "alter table …"`) before client code that writes it ships, and check it's there: `covered_dates` sat in `schema.sql` but was never applied, and no planned cook could sync until it was. Make new fields optional so older rows still type-check.

**Local-only data.** `fridgeItems` and the `meta` key/value table (`getMeta` / `setMeta` in `src/db/db.ts`) never sync. `meta` holds the household id, the sync watermark, one-time migration versions, and the last AI fridge suggestion.

**Pure engine.** `src/engine/` is pure logic: the planner and roulette are seeded (`rng.ts`) and deterministic, which is why cooldown and relaxation rules are unit-tested without a browser. The rest covers shopping-list aggregation and unit handling, fridge matching, drag-to-swap on the week screen (`weekSwap.ts`), ingredient classification and aisle guessing (`ingredient-art.ts`), and converting AI output into a library dish (`ai-dish.ts`). `src/services/week.ts` turns engine plans into rows; every undo of a week change takes a `snapshotWeek` before it and calls `undoSince` right after it, which reverts only the rows that change wrote. The days and the automatic shopping lines are derived from the cooks but sync as rows of their own, so `repairWeeks` re-derives them after any sync that brought in plan changes (`onPlanChange` in `sync.ts`). `src/sync/two-phones.test.ts` plays two phones against a fake server; add a case there for anything both can change. The wheel animation only displays a decision that has already been made.

**Library data.** Dishes carry `ingredients` (quantity, unit, aisle, `is_scalable`, and `is_main`, the one or two ingredients the dish is built around). Fridge matching only suggests a dish when one of its `is_main` ingredients is on hand. The starter library is `src/db/seed-data.json`, bundled into the app; `MealRouletteFiles/meal-library-seed.json` is the original source and has drifted from it. `importSeedLibrary` in `src/db/seed.ts` matches by name. When you change the seed's main-ingredient marks, bump `SEED_MAINS_VERSION` so `applySeedMains` re-applies them once to households that already imported the library.

**Dish photos.** Every dish has its own `image_url`: an AI photo, an upload, or the seed's bundled AI photo in `public/dish-photos/`. The starter dishes also have hand-picked, free-licensed real photos in `public/dish-photos-real/`, with their credits in `src/db/real-photos.json`, keyed by seed dish name. Any other dish gets a real photo found online by the `find-dish-photo` edge function (Commons and Openverse, free licenses only, stored as `Dish.real_photo` with its credit; `src/services/dishPhotos.ts`), and a dish's own `real_photo` wins over the bundled one. `HouseholdSettings.photo_source` switches between the two, and any code that shows a dish photo should go through `dishPhotoUrl()` in `src/db/photos.ts`. The CC BY and CC BY-SA licenses require a credit; Settings lists them all under "קרדיטים לתמונות האמיתיות" (not under each photo, which the user didn't want), so a new real photo needs its credit entry too. The roulette's plate is put together on the phone from one cut-out picture per food (`buildPlate` in `src/components/plateFoods.ts`, positions in `src/engine/plateLayout.ts`), so no picture is made per combination. The protein gets half the plate, the carb and the vegetable a quarter each; `foodKind` says how a food fills its section (whole piece, soft food shaped to it, or loose pieces trimmed between pieces). The 28 starter foods' cut-outs are in `public/plate-foods/` (precached, so they work offline), listed by name in `src/db/plate-foods.json`; a new starter component needs its entry and picture there (drawn on bright blue, then `scripts/cut-plate-foods.py`). A food the household added gets its picture from `quickMealPicture` in `src/sync/ai.ts`, shared by every household: one per food name, in the public `combo-photos` storage bucket, named by `comboShareKey` (`src/engine/comboKey.ts`; the function hashes the name the same way, so keep the two in step). Only the function writes there (service role, never overwriting); phones only read. A food with no stored picture comes from `generate-dish-image` with `square: true, share: true`, which stores it: Cloudflare's FLUX.2 klein first, then the same model at deAPI (skipped unless `DEAPI_API_KEY` is set), then NVIDIA's copy of it, never Pollinations. It is drawn on a bright blue background, cut away by how far blue stands above red (not red and green: the background's shadows are teal and stayed behind as a rim). NVIDIA reads only about the first 77 tokens of a prompt, so the plate's prompt is the foods' names, then the short look (`PLATE_LOOK`), then the details.

**Push notifications** (`src/sync/push.ts`): the 18:00 cooking-day reminder and cooking-mode timers. The phone computes what to send (`src/engine/reminders.ts`) and hands it to the `push` edge function, keyed by the phone's push endpoint rather than a household, so it works without sync. pg_cron (in `schema.sql`) wakes the function only when a message is due; its URL and secret come from Vault. Deploy that function with `--no-verify-jwt`. Its secrets are `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `PUSH_CRON_SECRET`, and the public key is also hardcoded in `push.ts`. The service worker's push handler is `public/push-sw.js`, pulled in through `workbox.importScripts`. Why a send failed shows up in `net._http_response`.

**AI features** (`src/sync/ai.ts`) all resolve to `null` on any failure, never throwing, so callers always have a local fallback. `generate-dish` suggests a dish from fridge items; `generate-recipe` expands it to amounts and steps on demand; `generate-dish-image` and `pick-week-dishes` do what their names say. The model leaves Hebrew acronym quotes (מ"ל, ק"ג) unescaped inside JSON, so parse its output defensively (see `fixHebrewAcronyms` in `generate-recipe`).

## Conventions

- **Hebrew grammar:** UI text and AI prompts use **masculine** Hebrew when addressing the user or the app (הוסף, בחר, חושב…), not feminine. A word that agrees with a feminine noun stays feminine (האפליקציה שומרת, המנה נכנסת).
- **Emoji:** in text that has an emoji, the emoji goes at the end ("שמירה במאגר 💾", not "💾 שמירה במאגר").
- **Styling:** styles live in `src/styles/theme.css`, with color tokens on `:root` and dark-mode overrides there; components also use inline `style` a lot. Reuse the existing `Sheet`, `Modal`, `Field`, `Notice` and `EmptyState` from `src/components/ui.tsx`.
- **Phone and desktop:** the base styles are the phone layout. `src/components/device.ts` marks `<html data-device="desktop">` for a wide window (960px and up) with a mouse, and the desktop rules sit at the end of `theme.css` under that attribute; use `useIsDesktop()` only where the markup itself differs (the side menu, the week's dish tiles).
- **Line endings:** many source files use CRLF. When editing with scripts, preserve each file's line endings.
- **Comments:** the codebase explains *why* in fairly long comments; match that density.
