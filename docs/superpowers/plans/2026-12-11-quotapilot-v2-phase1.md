# QuotaPilot V2 Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement QuotaPilot V2 Phase 1 — additive Prisma PostgreSQL/SQLite schema evolution, pure Pace Tick & percentage calculation engine, Batch Auto-Sync API (`POST /api/v1/quota/sync` & `GET /api/v1/quota/sync/status`), V1+V2 backup compatibility, and a CC Switch-style high-density dual-view UI (`按账号` / `按权益`), then push to Supabase & Vercel.

**Architecture:** Incremental backward-compatible columns on `Account` and `QuotaPool` (`percentage`, `windowHours`, `windowLabel`, `accountKey`, `lastSyncedAt`, `syncStatus`, `lastSyncError`), pure domain helpers in `src/lib/quota/pace.ts` consumed by both server APIs and client React views, and a compact row-based UI with inline click Popovers that replace wide 4-button blocks while preserving every V1 feature.

**Tech Stack:** Next.js 15 App Router, React 19, TypeScript, Prisma 6 (PostgreSQL + SQLite compatible), Zod, Tailwind CSS v4, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-quotapilot-v2-design.md`

## Global Constraints
- `prisma/schema.prisma` MUST NOT use `enum` or `String[]`.
- All percentages in UI & tooltips MUST explicitly state **剩余比例（Remaining %）**, and Pace Tick tooltips MUST state **“按当前剩余时间参考应剩 XX%”**.
- Never expose `APP_PASSCODE` or `SYNC_API_KEY` to client components; never commit real user emails in docs or code.
- Mobile touch controls inside popovers/modals/buttons MUST keep `min-h-[40px]`.
- Keep all V1 features intact (alerts, recommendations, 6 optional pools, account templates, reorder, edit/delete, passcode lock, JSON backup import/export for both `schemaVersion: 1` and `2`, V1 single-pool sync compatibility).

## Review Focus
1. Importing a V1 `schemaVersion: 1` backup JSON into V2 without `accountKey`/`percentage`/`windowHours` succeeds without Zod rejection.
2. Batch sync omitting `monthlyCost`/`billingDay` or custom `name` preserves existing user-customized values instead of wiping them.
3. Status pool patched with `percentage: 0` triggers `limited` + rolling cooldown; patched with `percentage: 100` clears rolling cooldown and sets `full`.
4. `computePaceInfo` on expired `nextResetAt` or missing `windowHours` degrades cleanly (`state: "none"`) without `NaN` or negative widths.
5. `GET /api/v1/quota/sync/status` bypasses cookie redirect in `src/middleware.ts` and strictly enforces `X-API-Key`.

---

### Task 1: Schema Evolution & Pure Pace/Percentage Engines
- **Files:** `prisma/schema.prisma`, `src/types/quota.ts`, `src/lib/quota/pace.ts`, `src/lib/utils.ts`, `src/lib/quota/mapper.ts`, `src/lib/quota/reset-engine.ts`, `src/lib/quota/recommender.ts`, `src/lib/templates/plan-presets.ts`, `src/lib/templates/optional-pools.ts`, `src/lib/quota/__tests__/pace.test.ts`
- [ ] Add incremental V2 fields to `Account` & `QuotaPool`, run `pnpm db:generate; pnpm db:push`.
- [ ] Write `src/lib/quota/pace.ts` (`statusToPercentage`, `percentageToStatus`, `resolvePoolPercentage`, `inferWindowHours`, `inferWindowLabel`, `computePaceInfo`) + `pace.test.ts` + update existing tests.

### Task 2: Batch Auto-Sync, Sync Status, Pool Percentage Patch & V1/V2 Backup
- **Files:** `src/middleware.ts`, `src/lib/validators.ts`, `src/app/api/pools/[id]/route.ts`, `src/app/api/v1/quota/sync/status/route.ts`, `src/app/api/v1/quota/sync/route.ts`, `src/app/api/backup/export/route.ts`, `src/app/api/backup/import/route.ts`, `src/lib/quota/__tests__/sync-validators.test.ts`
- [ ] Allow `/api/v1/quota/sync/*` in `middleware.ts`.
- [ ] Add `syncQuotaBatchSchema`, V1+V2 `backupPayloadSchema`, and `percentage` support in `updatePoolSchema` + `syncQuotaSchema`.
- [ ] Implement `GET /api/v1/quota/sync/status`, `POST /api/v1/quota/sync` batch Upsert, `PATCH /api/pools/[id]` percentage↔status sync, and V2 export/import.

### Task 3: CC Switch-Style High-Density Dual-View UI Refactor
- **Files:** `src/components/pools/compact-pool-row.tsx`, `src/components/dashboard/compact-summary-bar.tsx`, `src/components/dashboard/benefit-group-view.tsx`, `src/components/layout/top-nav.tsx`, `src/components/dashboard/account-card.tsx`, `src/components/dashboard/account-grid.tsx`, `src/components/dashboard/dashboard-shell.tsx`, `src/components/modals/settings-sheet.tsx`
- [ ] Build `CompactPoolRow` with slim progress bar, Pace Tick, coral overburn hint, Remaining % / balance display, and click Popover (`>= 40px` mobile targets).
- [ ] Build `CompactSummaryBar` & `BenefitGroupView`, wire `[ 按账号 | 按权益 ]` toggle in `TopNav` & `DashboardShell`, update `SettingsSheet` batch sync curl example.

### Task 4: Verification, Commit, Push & Live Vercel Check
- [ ] Run `pnpm test` and `pnpm build` (must exit 0).
- [ ] Commit & push to `origin/main`, verify local `http://localhost:3000` batch sync smoke test (and clean up test account), wait for Vercel `READY` and verify `https://quota-pilot.vercel.app/api/health` and `/api/v1/quota/sync/status`.
