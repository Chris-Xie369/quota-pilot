import { afterEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/collector/agy-sync/route";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  save: vi.fn(),
  bind: vi.fn(),
  findAccount: vi.fn(),
  reset: vi.fn(),
}));

vi.mock("node:child_process", () => ({
  execFile: (_file: string, args: string[], _options: unknown,
    done: (error: Error | null, result?: {stdout: string}) => void) => {
    const result = mocks.query(args);
    if (result instanceof Error) done(result);
    else done(null, { stdout: result });
  },
}));
vi.mock("@/lib/collector/agy-cli", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/collector/agy-cli")>(),
  detectAgyCli: () => ({ available: true, agyPath: "mock-only" }),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { account: {findUnique: mocks.findAccount} } }));
vi.mock("@/lib/quota/reset-engine", () => ({ applyDueResets: mocks.reset }));
vi.mock("@/lib/quota/sync-service", () => ({ applyBatchSyncToDatabase: mocks.save }));
vi.mock("@/lib/collector/config", () => ({ writeCollectorConfig: mocks.bind }));

const a = "Signed in as A@example.org (Google OAuth).";
const b = "Signed in as b@example.org";
const usage = JSON.stringify({ status: "SUCCESS", command: { name: "usage", data: {
  groups: [{ buckets: [{ id: "gemini-5h", remaining_fraction: 0 }] }],
} } });
const credits = (email?: string) => JSON.stringify({
  status: "SUCCESS", command: { name: "credits", data: { remaining_credits: 0, email } },
});

afterEach(() => { vi.resetAllMocks(); });

async function sync(before: string, after: string, credit: string | Error, quota = usage,
  target: object = { accountEmail: "a@example.org", bindAsActive: true }) {
  let checks = 0;
  mocks.query.mockImplementation(([command]: string[]) => {
    if (command === "login") return checks++ ? after : before;
    return command === "usage" ? quota : credit;
  });
  mocks.save.mockResolvedValue({ account: { id: "local-a" } });
  return POST(new Request("http://localhost/api/collector/agy-sync", {
    method: "POST", body: JSON.stringify(target),
  }));
}

it.each([
  ["wrong local account", b, b, credits(), usage],
  ["account changed", a, b, credits(), usage],
  ["signed out", "Signed out", "Signed out", credits(), usage],
  ["conflicting credit owner", a, a, credits("b@example.org"), usage],
  ["unsuccessful usage", a, a, credits(), usage.replace("SUCCESS","ERROR")],
] as const)("does not write or bind on %s", async (_, before, after, credit, quota) => {
  const response = await sync(before, after, credit, quota);
  expect(response.ok).toBe(false);
  expect(mocks.save).not.toHaveBeenCalled();
  expect(mocks.bind).not.toHaveBeenCalled();
});

it("verifies both sides of the entire read, preserving zero usage and credits", async () => {
  const response = await sync(a, a, credits());
  expect(response.status).toBe(200);
  expect(mocks.query.mock.calls.map(([args]) => args)).toEqual([
    ["login", "--status"], ["usage", "--json"],
    ["-p", "/credits", "--output-format", "json"], ["login", "--status"],
  ]);
  expect(mocks.save.mock.calls[0][0]).toMatchObject({
    accountKey: "a@example.org", pools: [{ percentage: 0 }, { remainingValue: 0 }],
  });
  expect(mocks.bind).toHaveBeenCalledWith({ agyBoundAccountId: "local-a" });
});

it("keeps verified usage when optional credits are offline", async () => {
  expect((await sync(a, a, new Error("offline"))).ok).toBe(true);
  expect(mocks.save.mock.calls[0][0].pools).toHaveLength(1);
});

it("requires a known email for ID-based sync, and never guesses an identity", async () => {
  const accountId = "33333333-3333-4333-8333-333333333333";
  mocks.findAccount.mockResolvedValue({ id: accountId, accountKey: null, emailHint: null });
  const result = await sync(a, a, credits(), usage, { accountId });
  expect(result.status).toBe(409);
  expect(mocks.reset).toHaveBeenCalledBefore(mocks.findAccount);
  expect(mocks.query).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
  expect(mocks.bind).not.toHaveBeenCalled();
});

it("uses the verified email for an existing card and respects bindAsActive false", async () => {
  const accountId = "33333333-3333-4333-8333-333333333333";
  mocks.findAccount.mockResolvedValue({ id: accountId, accountKey: "account:" + accountId, emailHint: "a@example.org" });
  const result = await sync(a, a, credits(), usage, { accountId, bindAsActive: false });
  expect(result.status).toBe(200);
  expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ accountKey: "a@example.org" }), {accountIdHint: accountId});
  expect(mocks.bind).not.toHaveBeenCalled();
});
