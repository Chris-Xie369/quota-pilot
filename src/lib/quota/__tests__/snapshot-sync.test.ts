import { verifiedAgyBatch } from "@/lib/collector/agy-probe";
import { randomUUID } from "node:crypto";
import type { Account, PrismaClient, QuotaPool } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyBatchSyncToDatabase,
  applySnapshotSyncToDatabase,
} from "@/lib/quota/sync-service";

describe("independent Antigravity sources", () => {
  const login = (email: string) => `Signed in as ${email} (Google OAuth).`;
  const report = (fraction: number, email?: string) => JSON.stringify({
    status: "SUCCESS", command: { name: "usage", data: { email, groups: [
      { buckets: [{ id: "gemini-5h", remaining_fraction: fraction }] },
    ] } },
  });

  it("routes three independent accounts and a repeated source by verified identity", async () => {
    const emails = ["a@example.org","b@example.org","c@example.org"];
    const rows = emails.map(email => makeAccountRow({id:randomUUID(),accountKey:email,emailHint:email}));
    const google = makePoolRow({accountId:rows[0]!.id,poolKey:"gemini_web",percentage:81});
    const {db,accounts,pools} = createInMemoryPrisma({accounts:rows,pools:[google]});
    for (const [index, fraction] of [[2,0.3],[0,0.5],[1,0.7],[0,0]] as const) {
      const email = emails[index]!;
      const batch = verifiedAgyBatch(login(email.toUpperCase()), report(fraction), login(email), email);
      await applyBatchSyncToDatabase(batch, {db});
    }
    expect(accounts).toHaveLength(3);
    expect(pools).toHaveLength(4);
    expect(rows.map(a => pools.find(p => p.accountId === a.id && p.poolKey === "ag_gemini")?.percentage))
      .toEqual([0,70,30]);
    expect(google.percentage).toBe(81);
  });

  it("preserves B's last zero when B is offline and C reports again", async () => {
    const rows = ["a","b","c"].map(id => makeAccountRow({
      id:randomUUID(),accountKey:id+"@example.org",emailHint:id+"@example.org",
    }));
    const {db,accounts,pools} = createInMemoryPrisma({accounts:rows,pools:[]});
    for (const [id,fraction] of [["c",0.9],["b",0],["b",0],["a",0.2],["b",null],["c",0.4]] as const) {
      const email = id+"@example.org";
      const status = fraction === null ? "Signed out" : login(email);
      const read = () => verifiedAgyBatch(status,report(fraction ?? 1),status,email);
      if (fraction === null) expect(read).toThrow();
      else await applyBatchSyncToDatabase(read(),{db});
    }
    expect(accounts).toHaveLength(3);
    expect(pools).toHaveLength(3);
    expect(rows.map(a => pools.find(p => p.accountId === a.id)?.percentage)).toEqual([20,0,40]);
  });

  it("rejects a Gemini pool even inside an otherwise valid AG batch", async () => {
    const email = "b@example.org";
    const row = makeAccountRow({accountKey:email,emailHint:email});
    const {db,pools} = createInMemoryPrisma({accounts:[row],pools:[]});
    const batch = verifiedAgyBatch(login(email),report(1),login(email),email);
    await expect(applyBatchSyncToDatabase({...batch, pools:[...batch.pools,
      {poolKey:"gemini_web", category:"gemini", percentage:0}]}, {db})).rejects.toThrow();
    expect(pools).toEqual([]);
  });

  it("keeps Gemini, subscription and login independent of AG reports", async () => {
    const email = "b@example.org";
    const row = makeAccountRow({accountKey:email, emailHint:email, planTier:"AI Pro",
      monthlyCost:12, billingDay:9, syncStatus:"needs_login", lastSyncError:"expired"});
    const web = makePoolRow({accountId:row.id, poolKey:"gemini_web", category:"gemini", percentage:81});
    const {db, accounts, pools} = createInMemoryPrisma({accounts:[row], pools:[web]});
    const batch = verifiedAgyBatch(login(email), report(0), login(email), email);
    const oldWeb = structuredClone(web);
    await applyBatchSyncToDatabase({...batch, account:{...batch.account,
      planTier:"Custom", monthlyCost:1, billingDay:1}}, {db});
    expect(accounts[0]).toMatchObject({planTier:"AI Pro", monthlyCost:12,
      billingDay:9, syncStatus:"needs_login", lastSyncError:"expired"});
    expect(pools.find(p => p.poolKey === "ag_gemini")?.percentage).toBe(0);
    expect(web).toEqual(oldWeb);
  });

  it("rejects conflicting identity before writing", async () => {
    const email = "b@example.org";
    const row = makeAccountRow({accountKey:email, emailHint:email});
    const {db, accounts, pools} = createInMemoryPrisma({accounts:[row], pools:[]});
    const batch = verifiedAgyBatch(login(email), report(1), login(email), email);
    const original = structuredClone(accounts);
    await expect(applyBatchSyncToDatabase({...batch, account:{emailHint:"a@example.org"}}, {db})).rejects.toThrow();
    expect(accounts).toEqual(original);
    expect(pools).toEqual([]);
  });

  it("allows a local manual target without email only with the matching selected ID", async () => {
    const row = {...makeAccountRow({}), accountKey: null, emailHint: null};
    const {db, pools} = createInMemoryPrisma({accounts: [row], pools: []});
    const batch = {
      ...verifiedAgyBatch(login("a@example.org"), report(0), login("a@example.org")),
      accountKey: `account:${row.id}`, account: undefined,
    };
    await expect(applyBatchSyncToDatabase(batch, {db})).rejects.toThrow();
    await expect(applyBatchSyncToDatabase(batch, {db, accountIdHint: randomUUID()})).rejects.toThrow();
    expect(pools).toHaveLength(0);
    await applyBatchSyncToDatabase(batch, {db, accountIdHint: row.id});
    expect(pools).toMatchObject([{accountId: row.id, percentage: 0}]);
  });

  it("refuses ambiguous email matches without choosing the first card", async () => {
    const email = "b@example.org";
    const rows = [0, 1].map(() => ({
      ...makeAccountRow({id: randomUUID(), emailHint: email}), accountKey: null,
    }));
    const {db, pools} = createInMemoryPrisma({accounts: rows, pools: []});
    const batch = verifiedAgyBatch(login(email), report(1), login(email));
    await expect(applyBatchSyncToDatabase(batch, {db})).rejects.toThrow();
    expect(pools).toHaveLength(0);
  });

  it("rejects switched accounts, wrong bindings, signed out or empty responses", () => {
    const a=login("a@example.org"), b=login("b@example.org");
    expect(()=>verifiedAgyBatch(a,report(1),b)).toThrow();
    expect(()=>verifiedAgyBatch(a,report(1),a,"b@example.org")).toThrow();
    expect(()=>verifiedAgyBatch(a,report(1,"b@example.org"),a)).toThrow();
    expect(()=>verifiedAgyBatch("Signed out",report(1),a)).toThrow();
    expect(()=>verifiedAgyBatch(a,"{}",a)).toThrow();
  });
});

type AccountRow = Account;
type PoolRow = QuotaPool;

function createInMemoryPrisma(initial: {
  accounts: AccountRow[];
  pools: PoolRow[];
}) {
  const accounts = [...initial.accounts];
  const pools = [...initial.pools];

  const tx = {
    account: {
      findMany: async (args?: {
        where?: { accountKey?: null };
        include?: { pools?: boolean };
      }) => {
        const filtered = args?.where?.accountKey === null
          ? accounts.filter((a) => a.accountKey === null)
          : accounts;
        return filtered.map((a) => ({
          ...a,
          ...(args?.include?.pools
            ? { pools: pools.filter((p) => p.accountId === a.id) }
            : {}),
        }));
      },
      findUnique: async (args: {
        where: { id?: string; accountKey?: string };
        include?: { pools?: boolean };
      }) => {
        const found = accounts.find(
          (a) =>
            (args.where.id !== undefined && a.id === args.where.id) ||
            (args.where.accountKey !== undefined &&
              a.accountKey === args.where.accountKey),
        );
        if (!found) return null;
        return {
          ...found,
          ...(args.include?.pools
            ? { pools: pools.filter((p) => p.accountId === found.id) }
            : {}),
        };
      },
      findUniqueOrThrow: async (args: {
        where: { id: string };
        include?: { pools?: boolean };
      }) => {
        const found = accounts.find((a) => a.id === args.where.id);
        if (!found) throw new Error(`Account not found: ${args.where.id}`);
        return {
          ...found,
          ...(args.include?.pools
            ? { pools: pools.filter((p) => p.accountId === found.id) }
            : {}),
        };
      },
      findFirst: async () => {
        const sorted = [...accounts].sort((a, b) => b.sortOrder - a.sortOrder);
        return sorted[0] ?? null;
      },
      create: async (args: {
        data: Record<string, unknown>;
        include?: { pools?: boolean };
      }) => {
        const now = new Date("2026-12-11T12:00:00.000Z");
        const id = (args.data.id as string | undefined) ?? randomUUID();
        const row: AccountRow = {
          id,
          accountKey: (args.data.accountKey as string | null | undefined) ?? null,
          name: args.data.name as string,
          emailHint: (args.data.emailHint as string | null | undefined) ?? null,
          chromeProfile:
            (args.data.chromeProfile as string | null | undefined) ?? null,
          colorTag: (args.data.colorTag as string | undefined) ?? "#3B82F6",
          planTier: (args.data.planTier as string | undefined) ?? "AI Pro",
          ecosystemTagsJson:
            (args.data.ecosystemTagsJson as string | undefined) ?? "[]",
          renewalDate: (args.data.renewalDate as string | undefined) ?? null,
          expiryDate: (args.data.expiryDate as string | undefined) ?? null,
          billingDay: (args.data.billingDay as number | null | undefined) ?? null,
          monthlyCost:
            (args.data.monthlyCost as number | null | undefined) ?? null,
          currency: (args.data.currency as string | null | undefined) ?? "USD",
          billingProvider:
            (args.data.billingProvider as string | null | undefined) ?? null,
          billingAlertDismissedCycle:
            (args.data.billingAlertDismissedCycle as string | null | undefined) ??
            null,
          lastSyncedAt:
            (args.data.lastSyncedAt as Date | null | undefined) ?? null,
          syncStatus: (args.data.syncStatus as string | undefined) ?? "manual",
          lastSyncError:
            (args.data.lastSyncError as string | null | undefined) ?? null,
          sortOrder: (args.data.sortOrder as number | undefined) ?? 0,
          createdAt: now,
          updatedAt: now,
        };
        accounts.push(row);

        const nestedPools = (
          args.data.pools as { create?: Array<Record<string, unknown>> } | undefined
        )?.create;
        if (Array.isArray(nestedPools)) {
          for (const p of nestedPools) {
            await tx.quotaPool.create({
              data: { ...p, accountId: id },
            });
          }
        }

        return {
          ...row,
          ...(args.include?.pools
            ? { pools: pools.filter((p) => p.accountId === id) }
            : {}),
        };
      },
      update: async (args: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => {
        const idx = accounts.findIndex((a) => a.id === args.where.id);
        if (idx === -1) throw new Error(`Account not found: ${args.where.id}`);
        accounts[idx] = {
          ...accounts[idx]!,
          ...(args.data as Partial<AccountRow>),
          updatedAt: new Date("2026-12-11T12:00:00.000Z"),
        };
        return accounts[idx]!;
      },
      deleteMany: async (args: { where: { id: { in: string[] } } }) => {
        const ids = new Set(args.where.id.in);
        let count = 0;
        for (let i = accounts.length - 1; i >= 0; i--) {
          if (ids.has(accounts[i]!.id)) {
            accounts.splice(i, 1);
            count++;
          }
        }
        for (let i = pools.length - 1; i >= 0; i--) {
          if (ids.has(pools[i]!.accountId)) {
            pools.splice(i, 1);
          }
        }
        return { count };
      },
    },
    quotaPool: {
      findMany: async () => [],
      create: async (args: { data: Record<string, unknown> }) => {
        const now = new Date("2026-12-11T12:00:00.000Z");
        const row: PoolRow = {
          id: (args.data.id as string | undefined) ?? randomUUID(),
          accountId: args.data.accountId as string,
          category: (args.data.category as string | undefined) ?? "custom",
          layer: (args.data.layer as string | undefined) ?? "core",
          enabled: (args.data.enabled as boolean | undefined) ?? true,
          name: args.data.name as string,
          poolKey: args.data.poolKey as string,
          mode: args.data.mode as string,
          status: (args.data.status as string | null | undefined) ?? null,
          percentage:
            (args.data.percentage as number | null | undefined) ?? null,
          remainingValue:
            (args.data.remainingValue as number | null | undefined) ?? null,
          totalValue:
            (args.data.totalValue as number | null | undefined) ?? null,
          unit: (args.data.unit as string | null | undefined) ?? null,
          quickStep: (args.data.quickStep as number | null | undefined) ?? null,
          quickStepSecondary:
            (args.data.quickStepSecondary as number | null | undefined) ?? null,
          resetType:
            (args.data.resetType as string | undefined) ?? "rolling_cooldown",
          cooldownHours:
            (args.data.cooldownHours as number | null | undefined) ?? null,
          dailyResetTime:
            (args.data.dailyResetTime as string | null | undefined) ?? null,
          resetDayOfMonth:
            (args.data.resetDayOfMonth as number | null | undefined) ?? null,
          windowHours:
            (args.data.windowHours as number | null | undefined) ?? null,
          windowLabel:
            (args.data.windowLabel as string | null | undefined) ?? null,
          nextResetAt:
            (args.data.nextResetAt as Date | null | undefined) ?? null,
          alertDaysBeforeReset:
            (args.data.alertDaysBeforeReset as number | undefined) ?? 0,
          alertDismissedCycle:
            (args.data.alertDismissedCycle as string | null | undefined) ?? null,
          sortOrder: (args.data.sortOrder as number | undefined) ?? 0,
          lastUpdatedBy:
            (args.data.lastUpdatedBy as string | undefined) ?? "api",
          createdAt: now,
          updatedAt: now,
        };
        pools.push(row);
        return row;
      },
      update: async (args: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => {
        const idx = pools.findIndex((p) => p.id === args.where.id);
        if (idx === -1) throw new Error(`Pool not found: ${args.where.id}`);
        pools[idx] = {
          ...pools[idx]!,
          ...(args.data as Partial<PoolRow>),
          updatedAt: new Date("2026-12-11T12:00:00.000Z"),
        };
        return pools[idx]!;
      },
      deleteMany: async (args: { where: { id: { in: string[] } } }) => {
        const ids = new Set(args.where.id.in);
        let count = 0;
        for (let i = pools.length - 1; i >= 0; i--) {
          if (ids.has(pools[i]!.id)) {
            pools.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },
  };

  const db = {
    ...tx,
    $transaction: async <T>(
      fnOrOps: ((trx: typeof tx) => Promise<T>) | Array<Promise<unknown>>,
    ) => {
      if (typeof fnOrOps === "function") {
        return fnOrOps(tx);
      }
      return Promise.all(fnOrOps);
    },
  } as unknown as PrismaClient;

  return { db, accounts, pools };
}

function makeAccountRow(overrides: Partial<AccountRow>): AccountRow {
  const now = new Date("2026-12-11T10:00:00.000Z");
  return {
    id: overrides.id ?? "11111111-1111-4111-8111-111111111111",
    accountKey: overrides.accountKey ?? "alpha@gmail.com",
    name: overrides.name ?? "Old Name",
    emailHint: overrides.emailHint ?? "alpha@gmail.com",
    chromeProfile: overrides.chromeProfile ?? "Alpha",
    colorTag: overrides.colorTag ?? "#3B82F6",
    planTier: overrides.planTier ?? "AI Pro",
    ecosystemTagsJson: overrides.ecosystemTagsJson ?? "[]",
    renewalDate: overrides.renewalDate ?? null,
    expiryDate: overrides.expiryDate ?? null,
    billingDay: overrides.billingDay ?? 15,
    monthlyCost: overrides.monthlyCost ?? 19.99,
    currency: overrides.currency ?? "USD",
    billingProvider: overrides.billingProvider ?? null,
    billingAlertDismissedCycle: overrides.billingAlertDismissedCycle ?? null,
    lastSyncedAt: overrides.lastSyncedAt ?? now,
    syncStatus: overrides.syncStatus ?? "synced",
    lastSyncError: overrides.lastSyncError ?? null,
    sortOrder: overrides.sortOrder ?? 0,
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
  };
}

function makePoolRow(overrides: Partial<PoolRow>): PoolRow {
  const now = new Date("2026-12-11T10:00:00.000Z");
  return {
    id: overrides.id ?? randomUUID(),
    accountId: overrides.accountId ?? "11111111-1111-4111-8111-111111111111",
    category: overrides.category ?? "antigravity",
    layer: overrides.layer ?? "core",
    enabled: overrides.enabled ?? true,
    name: overrides.name ?? "Pool",
    poolKey: overrides.poolKey ?? "ag_gemini",
    mode: overrides.mode ?? "status",
    status: overrides.status ?? "full",
    percentage: overrides.percentage ?? 100,
    remainingValue: overrides.remainingValue ?? null,
    totalValue: overrides.totalValue ?? null,
    unit: overrides.unit ?? null,
    quickStep: overrides.quickStep ?? null,
    quickStepSecondary: overrides.quickStepSecondary ?? null,
    resetType: overrides.resetType ?? "rolling_cooldown",
    cooldownHours: overrides.cooldownHours ?? 5,
    dailyResetTime: overrides.dailyResetTime ?? null,
    resetDayOfMonth: overrides.resetDayOfMonth ?? null,
    windowHours: overrides.windowHours ?? 5,
    windowLabel: overrides.windowLabel ?? "5h",
    nextResetAt: overrides.nextResetAt ?? null,
    alertDaysBeforeReset: overrides.alertDaysBeforeReset ?? 0,
    alertDismissedCycle: overrides.alertDismissedCycle ?? null,
    sortOrder: overrides.sortOrder ?? 0,
    lastUpdatedBy: overrides.lastUpdatedBy ?? "api",
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
  };
}

describe("applySnapshotSyncToDatabase", () => {
  it("rejects empty accounts snapshot with EMPTY_PRUNE_REJECTED when pruneMissingAccounts is true and confirmEmptyPrune is false/omitted", async () => {
    const { db, accounts } = createInMemoryPrisma({
      accounts: [makeAccountRow({})],
      pools: [],
    });

    await expect(
      applySnapshotSyncToDatabase(
        {
          mode: "snapshot_sync",
          pruneMissingPools: true,
          pruneMissingAccounts: true,
          confirmEmptyPrune: false,
          accounts: [],
        },
        { db, now: new Date("2026-12-11T12:00:00.000Z") },
      ),
    ).rejects.toThrow("EMPTY_PRUNE_REJECTED");

    expect(accounts).toHaveLength(1);
  });

  it("updates metadata & billingProvider, prunes removed placeholder pools, and deletes absent accounts", async () => {
    const accAlphaId = "11111111-1111-4111-8111-111111111111";
    const accGhostId = "22222222-2222-4222-8222-222222222222";
    const { db, accounts, pools } = createInMemoryPrisma({
      accounts: [
        makeAccountRow({
          id: accAlphaId,
          accountKey: "alpha@gmail.com",
          name: "Old Alpha",
          colorTag: "#3B82F6",
          sortOrder: 3,
          billingProvider: null,
        }),
        makeAccountRow({
          id: accGhostId,
          accountKey: "ghost@gmail.com",
          name: "Removed Ghost",
          sortOrder: 1,
        }),
      ],
      pools: [
        makePoolRow({
          accountId: accAlphaId,
          poolKey: "ag_gemini",
          name: "AG Gemini",
          percentage: 80,
        }),
        makePoolRow({
          accountId: accAlphaId,
          poolKey: "placeholder_stale_pool",
          name: "Stale Placeholder",
        }),
        makePoolRow({
          accountId: accGhostId,
          poolKey: "gemini_web",
          name: "Ghost Pool",
        }),
      ],
    });

    const result = await applySnapshotSyncToDatabase(
      {
        mode: "snapshot_sync",
        source: "desktop_app",
        pruneMissingPools: true,
        pruneMissingAccounts: true,
        confirmEmptyPrune: false,
        accounts: [
          {
            id: accAlphaId,
            accountKey: "alpha@gmail.com",
            name: "Alpha 主号",
            emailHint: "alpha@gmail.com",
            chromeProfile: "Alpha",
            colorTag: "#10B981",
            planTier: "AI Ultra",
            billingProvider: "Apple App Store",
            monthlyCost: null,
            currency: "USD",
            billingDay: 18,
            renewalDate: "2027-02-18",
            syncStatus: "synced",
            sortOrder: 0,
            pools: [
              {
                poolKey: "ag_gemini",
                category: "antigravity",
                layer: "core",
                enabled: true,
                name: "AG Gemini",
                mode: "status",
                percentage: 62,
                resetType: "rolling_cooldown",
                cooldownHours: 5,
                windowHours: 5,
                windowLabel: "5h",
                sortOrder: 0,
              },
              {
                poolKey: "ai_credits",
                category: "credits",
                layer: "core",
                enabled: true,
                name: "AI Credits",
                mode: "numeric",
                remainingValue: 900,
                totalValue: 1000,
                unit: "Credits",
                resetType: "monthly_day",
                resetDayOfMonth: 18,
                sortOrder: 1,
              },
            ],
          },
        ],
      },
      { db, now: new Date("2026-12-11T12:00:00.000Z") },
    );

    expect(result).toEqual({
      syncedAccounts: 1,
      deletedAccounts: 1,
      prunedPools: 1,
    });

    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      id: accAlphaId,
      name: "Alpha 主号",
      colorTag: "#10B981",
      sortOrder: 0,
      planTier: "AI Ultra",
      billingProvider: "Apple App Store",
      billingDay: 18,
      renewalDate: "2027-02-18",
    });

    const alphaPools = pools.filter((p) => p.accountId === accAlphaId);
    expect(alphaPools.map((p) => p.poolKey).sort()).toEqual([
      "ag_gemini",
      "ai_credits",
    ]);
    expect(pools.some((p) => p.accountId === accGhostId)).toBe(false);
  });

  it("propagates billingProvider in applyBatchSyncToDatabase", async () => {
    const { db, accounts } = createInMemoryPrisma({
      accounts: [],
      pools: [],
    });

    const res = await applyBatchSyncToDatabase(
      {
        mode: "batch",
        accountKey: "dev@gmail.com",
        source: "local_collector",
        account: {
          emailHint: "dev@gmail.com",
          chromeProfile: null,
          planTier: "AI Pro",
          billingProvider: "Google Play",
        },
        syncStatus: "synced",
        pools: [],
      },
      { db, now: new Date("2026-12-11T12:00:00.000Z") },
    );

    expect(res.created).toBe(true);
    expect(res.account.billingProvider).toBe("Google Play");
    expect(accounts[0]?.billingProvider).toBe("Google Play");
  });

  it("does not replace a web login error with the result of an Antigravity CLI refresh", async () => {
    const initial = makeAccountRow({ accountKey: "a@x.org", syncStatus: "needs_login", lastSyncError: "expired" });
    const { db, accounts } = createInMemoryPrisma({ accounts: [initial], pools: [] });
    await applyBatchSyncToDatabase({
      mode: "batch", source: "agy_cli", accountKey: "a@x.org", syncStatus: "synced",
      pools: [{ poolKey: "ag_gemini", category: "antigravity", percentage: 51 }],
    }, { db });
    expect(accounts[0]).toMatchObject({ syncStatus: "needs_login", lastSyncError: "expired" });
  });

  it("allows empty accounts prune when confirmEmptyPrune is explicitly true", async () => {
    const { db, accounts } = createInMemoryPrisma({
      accounts: [makeAccountRow({})],
      pools: [makePoolRow({})],
    });

    const result = await applySnapshotSyncToDatabase(
      {
        mode: "snapshot_sync",
        pruneMissingPools: true,
        pruneMissingAccounts: true,
        confirmEmptyPrune: true,
        accounts: [],
      },
      { db, now: new Date("2026-12-11T12:00:00.000Z") },
    );

    expect(result).toEqual({
      syncedAccounts: 0,
      deletedAccounts: 1,
      prunedPools: 0,
    });
    expect(accounts).toHaveLength(0);
  });
});

describe("/api/v1/quota/sync route handlers", () => {
  const prevSyncKey = process.env.SYNC_API_KEY;

  afterEach(() => {
    if (prevSyncKey === undefined) delete process.env.SYNC_API_KEY;
    else process.env.SYNC_API_KEY = prevSyncKey;
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("GET rejects unauthorized requests with 401 and returns snapshot with valid X-API-Key", async () => {
    process.env.SYNC_API_KEY = "test-sync-secret";
    vi.doMock("@/lib/quota/dashboard-loader", () => ({
      loadDashboardData: vi.fn().mockResolvedValue({
        serverTime: "2026-12-11T12:00:00.000Z",
        settings: {
          id: "default",
          defaultResetAlertDays: 5,
          billingAlertDays: 3,
          expiringSoonHours: 3,
          updatedAt: "2026-12-11T12:00:00.000Z",
        },
        accounts: [],
        recommendations: [],
        alerts: [],
      }),
    }));

    const { GET } = await import("@/app/api/v1/quota/sync/route");

    const unauthRes = await GET(
      new Request("http://localhost:3000/api/v1/quota/sync"),
    );
    expect(unauthRes.status).toBe(401);

    const okRes = await GET(
      new Request("http://localhost:3000/api/v1/quota/sync", {
        headers: { "x-api-key": "test-sync-secret" },
      }),
    );
    expect(okRes.status).toBe(200);
    const json = await okRes.json();
    expect(json).toMatchObject({
      ok: true,
      serverTime: "2026-12-11T12:00:00.000Z",
      accounts: [],
    });
  });

  it("POST rejects empty snapshot_sync prune without confirmEmptyPrune with 400", async () => {
    process.env.SYNC_API_KEY = "test-sync-secret";
    const { POST } = await import("@/app/api/v1/quota/sync/route");

    const res = await POST(
      new Request("http://localhost:3000/api/v1/quota/sync", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": "test-sync-secret",
        },
        body: JSON.stringify({
          mode: "snapshot_sync",
          pruneMissingPools: true,
          pruneMissingAccounts: true,
          confirmEmptyPrune: false,
          accounts: [],
        }),
      }),
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe("EMPTY_PRUNE_REJECTED");
  });
});
