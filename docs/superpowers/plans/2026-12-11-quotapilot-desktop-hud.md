# QuotaPilot Desktop Radar Telemetry HUD Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build QuotaPilot's cross-platform (Windows + macOS) Tauri v2 lightweight system-tray / menu-bar Radar Telemetry HUD (`③ 双环领航舱`) with local-first atomic storage, Rust native parallel Chrome CDP collector, zero-click official Antigravity `statusLine`/`Stop` hook bridge, optional debounced cloud sync to Supabase/Vercel, and unified HUD web viewer.

**Architecture:** Monorepo combining shared TypeScript quota/HUD modules (`src/lib/quota/`, `src/components/hud/`, `extension/parsers/`), extended Next.js/Prisma cloud sync & responsive HUD viewer (`src/app/`), and a new native Tauri v2 desktop package (`desktop/` + `desktop/src-tauri/`) with zero runtime Node.js or Playwright dependency.

**Tech Stack:** Tauri v2 (Rust, `tokio`, `tokio-tungstenite`, `reqwest`, `notify`, `serde`, `chrono`, `tauri-plugin-global-shortcut`, `tauri-plugin-autostart`, `tauri-plugin-single-instance`), Vite + React 19 + Tailwind CSS v4, Next.js 15 App Router, Prisma 6 (SQLite/PostgreSQL compatible), Zod, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-quotapilot-desktop-hud-design.md`

## Global Constraints

- `prisma/schema.prisma` MUST NOT use `enum` or `String[]` (SQLite + Supabase PostgreSQL dual compatibility).
- Pure quota/HUD calculation logic lives in `src/lib/quota/` with Vitest unit tests and zero UI imports.
- Every server read (and desktop `store.rs` read) MUST run due-reset evaluation (`applyDueResets` / `apply_due_resets`) before returning state.
- Cloud routes (except `/unlock`, `/api/auth/*`, `/api/health`, `/api/v1/quota/sync` via `X-API-Key`) stay protected by `APP_PASSCODE`; zero server secrets exposed to client bundles; mobile touch controls `>= 40px`.
- Compliance boundary: NEVER spoof Antigravity private OAuth credentials, probe undocumented local RPCs/memory, or touch OS keyring `gemini:antigravity`. Only use official `agy usage --json`, official `agy` CLI `statusLine`, official `Stop` hook, and real user-logged-in Chrome/Edge profiles.
- Privacy: NEVER commit real user emails or `.env` secrets; use anonymized placeholders (`alpha@gmail.com`, `dev@gmail.com`, `studio@gmail.com`).
- Root `tsconfig.json` MUST exclude `"desktop"` so Next.js/root `tsc --noEmit` never trips over Tauri imports.
- Zero Node.js or Playwright runtime dependency in the packaged desktop `.exe`/`.msi`/`.dmg`.

## Review Focus

- Empty or corrupt desktop `state.json` triggering `snapshot_sync` (`pruneMissingAccounts: true` with `accounts: []`) MUST be rejected by `POST /api/v1/quota/sync` unless `confirmEmptyPrune: true` is explicitly set (pinned in Task 2 & Task 8).
- Truncated/corrupt local `state.json` MUST NOT crash desktop startup; `store.rs` must back it up to `state.json.corrupt.<timestamp>` and boot clean empty state (pinned in Task 5).
- Installing/uninstalling Antigravity hooks in `agy_bridge.rs` MUST refuse silent overwrite of an existing foreign `statusLine.command` and preserve all other keys in `settings.json` / `hooks.json` across install + uninstall (pinned in Task 7).
- Google auth expiry or CAPTCHA on one source page MUST set `syncStatus: "needs_login"` while preserving last known synced pools on that account (pinned in Task 6).
- `parseDateAndDay(null | "")` throwing `TypeError` (existing bug in `extension/parsers/common.js:214-242`), `"0"` AI Credits misparsed as missing, and `computeAccountRingMetrics` returning `NaN` on empty or 5h-only accounts MUST be covered by explicit unit tests (pinned in Task 1).

---

## File Structure Map

```text
quota-pilot/
├── prisma/schema.prisma                              # Add Account.billingProvider String?
├── package.json                                      # Add build:parsers & generate:icons scripts
├── tsconfig.json                                     # Exclude "desktop"
├── README.md / .env.example                          # Document billingProvider & desktop commands
├── extension/parsers/
│   ├── common.js                                     # Fix parseDateAndDay guard; detect one.google.com/ai/credits
│   ├── google-ai-credits.js                          # New parser for https://one.google.com/ai/credits
│   ├── google-one.js                                 # Extract account.billingProvider
│   └── index.js / index.d.ts                         # Export google_ai_credits source & types
├── scripts/
│   ├── build-parser-bundle.mjs                       # Emit dependency-free desktop/src-tauri/resources/parsers-bundle.js
│   └── generate-desktop-icons.mjs                    # Generate PNG/ICO desktop & tray icons
├── src/
│   ├── types/quota.ts                                # AccountDto.billingProvider; CollectorConfig.concurrency/hotkey
│   ├── lib/validators.ts                             # syncSnapshotSchema + billingProvider fields
│   ├── lib/quota/
│   │   ├── pace.ts                                   # Include ai_credits in POOL_DISPLAY_PRIORITY
│   │   ├── mapper.ts                                 # Map billingProvider
│   │   ├── hud-metrics.ts                            # Dual-ring outer/inner/bottleneck + Credits priority merge
│   │   └── sync-service.ts                           # applySnapshotSyncToDatabase + billingProvider persistence
│   ├── app/api/v1/quota/sync/route.ts                # Add GET pull & POST mode:"snapshot_sync"
│   ├── components/hud/                               # Shared Radar Telemetry HUD UI (desktop + web)
│   │   ├── types.ts, pilot-logo.tsx, dual-ring-gauge.tsx, telemetry-bar.tsx,
│   │   │   telemetry-detail-bar.tsx, pilot-ribbon.tsx, hud-account-row.tsx,
│   │   │   hud-settings-drawer.tsx, radar-telemetry-hud.tsx, web-hud-shell.tsx
│   └── app/page.tsx & globals.css                    # Replace DashboardShell with responsive WebHudShell
├── desktop/                                          # New Tauri v2 app (Vite + React 19 + Tailwind v4)
│   ├── package.json, vite.config.ts, tsconfig.json, index.html
│   ├── src/main.tsx, styles.css, tauri-bridge.ts, App.tsx
│   └── src-tauri/
│       ├── Cargo.toml, build.rs, tauri.conf.json, capabilities/default.json
│       ├── resources/parsers-bundle.js               # Generated IIFE parser bundle
│       └── src/
│           ├── main.rs                               # Fast-path --report-agy-statusline / --report-agy-stop or GUI boot
│           ├── lib.rs, models.rs, store.rs, tray.rs, window.rs,
│           │   cdp_collector.rs, agy_bridge.rs, cloud_sync.rs
└── .github/workflows/desktop-release.yml             # Cross-platform Windows (.msi/.exe) + macOS (.dmg) release CI
```

---

### Task 1: Shared HUD Metrics, `google-ai-credits` Parser, `billingProvider` Fix & IIFE Parser Bundle

**Files:**
- Create: `src/lib/quota/hud-metrics.ts`, `src/lib/quota/__tests__/hud-metrics.test.ts`, `extension/parsers/google-ai-credits.js`, `scripts/build-parser-bundle.mjs`
- Modify: `extension/parsers/common.js:41-63,213-243`, `extension/parsers/google-one.js:48-131`, `extension/parsers/index.js`, `extension/parsers/index.d.ts`, `src/lib/quota/pace.ts:172-182`, `src/lib/extension/__tests__/parsers.test.ts`, `package.json`

**Interfaces:**
- Consumes: `AccountDto`, `QuotaPoolDto` (`src/types/quota.ts`), `computePaceInfo`, `resolvePoolPercentage` (`src/lib/quota/pace.ts`).
- Produces:
  - `AccountRingMetrics` & `computeAccountRingMetrics(account: AccountDto, now?: Date): AccountRingMetrics`
  - `resolveAccountCreditsPool(pools: QuotaPoolDto[]): QuotaPoolDto | null`
  - `resolveAccountCloudPool(pools: QuotaPoolDto[]): QuotaPoolDto | null`
  - `parseGoogleAiCreditsSnapshot(snapshot: PageSnapshot, now?: Date)`
  - `desktop/src-tauri/resources/parsers-bundle.js` exposing `globalThis.__QP_PARSERS__ = { parsePageSnapshot, detectSourceFromUrl, extractDetectedEmail, normalizeAccountKey }`

- [ ] **Step 1: Write failing Vitest tests for `hud-metrics.ts` and `parsers` edge cases**
  - Create `src/lib/quota/__tests__/hud-metrics.test.ts` testing:
    - `computeAccountRingMetrics` returns `{ outerWeeklyPct: 100, innerShortPct: 100, bottleneckPct: 100, severity: "healthy", hasLiveData: false }` when an account has zero pools (never `NaN`).
    - Falls back `outerWeeklyPct` to 5h minimum when only 5h pools exist, and `innerShortPct` to `outerWeeklyPct` when only 7d pools exist.
    - Computes exact `outerWeeklyPct = min(7d api pools)`, `innerShortPct = min(5h api pools)`, `bottleneckPct = min(outer, inner)`, marks `severity: "warning"` when bottleneck `< 35` or any core pool expires soon, and `severity: "danger"` when bottleneck `<= 15`.
    - `resolveAccountCreditsPool` prioritizes `ai_credits` (`lastUpdatedBy: "api"`) → `ag_ai_credits` → `flow_credits` (`api` before `manual`).
  - Append tests to `src/lib/extension/__tests__/parsers.test.ts`:
    - `parseDateAndDay("")` and `parseDateAndDay(null as unknown as string)` return `{ iso: null, dayOfMonth: null }` without throwing.
    - `detectSourceFromUrl("https://one.google.com/ai/credits")` returns `"google_ai_credits"`, while `"https://one.google.com/settings?expand=upgrade"` returns `"google_one"`.
    - `parsePageSnapshot` on `https://one.google.com/ai/credits` extracts `poolKey: "ai_credits"`, `remainingValue: 1000` from `"1,000 Available credits"`, and extracts `remainingValue: 0` cleanly from `"0 AI credits"` / `"剩余积分 0"`.
    - `parseGoogleOneSnapshot` extracts `account.billingProvider: "Jio"` from `"当前状态\nGoogle AI Pro\n由 Jio 提供"` and `"Apple App Store"` from `"Managed through Apple"`.

- [ ] **Step 2: Run the new tests to confirm failure**
  - Run: `pnpm test src/lib/quota/__tests__/hud-metrics.test.ts src/lib/extension/__tests__/parsers.test.ts`
  - Expected: FAIL (`hud-metrics.ts` missing, `google_ai_credits` unmatched, `billingProvider` absent, `parseDateAndDay("")` throws).

- [ ] **Step 3: Implement `hud-metrics.ts`, `google-ai-credits.js`, parser fixes, and `pace.ts` priority update**
  - Update `extension/parsers/common.js`:
    - In `detectSourceFromUrl`, check `host === "one.google.com" && path.startsWith("/ai/credits")` BEFORE `host === "one.google.com"` and return `"google_ai_credits"`.
    - Fix `parseDateAndDay`: immediately return `{ iso: null, dayOfMonth: null }` when `typeof text !== "string" || !text.trim()`.
  - Create `extension/parsers/google-ai-credits.js`: export `parseGoogleAiCreditsSnapshot(snapshot, now)` targeting `one.google.com/ai/credits` bilingual labels (`Available credits`, `Remaining credits`, `AI credits`, `剩余积分`, `可用积分`), explicitly treating `0` as a valid number (`remainingValue !== null`), emitting `poolKey: "ai_credits"`, `category: "credits"`, `layer: "core"`, `name: "AI Credits"`, `mode: "numeric"`, `unit: "Credits"`, `resetType: "monthly_day"`.
  - Update `extension/parsers/google-one.js`: extract `billingProvider` (`"Jio"` from `由\s*([^\s提供]+)\s*提供` / `provided by (\S+)`, `"Apple App Store"`, `"Google Play"`, fallback `"运营商代付"`) and attach `account.billingProvider`.
  - Update `extension/parsers/index.js` & `index.d.ts`: register `google_ai_credits` in `SOURCE_META` (`priority: 1`, `defaultEnabled: true`), lower `google_flow` to `defaultEnabled: false, priority: 2`, and route `"google_ai_credits"` in `parsePageSnapshot`.
  - Update `src/lib/quota/pace.ts`: put `"ai_credits"` ahead of `"flow_credits"` in `POOL_DISPLAY_PRIORITY`.
  - Implement `src/lib/quota/hud-metrics.ts` with pure functions `resolveAccountCreditsPool`, `resolveAccountCloudPool`, and `computeAccountRingMetrics`.

- [ ] **Step 4: Add `scripts/build-parser-bundle.mjs` and package script**
  - Install `esbuild` if not resolvable (`node -e "require.resolve('esbuild')"` — Next/tsx may already bundle it; check first and install `-D esbuild` if missing).
  - Create `scripts/build-parser-bundle.mjs` bundling `extension/parsers/index.js` into an IIFE (`globalName: "__QP_PARSERS__"`, `format: "iife"`, `target: "es2020"`, `minify: true`) written to `desktop/src-tauri/resources/parsers-bundle.js`.
  - Add `"build:parsers": "node scripts/build-parser-bundle.mjs"` to `package.json`.

- [ ] **Step 5: Run tests + bundle smoke check and commit**
  - Run: `pnpm build:parsers; pnpm test; pnpm exec tsc --noEmit`
  - Also run Node smoke eval verifying `globalThis.__QP_PARSERS__.parsePageSnapshot({ url: "https://one.google.com/ai/credits", bodyText: "Available AI credits: 420" }).pools[0].remainingValue === 420`.
  - Expected: All tests pass, bundle emits cleanly, 0 TS errors.
  - Commit: `feat(quota): add dual-ring HUD metrics, AI Credits parser, billingProvider, and IIFE parser bundle`

---

### Task 2: Prisma `billingProvider`, Validators & Extended Cloud Sync API (`GET` + `POST snapshot_sync`)

**Files:**
- Modify: `prisma/schema.prisma`, `src/types/quota.ts`, `src/lib/quota/mapper.ts`, `src/lib/validators.ts`, `src/lib/quota/sync-service.ts`, `src/app/api/v1/quota/sync/route.ts`, `src/lib/quota/__tests__/sync-validators.test.ts`, `src/lib/quota/__tests__/mapper.test.ts`, `README.md`, `.env.example`
- Create: `src/lib/quota/__tests__/snapshot-sync.test.ts`

**Interfaces:**
- Consumes: `PrismaClient`, `applyDueResets`, `loadDashboardData`, `verifySyncApiKey`.
- Produces:
  - `Account.billingProvider` (`String?` in Prisma / `string | null` in `AccountDto`)
  - `syncSnapshotSchema` & `SyncSnapshotInput` in `src/lib/validators.ts`
  - `applySnapshotSyncToDatabase(input: SyncSnapshotInput, options?: { db?: PrismaClient; now?: Date; timeZone?: string }): Promise<{ syncedAccounts: number; deletedAccounts: number; prunedPools: number }>`
  - `GET /api/v1/quota/sync` (`X-API-Key` protected, returns `{ ok: true, serverTime, settings, accounts }`)
  - `POST /api/v1/quota/sync` branching on `mode === "snapshot_sync"`

- [ ] **Step 1: Write failing tests for validators, mapper `billingProvider`, and `snapshot_sync`**
  - Update `src/lib/quota/__tests__/sync-validators.test.ts`:
    - Test `syncQuotaBatchSchema` accepts `account.billingProvider`.
    - Test `syncSnapshotSchema` validates `{ mode: "snapshot_sync", pruneMissingPools: true, pruneMissingAccounts: true, confirmEmptyPrune: false, accounts: [...] }` and rejects invalid UUID / negative `monthlyCost`.
  - Update `src/lib/quota/__tests__/mapper.test.ts`: assert `mapAccountToDto` preserves `billingProvider`.
  - Create `src/lib/quota/__tests__/snapshot-sync.test.ts` (using lightweight in-memory/mocked Prisma `tx` object matching `db.$transaction` signature):
    - Assert `applySnapshotSyncToDatabase` throws validation error (`EMPTY_PRUNE_REJECTED`) when `pruneMissingAccounts: true`, `accounts: []`, and `confirmEmptyPrune` is false/omitted.
    - Assert `applySnapshotSyncToDatabase` updates existing account `name`, `colorTag`, `sortOrder`, `billingProvider`, deletes removed placeholder pools when `pruneMissingPools: true`, and deletes accounts absent from `accounts` when `pruneMissingAccounts: true` and `accounts.length > 0`.

- [ ] **Step 2: Run tests to verify failure**
  - Run: `pnpm test src/lib/quota/__tests__/sync-validators.test.ts src/lib/quota/__tests__/mapper.test.ts src/lib/quota/__tests__/snapshot-sync.test.ts`
  - Expected: FAIL (`syncSnapshotSchema`, `applySnapshotSyncToDatabase`, `billingProvider` not defined).

- [ ] **Step 3: Update `prisma/schema.prisma`, types, mapper, validators, `sync-service.ts`, and `route.ts`**
  - Add `billingProvider String?` (no `enum`, no `String[]`) to `Account` in `prisma/schema.prisma`, update `src/types/quota.ts` (`AccountDto.billingProvider`), and `src/lib/quota/mapper.ts`.
  - Add `billingProvider` to `syncQuotaBatchSchema.account` and create `syncSnapshotSchema` in `src/lib/validators.ts`.
  - Implement `applySnapshotSyncToDatabase` in `src/lib/quota/sync-service.ts` and propagate `billingProvider` in `applyBatchSyncToDatabase`.
  - Update `src/app/api/v1/quota/sync/route.ts`:
    - Add `GET` handler: verify `SYNC_API_KEY` + `X-API-Key`, call `loadDashboardData()`, return `200` JSON `{ ok: true, serverTime, settings, accounts }`.
    - In `POST` handler: branch `body?.mode === "snapshot_sync"` before `batch`/`single`, reject `pruneMissingAccounts && accounts.length === 0 && !confirmEmptyPrune` with `400`, invoke `applySnapshotSyncToDatabase`.
  - Sync Schema notes in `.env.example` / `README.md` if applicable per `AGENTS.md`.

- [ ] **Step 4: Generate Prisma client, push DB if `DATABASE_URL` points locally/accessible, run tests & check types**
  - Run: `pnpm prisma generate; pnpm test; pnpm exec tsc --noEmit`
  - If `.env` has active DB credentials and user wants live schema pushed during verification, check `pnpm prisma db push --skip-generate` cleanly (or document in milestone verification; avoid breaking if offline — check exit code cleanly).
  - Expected: All Vitest suites pass, `tsc --noEmit` 0 errors.
  - Commit: `feat(sync): add billingProvider field, GET cloud pull, and snapshot_sync endpoint`

---

### Task 3: Shared Radar Telemetry HUD Component Library (`src/components/hud/`)

**Files:**
- Create: `src/components/hud/types.ts`, `src/components/hud/pilot-logo.tsx`, `src/components/hud/dual-ring-gauge.tsx`, `src/components/hud/telemetry-bar.tsx`, `src/components/hud/telemetry-detail-bar.tsx`, `src/components/hud/pilot-ribbon.tsx`, `src/components/hud/hud-account-row.tsx`, `src/components/hud/hud-settings-drawer.tsx`, `src/components/hud/radar-telemetry-hud.tsx`, `src/components/hud/__tests__/hud-helpers.test.ts`

**Interfaces:**
- Consumes: `AccountDto`, `QuotaPoolDto`, `RecommendationItem`, `AlertItem`, `AppSettingDto` (`src/types/quota.ts`), `computePaceInfo`, `comparePoolDisplayOrder`, `computeAccountRingMetrics`, `resolveAccountCreditsPool`, `resolveAccountCloudPool`.
- Produces:
  - `HudHostAdapter`, `HudFilterMode` (`"all" | "gemini" | "agy" | "benefits"`), `HudThemeMode` (`"dark" | "light" | "system"`), `DesktopBridgeStatus` (`src/components/hud/types.ts`)
  - `<RadarTelemetryHud data={...} adapter={...} ... />` (`src/components/hud/radar-telemetry-hud.tsx`)

- [ ] **Step 1: Write failing unit tests for HUD helper functions**
  - Create `src/components/hud/__tests__/hud-helpers.test.ts` testing:
    - `filterAccountPoolsForHudTab(pools, "all" | "gemini" | "agy")` shows only enabled core/real pools matching each tab (empty `[]` for accounts with zero pools in that filter).
    - `formatBillingSummary(account, now)` returns `"代付 · Jio"` when `account.billingProvider === "Jio"` and `monthlyCost === null`, returns `"5d 续费 · $99.99"` when `billingDay` is 5 days away with cost `$99.99`, and flags `urgent: true` when `<= 7` days.
    - `pickPilotCallouts(recommendations)` caps output at max 2 pills (preferring Gemini Web & Antigravity).

- [ ] **Step 2: Run test to verify failure**
  - Run: `pnpm test src/components/hud/__tests__/hud-helpers.test.ts`
  - Expected: FAIL (`src/components/hud/types.ts` / helper module missing).

- [ ] **Step 3: Implement `src/components/hud/` visual components faithful to Design ③**
  - Zero `@tauri-apps/*` or `next/*` imports inside `src/components/hud/` core files so Vite and Next.js both bundle them cleanly!
  - Implement:
    - `types.ts`: `HudHostAdapter`, `HudFilterMode`, helper exports (`filterAccountPoolsForHudTab`, `formatBillingSummary`, `pickPilotCallouts`).
    - `pilot-logo.tsx`: custom Horizon/Radar Pilot inline SVG emblem.
    - `dual-ring-gauge.tsx`: `48×48px` SVG concentric rings (`outerWeeklyPct` green/amber/rose, `innerShortPct` cyan `#06B6D4`, bold center `bottleneckPct%` `tabular-nums`, `min-[12px]` legible scale).
    - `telemetry-bar.tsx`: clickable `6px` slim bar with red overburn band (`pct < expected - 15`), `2px` Pace Tick, exact `%`, and compact `↻countdown` (strictly `>= 40px` touch target on mobile / `min-h-[30px]` desktop).
    - `telemetry-detail-bar.tsx`: inline expandable Pace Tick readout (`剩余 XX% · 按当前剩余时间参考应剩 YY% · 状态判定`) + lightweight status/percentage/credits calibration & reset adjustment controls + account rename/delete actions.
    - `pilot-ribbon.tsx`: top `2px` cyan edge + `42px` header with logo, `领航建议`, up to 2 clickable copy-email pills, and `↻` / `+` / `Pin` (desktop only) / `⚙` buttons; includes compact collapsible risk alert chip if `alerts.length > 0`.
    - `hud-account-row.tsx`: DualRingGauge + identity/copy-email/tier/sync-badge/`需重登` button + filtered telemetry bars + stacked right `AI Credits` / `Cloud` / `Billing` column (or 3-card grid when `filter === "benefits"`).
    - `hud-settings-drawer.tsx`: inline overlay inside the HUD for theme (`暗夜驾驶舱` / `极简浅色` / `跟随系统`), hotkey input & autostart toggle (desktop), auto-refresh interval & concurrency & Cloud Billing toggle (desktop), AGY Hook 1-click install/uninstall + bind account selector, Cloud Sync URL & API Key + `"立即推云端"` / `"从云端拉取"`, `"清理历史手动预设池"`, and JSON backup import/export + lock (web).
    - `radar-telemetry-hud.tsx`: assembles Ribbon + Filter Bar (`[ 总览 | Gemini | Antigravity | 权益账单 ]` + `外环7d · 内环5h`) + scrollable/compact account rows + inline `TelemetryDetailBar` + toast banner + `28px` footer rail (`AGY Hook` status / 1-click enable / 1-click bind + cloud sync status + shortcut badge), supporting both Dark (`#0D1119`) and Light (`#F6F8FB`) CSS vars cleanly.

- [ ] **Step 4: Run tests & TypeScript check and commit**
  - Run: `pnpm test; pnpm exec tsc --noEmit`
  - Expected: All Vitest tests pass, 0 TS errors.
  - Commit: `feat(hud): implement shared Radar Telemetry HUD component suite`

---

### Task 4: Cloud Web Viewer Upgrade (`src/app/page.tsx`) & Root TypeScript Exclusion

**Files:**
- Create: `src/components/hud/web-hud-shell.tsx`
- Modify: `src/app/page.tsx`, `src/app/globals.css`, `tsconfig.json`

**Interfaces:**
- Consumes: `DashboardData` (`loadDashboardData()`), `<RadarTelemetryHud />` (`src/components/hud/radar-telemetry-hud.tsx`), existing Next.js REST APIs (`/api/dashboard`, `/api/pools/[id]`, `/api/accounts/[id]`, `/api/backup/*`, `/api/auth/logout`).
- Produces: `<WebHudShell initialData={DashboardData} />` rendered by `src/app/page.tsx`.

- [ ] **Step 1: Add `"desktop"` to `tsconfig.json` `exclude` and HUD theme variables to `src/app/globals.css`**
  - Ensure `tsconfig.json` has `"exclude": ["node_modules", "desktop"]`.
  - Add `--qp-*` CSS variable blocks matching `#0D1119` Dark Cockpit and `#F6F8FB` Light Cockpit inside `src/app/globals.css`.

- [ ] **Step 2: Create `src/components/hud/web-hud-shell.tsx` and update `src/app/page.tsx`**
  - Wrap `<RadarTelemetryHud />` in a responsive centered container (`max-w-[540px]` desktop web, full width on mobile `>= 40px` interactive targets) wired to Next.js fetch APIs (`PATCH /api/pools/[id]`, `PATCH /api/accounts/[id]`, `DELETE /api/accounts/[id]`, `PATCH /api/accounts/[id]` cleanup/backup, `/api/auth/logout`, `next-themes` toggle, and periodic 30s `/api/pools/auto-reset` sync).
  - Replace `DashboardShell` import in `src/app/page.tsx` with `WebHudShell` (keeping `/unlock` auth flow, `/api/v1/quota/sync`, and all CRUD/backup API routes untouched and verified).

- [ ] **Step 3: Verify tests, types, and Next.js production build**
  - Run: `pnpm test; pnpm exec tsc --noEmit; pnpm build`
  - Expected: All Vitest tests pass, 0 TS errors, `next build` exits 0 without `@vercel/nft` errors.
  - Commit: `feat(web): adopt responsive RadarTelemetryHud on web/mobile viewer`

---

### Task 5: Tauri v2 Desktop Scaffold, Tray / Menu Bar, Floating Popover & Local Atomic Store

**Files:**
- Create: `scripts/generate-desktop-icons.mjs`, `desktop/package.json`, `desktop/tsconfig.json`, `desktop/vite.config.ts`, `desktop/index.html`, `desktop/src/main.tsx`, `desktop/src/styles.css`, `desktop/src/tauri-bridge.ts`, `desktop/src/App.tsx`, `desktop/src-tauri/Cargo.toml`, `desktop/src-tauri/build.rs`, `desktop/src-tauri/tauri.conf.json`, `desktop/src-tauri/capabilities/default.json`, `desktop/src-tauri/src/main.rs`, `desktop/src-tauri/src/lib.rs`, `desktop/src-tauri/src/models.rs`, `desktop/src-tauri/src/store.rs`, `desktop/src-tauri/src/tray.rs`, `desktop/src-tauri/src/window.rs`
- Modify: `package.json` (add `"generate:icons"`)

**Interfaces:**
- Produces:
  - Rust types (`desktop/src-tauri/src/models.rs`, all `#[serde(rename_all = "camelCase")]`): `LocalState`, `LocalConfig`, `LocalAccount`, `LocalPool`, `AgyInboxPayload`, `HudBridgeSnapshot`.
  - Store module (`store.rs`): `resolve_data_dir()` (honoring `QUOTAPILOT_DATA_DIR` env override for isolated testing), `AppStore::load_from_dir(dir)`, `apply_due_resets(&mut state, now)`, `save_atomic()`, `cleanup_manual_pools()`, `upsert_account_from_batch(...)`, `update_pool_calibration(...)`.
  - Tauri IPC commands (`lib.rs`): `get_hud_snapshot`, `update_desktop_config`, `update_pool_manual`, `rename_account`, `delete_account`, `reorder_accounts`, `cleanup_manual_pools`, `dismiss_alert`, `set_window_pinned`, `export_backup_json`, `import_backup_json`, `hide_popover`.

- [ ] **Step 1: Generate crisp Horizon-Radar PNG & ICO icons (`scripts/generate-desktop-icons.mjs`)**
  - Write a zero-dependency Node script generating valid RGBA PNGs (`desktop/src-tauri/icons/icon.png`, `128x128.png`, `32x32.png`, `tray-template.png`) and multi-size Windows `icon.ico` using the custom Horizon-Radar arc + needle motif. Run it and verify files exist.

- [ ] **Step 2: Scaffold Vite + React desktop frontend (`desktop/`)**
  - Create `desktop/package.json` (`react`, `react-dom`, `lucide-react`, `@tauri-apps/api`, `@tauri-apps/plugin-global-shortcut`, `@tauri-apps/plugin-autostart`, `@tauri-apps/cli`, `vite`, `@vitejs/plugin-react`, `@tailwindcss/vite`), `desktop/vite.config.ts` (aliasing `@/` to `../src/` so `src/components/hud` & `src/lib/quota` compile seamlessly!), `desktop/tsconfig.json`, `desktop/index.html`, `desktop/src/main.tsx`, `desktop/src/styles.css`, `desktop/src/tauri-bridge.ts`, and `desktop/src/App.tsx` rendering `<RadarTelemetryHud />` and dynamically calling Tauri window resize (`360–540px` height based on visible content / drawer open state).

- [ ] **Step 3: Write failing Rust unit tests in `desktop/src-tauri/src/store.rs`**
  - Include `#[cfg(test)] mod tests` verifying:
    - `test_load_corrupt_state_backs_up_and_recovers`: corrupt JSON in `state.json` creates `state.json.corrupt.*` and returns empty valid `LocalState`.
    - `test_apply_due_resets_rolls_over_expired_rolling_and_monthly_pools`: expired `rolling_cooldown` pool resets to `percentage: 100, status: "full", next_reset_at: None, last_updated_by: "auto_reset"`; expired `monthly_day` resets `remaining_value = total_value` and advances `next_reset_at`.
    - `test_cleanup_manual_pools_preserves_api_and_auto_reset`: deletes only `lastUpdatedBy == "manual"`, preserves `"api"` and `"auto_reset"`.
    - `test_atomic_save_roundtrip`: `save_atomic()` writes without leaving `.tmp` files and reloads identically.

- [ ] **Step 4: Scaffold `desktop/src-tauri/` Cargo + Rust core (`models.rs`, `store.rs`, `tray.rs`, `window.rs`, `lib.rs`, `main.rs`) & implement tests**
  - Configure `tauri.conf.json` (`width: 500`, `height: 415`, `decorations: false`, `transparent: false`, `visible: false`, `skipTaskbar: true`, `alwaysOnTop: true`, `bundle.resources: ["resources/parsers-bundle.js"]`, `identifier: "app.quotapilot.desktop"`, `productName: "QuotaPilot"`).
  - Add `tray.rs` (`TrayIconBuilder`, Windows tray click toggle + context menu, `#[cfg(target_os = "macos")]` `ActivationPolicy::Accessory` + optional tray title `QP <pct>%`) and `window.rs` (anchored positioning near tray / top-right menu bar within monitor work-area bounds, blur-to-hide unless `pinned`, global shortcut `Alt+Q` / `Option+Q` via `tauri-plugin-global-shortcut`, autostart via `tauri-plugin-autostart`).
  - Handle Windows single-instance (`tauri-plugin-single-instance`) bringing the popover up if re-launched.

- [ ] **Step 5: Install `desktop` dependencies & run Vite + Rust unit tests**
  - Run: `pnpm --dir desktop install; pnpm --dir desktop build; cargo test --manifest-path desktop/src-tauri/Cargo.toml`
  - Expected: Vite builds `desktop/dist` cleanly; all `store.rs` Cargo tests pass.
  - Commit: `feat(desktop): scaffold Tauri v2 tray popover, atomic store, and HUD host`

---

### Task 6: Rust Native Chrome CDP Parallel Collector (`cdp_collector.rs`)

**Files:**
- Create: `desktop/src-tauri/src/cdp_collector.rs`
- Modify: `desktop/src-tauri/Cargo.toml`, `desktop/src-tauri/src/lib.rs`, `desktop/src-tauri/src/store.rs`

**Interfaces:**
- Consumes: `AppStore` (`store.rs`), `desktop/src-tauri/resources/parsers-bundle.js`, `window.rs`/Tauri `AppHandle` (`state-updated` event emit).
- Produces:
  - `detect_local_chrome(custom_path: Option<&str>) -> Option<PathBuf>`
  - `BlockedUrlRules` (`BLOCKED_URL_PATTERNS` blocking `*.png`, `*.jpg`, `*.woff2`, media & telemetry)
  - `parse_cdp_result_and_merge(store, account_id, results)`
  - Tauri commands: `connect_google_account`, `relogin_google_account`, `refresh_accounts(account_id: Option<String>)`, `cancel_collector`, `get_collector_runtime_state`
  - Background scheduler task honoring `config.auto_refresh_enabled` & `config.interval_minutes` (`60` default).

- [ ] **Step 1: Write failing Rust unit tests in `cdp_collector.rs`**
  - `test_blocked_url_patterns_keep_html_js_and_block_images_fonts`: verifies media/image/font extensions are blocked while HTML/CSS/XHR endpoints are not.
  - `test_auth_wall_sets_needs_login_and_preserves_existing_pools`: when CDP returns `blocked: true, blockReason: "needs_login"`, existing synced pools stay intact and `account.sync_status` becomes `"needs_login"`.
  - `test_zero_extracted_fields_fails_honestly`: empty `pools` and empty `account` metadata never mark `sync_status: "synced"`.
  - `test_merge_preserves_custom_name_and_color_tag`: merging fresh CDP pools keeps user-edited `name` and `color_tag`, deduplicates by `accountKey` (`email`).

- [ ] **Step 2: Run Cargo tests to confirm failure**
  - Run: `cargo test --manifest-path desktop/src-tauri/Cargo.toml cdp_collector`
  - Expected: FAIL (`cdp_collector` module / functions not found).

- [ ] **Step 3: Implement `desktop/src-tauri/src/cdp_collector.rs` & wire Tauri commands + background timer**
  - Chrome/Edge executable detection for Windows & macOS + `CHROME_EXECUTABLE_PATH`.
  - Free localhost port binding + spawn visible Chrome (`--user-data-dir`, `--remote-debugging-port`) for `connect` / `relogin` directly to `https://gemini.google.com/usage`, polling 1/s via `tokio-tungstenite` CDP WebSocket until logged in (or window closed), then sweeping remaining sources and closing cleanly.
  - Headless parallel refresh (`tokio::sync::Semaphore` with permits `config.max_concurrency.clamp(1, 5)`, default `3`), `--headless=new --mute-audio --disable-gpu`, `Network.enable` + `Network.setBlockedURLs`, evaluating `include_str!("../resources/parsers-bundle.js")` + `window.__QP_PARSERS__.parsePageSnapshot(...)` across `gemini.google.com/usage`, `one.google.com/ai/credits`, `one.google.com/settings?expand=upgrade` (and optional `console.cloud.google.com/billing`), 8s per-page wait & 25s per-account timeout.
  - `bootstrap_unmapped_profiles()` scanning `profiles/<uuid>` when `state.json` is empty and no cloud pull was done.
  - Emit `"qp://state-updated"` Tauri event + trigger tray title refresh + notify `cloud_sync` debounce channel.

- [ ] **Step 4: Run Cargo tests and verify compilation**
  - Run: `cargo test --manifest-path desktop/src-tauri/Cargo.toml`
  - Expected: All tests pass, zero warnings.
  - Commit: `feat(desktop): add Rust native parallel Chrome CDP collector`

---

### Task 7: Antigravity Zero-Click Official Bridge (`agy_bridge.rs`) & Fast-Path CLI Sub-Modes

**Files:**
- Create: `desktop/src-tauri/src/agy_bridge.rs`
- Modify: `desktop/src-tauri/src/main.rs`, `desktop/src-tauri/src/lib.rs`

**Interfaces:**
- Consumes: `AppStore` (`store.rs`), OS `~/.gemini/antigravity-cli/settings.json` & `~/.gemini/config/hooks.json`, `%LOCALAPPDATA%/QuotaPilot/agy-inbox.json` (macOS `~/Library/Application Support/QuotaPilot/agy-inbox.json`), official `agy usage --json`.
- Produces:
  - CLI fast-path handlers invoked directly from `main.rs` BEFORE Tauri window setup:
    - `run_cli_report_statusline() -> anyhow::Result<()>` (`--report-agy-statusline`)
    - `run_cli_report_stop() -> anyhow::Result<()>` (`--report-agy-stop`)
  - Pure parsers & routers:
    - `parse_statusline_payload(raw: &str) -> Result<AgyInboxPayload, String>`
    - `parse_agy_usage_json(raw: &str) -> Result<Vec<LocalPool>, String>` (handling 1970/1971 sentinel reset timestamps as `None`)
    - `ingest_inbox_into_store(store: &mut LocalState, inbox: &AgyInboxPayload) -> IngestOutcome`
    - `install_hooks_in_dir(gemini_dir: &Path, exe_path: &Path, force_replace_statusline: bool) -> Result<(), AgyHookError>`
    - `uninstall_hooks_in_dir(gemini_dir: &Path) -> Result<(), AgyHookError>`
  - Tauri commands: `install_agy_hooks`, `uninstall_agy_hooks`, `bind_pending_agy_account`, `get_agy_bridge_status`
  - Startup inbox ingest + `notify` OS file watcher on `agy-inbox.json`.

- [ ] **Step 1: Write failing Rust unit tests in `agy_bridge.rs`**
  - `test_parse_statusline_payload_maps_email_tier_and_4_buckets`: asserts `"email": "dev@gmail.com"`, `"plan_tier": "Pro"`, `"quota.gemini-5h.remaining_fraction": 0.86` map cleanly to `ag_gemini` (`86%`), `AI Pro`, and `account_key: "dev@gmail.com"`.
  - `test_parse_agy_usage_treats_1970_sentinel_as_none`: asserts `1970-01-01T00:00:00Z` yields `next_reset_at: None`.
  - `test_install_refuses_foreign_statusline_without_force_and_preserves_other_keys`: asserts existing foreign `statusLine.command` triggers `ForeignStatusLineExists` error unless `force = true`; preserves unrelated keys in both `settings.json` and `hooks.json` across install → uninstall, leaving `.quotapilot.bak` backups.
  - `test_anti_mixup_routing`: `statusline` with `email` creates/updates exact matching account and sets `active_agy_account_id`; `stop_hook` without `email` updates `agyBoundAccountId` if set, otherwise writes `state.pending_agy_snapshot` without touching any account.

- [ ] **Step 2: Run Cargo tests to confirm failure**
  - Run: `cargo test --manifest-path desktop/src-tauri/Cargo.toml agy_bridge`
  - Expected: FAIL (`agy_bridge` module not found).

- [ ] **Step 3: Implement `agy_bridge.rs`, wire `main.rs` CLI fast-path & `notify` watcher in `lib.rs`**
  - Inspect `std::env::args()` at line 1 of `main.rs` so `--report-agy-statusline` and `--report-agy-stop` run headless, finish in `< 15ms` (for statusline stdin), and call `std::process::exit(0)` cleanly (with `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]` intact; spawn `agy usage --json` with `CREATE_NO_WINDOW` `0x08000000` on Windows).
  - Implement exact schemas from Spec §6.5 in `install_hooks_in_dir` & `uninstall_hooks_in_dir`.
  - Start `notify` file watcher on the QuotaPilot data directory filtering for `agy-inbox.json` writes + startup `ingest_inbox_on_boot()`.

- [ ] **Step 4: Run Cargo tests**
  - Run: `cargo test --manifest-path desktop/src-tauri/Cargo.toml`
  - Expected: All tests pass.
  - Commit: `feat(desktop): add zero-click Antigravity statusLine/Stop hook bridge & file watcher`

---

### Task 8: Debounced Async Cloud Sync (`cloud_sync.rs`) & Cloud Pull Bootstrap

**Files:**
- Create: `desktop/src-tauri/src/cloud_sync.rs`
- Modify: `desktop/src-tauri/src/lib.rs`, `desktop/src-tauri/src/store.rs`

**Interfaces:**
- Consumes: `LocalState`, `LocalConfig` (`cloudSyncUrl`, `cloudSyncApiKey`), `POST /api/v1/quota/sync`, `GET /api/v1/quota/sync`.
- Produces:
  - `build_snapshot_sync_payload(state: &LocalState, confirm_empty_prune: bool) -> serde_json::Value`
  - `CloudSyncWorker` (3-second debounced background task triggered on every mutation)
  - Tauri commands: `push_cloud_snapshot_now`, `pull_cloud_snapshot_now`

- [ ] **Step 1: Write failing Rust unit tests in `cloud_sync.rs`**
  - `test_build_snapshot_sync_payload_disables_prune_when_accounts_empty`: when `state.accounts` is empty and `confirm_empty_prune` is false, `pruneMissingAccounts` in payload is `false` (never wipes cloud accounts by mistake!).
  - `test_build_snapshot_sync_payload_includes_metadata_and_pools`: serializes `accountKey`, `name`, `colorTag`, `billingProvider`, `sortOrder`, and `pools` in camelCase matching `syncSnapshotSchema`.
  - `test_merge_pulled_cloud_accounts_aligns_with_local_profiles`: importing cloud snapshot restores accounts preserving their UUIDs so existing `profiles/<uuid>` folders link immediately.

- [ ] **Step 2: Run Cargo tests to verify failure**
  - Run: `cargo test --manifest-path desktop/src-tauri/Cargo.toml cloud_sync`
  - Expected: FAIL (`cloud_sync` module not found).

- [ ] **Step 3: Implement `cloud_sync.rs` & wire into startup/mutations**
  - Spawn `CloudSyncWorker` using `tokio::sync::mpsc::UnboundedSender<()>` with 3s debounce loop and `reqwest::Client` (`timeout(10s)`).
  - On first startup when `state.json` is absent AND `cloudSyncUrl` + `cloudSyncApiKey` are non-empty, attempt `pull_from_cloud` first before `cdp_collector::bootstrap_unmapped_profiles()`.
  - Record `last_cloud_sync_at` / `last_cloud_sync_error` silently in memory/state and notify HUD without blocking.

- [ ] **Step 4: Run Cargo tests**
  - Run: `cargo test --manifest-path desktop/src-tauri/Cargo.toml`
  - Expected: All tests pass.
  - Commit: `feat(desktop): add 3s debounced async cloud sync & first-run cloud pull`

---

### Task 9: Cross-Platform Release CI, Docs, Full Production Builds & Live End-to-End Verification

**Files:**
- Create: `.github/workflows/desktop-release.yml`
- Modify: `README.md`

**Interfaces:**
- Produces: Verified Windows production installer (`.msi`/`.exe`), verified Next.js build (`pnpm build`), verified CLI fast-path & headless CDP runtime smoke check, and GitHub Actions workflow targeting `windows-latest` & `macos-latest` (`pnpm build:parsers` → `pnpm --dir desktop tauri build`).

- [ ] **Step 1: Create `.github/workflows/desktop-release.yml` & update `README.md`**
  - Configure tag/manual dispatch matrix (`windows-latest` + `macos-latest`) building `parsers-bundle.js`, Vite frontend, and Tauri v2 binaries (`.msi`, `.exe`, `.dmg`).
  - Document desktop shortcuts (`Alt+Q` / `Option+Q`), build commands, AGY automatic hook bridge, and `billingProvider` in `README.md`.

- [ ] **Step 2: Run full automated test & typecheck suites across TS and Rust**
  - Run:
    - `pnpm build:parsers`
    - `pnpm test`
    - `pnpm exec tsc --noEmit`
    - `pnpm build`
    - `cargo test --manifest-path desktop/src-tauri/Cargo.toml`
  - Expected: Zero test failures, zero TypeScript errors, clean `next build`.

- [ ] **Step 3: Build real Windows desktop binary & inspect bundle size**
  - Run: `pnpm --dir desktop tauri build`
  - Expected: Outputs `.exe` / `.msi` installer in `desktop/src-tauri/target/release/bundle/`, binary/installer stays lightweight (~10MB tier).

- [ ] **Step 4: Live end-to-end runtime verification**
  - Verify CLI fast-path against built `quotapilot.exe`: pipe anonymized official `statusLine` JSON (`dev@gmail.com`, `Pro`, `gemini-5h: 0.86`, `gemini-weekly: 0.61`) into `quotapilot.exe --report-agy-statusline` in a temporary/sandbox test or isolated data dir (`QUOTAPILOT_DATA_DIR`), verify `agy-inbox.json` written cleanly in `< 50ms` with 0 errors.
  - Launch the built Windows desktop app (verified tray startup, no crash, clean log/event output) AND run headless Playwright check on the upgraded Next.js web HUD (`http://localhost:3000/` or `pnpm start`) confirming `DualRingGauge` renders, 0 console errors, 0 page errors, and `>= 40px` touch target compliance.
  - Clean up any temporary test files and ensure real user DB/profiles stay unpolluted.

- [ ] **Step 5: Final commit**
  - Commit: `chore(release): add desktop Win/macOS release workflow and update README`
