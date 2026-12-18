import { afterEach, expect, it, vi } from "vitest";
import { checkAgyTab, isAgyWeb, describeAgyCheck } from "../../../../extension/agy-web-check.js";
import { detectSourceFromUrl } from "../../../../extension/parsers/common.js";

const url = "https://antigravity.google.com/";
const active = { id: 7, url };
const result = { owner: "single", panel: true, remaining: true, reset: true };

afterEach(() => { vi.unstubAllGlobals(); });

it("only offers a manual check on the exact official Web origin", () => {
  expect(isAgyWeb(url)).toBe(true);
  expect(detectSourceFromUrl(url)).toBeNull();
  for (const address of ["http://antigravity.google.com/", "https://antigravity.google.com.example.org/",
    "https://antigravity.google.com:444/", "https://antigravity.google/docs/", "about:blank", ""]) {
    expect(isAgyWeb(address)).toBe(false);
  }
});

it("checks the foreground document once without requesting persistent access or sending data", async () => {
  const executeScript = vi.fn().mockResolvedValue([{ frameId: 0, result }]);
  vi.stubGlobal("chrome", { tabs: { query: async () => [active] }, scripting: { executeScript } });
  expect(await checkAgyTab()).toEqual(result);
  expect(executeScript).toHaveBeenCalledTimes(1);
  expect(executeScript.mock.calls[0][0].target).toEqual({ tabId: 7, frameIds: [0] });
});

it("discards results on navigation, tab changes or an unexpected frame", async () => {
  for (const next of [{ ...active, id: 8 }, { ...active, url: url + "changed" }, active]) {
    const query = vi.fn().mockResolvedValueOnce([active]).mockResolvedValueOnce([next]);
    const executeScript = vi.fn().mockResolvedValue([{ frameId: next === active ? 2 : 0, result }]);
    vi.stubGlobal("chrome", { tabs: { query }, scripting: { executeScript } });
    expect(await checkAgyTab()).toBeNull();
  }
});

it("never treats visible fields as an authorization or a sync result", () => {
  expect(describeAgyCheck(result)).toContain("未同步");
  expect(describeAgyCheck({ ...result, owner: "multiple" })).toContain("多个");
  expect(describeAgyCheck({ ...result, remaining: false })).toContain("未识别剩余");
  expect(describeAgyCheck(null)).toContain("重新");
});

it("distinguishes a signed-in remote-control list from a quota page", () => {
  const list = { owner: "single", panel: false, remaining: false, reset: false, remoteList: true };
  expect(describeAgyCheck(list)).toContain("远程控制");
  expect(describeAgyCheck(list)).not.toMatch(/未登录|额度为零|已同步/);
  expect(describeAgyCheck({...result, remoteList: true})).toContain("重置提示");
});
