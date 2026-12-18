import { compareLocalProbes, recoveryStatus } from "../src/lib/collector/agy-compare";

const form = document.querySelector("form")!;
const rows = document.querySelector("#rows")!;
const result = document.querySelector("#result")!;
const count = document.querySelector<HTMLSelectElement>("#count")!;
const later = document.querySelector<HTMLInputElement>("#later")!;
const template = document.querySelector<HTMLTemplateElement>("template")!;

for (const name of ["1 · A", "2 · B", "3 · C"]) {
  const row = template.content.cloneNode(true) as DocumentFragment;
  row.querySelector("legend")!.textContent = "来源 " + name;
  rows.append(row);
}
const cards = Array.from(rows.querySelectorAll("fieldset"));
let revision = 0;

function refresh() {
  revision++;
  result.textContent = "选好报告后，点击「开始比对」。";
  result.className = "";
  cards.forEach((card, i) => {
    card.hidden = i >= Number(count.value);
    for (const label of card.querySelectorAll<HTMLElement>(".review")) label.hidden = !later.checked;
    for (const input of card.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input,select")) {
      input.disabled = card.hidden || !!input.closest("[hidden]");
      if (input.disabled) input.value = "";
    }
  });
}

form.addEventListener("change", event => {
  if (event.target instanceof HTMLInputElement && event.target.type === "file") {
    event.target.closest("fieldset")!.querySelector("select")!.value = "";
  }
  refresh();
});
form.addEventListener("reset", () => queueMicrotask(refresh));

async function read(input: HTMLInputElement) {
  const file = input.files?.[0];
  if (!file || file.size > 65536) return null;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const encoding = bytes[0] === 255 && bytes[1] === 254 ? "utf-16le" : "utf-8";
    return JSON.parse(new TextDecoder(encoding).decode(bytes));
  } catch {
    return null;
  }
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  const ticket = ++revision;
  const active = cards.filter(card => !card.hidden);
  const load = (index: number) => Promise.all(active.map(card => read(card.querySelectorAll("input")[index])));
  const [before, after] = await Promise.all([load(0), later.checked ? load(1) : undefined]);
  if (ticket !== revision) return;
  const check = compareLocalProbes(before, after);
  const status = recoveryStatus(check, active.map(card => card.querySelector("select")!.value));
  result.className = status === "invalid" || status === "manual" ? "warn" : "ready";
  if (!check.ok) {
    result.textContent = ["暂不能确认独立账号", ...check.issues].join("\n");
    return;
  }
  const identity = `检测到 ${check.sources} 个不同账号。${after ? "各来源复查时仍是原账号。" : ""}`;
  const note = status === "reported"
    ? "根据你的记录，重启后均无需重新登录 Google。尚未验证无人值守刷新。"
    : status === "manual"
      ? "至少一个来源需要手动验证。暂不能确认重启后自动恢复。"
      : "尚未确认重启后能否免登录查询。仅凭两份报告无法判断是否重启。";
  result.textContent = identity + "\n" + note;
});
refresh();
