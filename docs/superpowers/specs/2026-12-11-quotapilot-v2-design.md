# QuotaPilot（额度领航）V2 重构设计文档

> **对应需求**：[2026-12-11-quotapilot-v2-requirements.md](./2026-12-11-quotapilot-v2-requirements.md)  
> **设计范围**：CC Switch 风格极简高密度 UI 重构 + 精确百分比/Pace Tick 引擎 + 整号自动建档与批量同步 API + Chrome 后台定时自动同步扩展。

---

## 1. 设计动机（Intent & Why）

V1 已打通 Vercel + Supabase + PWA 跨设备底座与口令安全边界，但在实际体验中暴露两个本质矛盾：
1. **呈现效率低**：首页铺开大量重复推荐大卡、4 按钮胶囊与每行脚注，信息密度低、用量不直观。
2. **数据生产方式错误**：完全依赖人手填订阅、价格、额度、积分与重置时间，导致产品退化为“手工记事本”。

本次 V2 重构在不裁剪任何 V1 功能的前提下，把体验彻底转向 **「CC Switch 式一眼扫全的细条/余额/节奏线视图 + 登录后后台自动定时刷新」**，让手工编辑回归“偶尔兜底”。

---

## 2. 目标、非目标、反目标与硬性约束

- **Goals**：
  1. 完整保留 V1 全部功能（三层权益架构、6 个可选扩展池、智能推荐、防浪费与扣费预警、口令锁、JSON 导出/导入、自动复位引擎），重构为极简高密度 UI。
  2. 支持 `[ 按账号 | 按权益 ]` 一键切换集中视图，引入 `0–100%` 精确百分比与 **Pace Tick（时间节奏竖线）**。
  3. 实现「添加/登录后后台自动定时刷新」：升级 `POST /api/v1/quota/sync` 支持整号 Upsert 批量刷新，并配套开发 `extension/` Chrome MV3 扩展，利用浏览器现成登录态自动采集真实订阅、价格、续费日、Flow Credits 与 Cloud 赠金。
- **Non-Goals**：不重构为纯本地桌面客户端；不实现多用户注册或计费。
- **Anti-Goals & 架构红线（遵循 [AGENTS.md](../../../AGENTS.md)）**：
  1. **数据库双兼容**：`prisma/schema.prisma` 严禁使用 `enum` 与 `String[]`，严格保持 SQLite 与 Supabase PostgreSQL 兼容，且所有新增字段均为可空或带默认值，保证平滑升级。
  2. **核心逻辑纯函数化**：百分比映射、Pace Tick 计算、推荐排序、预警扫描、页面解析器均保持无 UI 依赖并配套 Vitest 单测。
  3. **安全与合规边界**：绝不在服务端或扩展存储 Google 密码；绝不绕过 CAPTCHA/反爬校验；除白名单外所有业务接口受 `APP_PASSCODE` 保护，外部同步走 `X-API-Key` 常量时间校验。
  4. **移动端可用性**：浮层/弹窗/抽屉内交互按钮高度保持 `>= 40px`（桌面端允许紧凑 `28–32px` 单行展示）。

---

## 3. 备选方案对比与架构选型（Approaches & Trade-Offs）

### 3.1 总体技术路线对比

| 备选方案 | 核心思路 | 优点 | 缺点与取舍 | 结论 |
| :--- | :--- | :--- | :--- | :--- |
| **路线 A（选定）**：Web 极简重构 + 配套 Chrome 自动同步扩展 | 保留 Vercel + Supabase + PWA 跨设备端；将主界面重构为 CC Switch 高密度风，同时用本机 Chrome 扩展定时抓取已登录官网真实数据并批量推送 | 100% 保留跨设备与手机访问；不存 Google 密码零风控；界面与数据源一次彻底闭环 | 官网页面结构大改版时需同步微调扩展解析器；Antigravity 客户端数据仍需本地桥接推送 | **✅ 采纳** |
| **路线 B**：放弃 Web，改用 Tauri/Electron 重造本地桌面应用 | 像 CC Switch 一样做成本地托盘程序 | 本机集成感强 | 丢掉已上线的手机 PWA 与跨设备同步优势；Google One / Flow / Cloud 仍需浏览器会话，且重写成本极高 | ❌ 不采纳 |
| **路线 C**：裁剪功能，只做轻量账单看板 | 删除状态池与可选扩展池，仅展示月度消费 | 界面最简单 | 违背“不裁剪功能”的明确要求 | ❌ 不采纳 |

### 3.2 主界面布局与刷新频率选型（已确认）

- **布局选型**：采用 **「极简紧凑多账号看板 + 顶部 `[ 按账号 | 按权益 ]` 一键切换」**（而非强制左/右固定双栏）。原因：针对 2～3 个账号的个人规模，默认「按账号」一屏直接并排展示即可做到 0 点击扫全，切到「按权益」又能集中横向对比同类权益，且手机 PWA 体验天然一致。
- **刷新频率选型**：采用 **「被动顺手捕获 + Popup 一键立即同步为主，后台静默开标签为可配置开关（默认关闭；开启后 >= 60 分钟或仅启动刷低频源）」**，彻底避免每 15 分钟自动弹后台标签页打扰日常工作，兼顾数据鲜度与极低风控。

---

## 4. UI 与信息架构设计

### 4.1 桌面端默认视图（`按账号`）

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ 🧭 QuotaPilot   [ 按账号 | 按权益 ]   ● 已同步 2m前   [+ 添加] [⚙] [🌗] [🔒] │
├──────────────────────────────────────────────────────────────────────────────┤
│ ⚠️ 预警：副号 Cloud赠金 $8.00(↻2d清零) · 副号 ↻2d扣费($19.99) [展开/忽略]    │
│ ✨ 推荐：AG·Gemini → 主号(100%) · AG·Claude → 副号(50% ↻1h30m) · Gemini → 主号│
├──────────────────────────────────────┬───────────────────────────────────────┤
│ ● 主号-工作  AI Ultra      $249/月   │ ● 副号-开发  AI Pro         $19.99/月 │
│ work***@gmail.com · 15日扣费 · 🟢2m前│ dev***@gmail.com · 12日扣费 · 🟢14m前│
│ ☁️主力云盘  💼Workspace              │ 🛠️纯工具号                            │
│ ──────────────────────────────────── │ ───────────────────────────────────── │
│ Gemini      ━━━━━━━━━━━━ 100%        │ Gemini      ━━━━━━━━━━━━ 100%         │
│ AG·Gemini   ━━━━━━|─────  50% ↻2h15m │ AG·Gemini   ━━━━━━━━━━━━ 100%         │
│ AG·Claude   ───|────────   0% ↻3h40m │ AG·Claude   ━━━━━━|─────  50% ↻1h30m  │
│ Flow        ━━━━━━━━━─── 18.4k Cr ↻4d│ Flow        ━━━━━━━─────  650 Cr  ↻2d │
│ Cloud 赠金  $72.00 / $100       ↻4d  │ Cloud 赠金  $8.00 / $10         ↻2d │
│ ── 扩展权益 ──────────────────────── │                                       │
│ Veo 视频    ━━━━━━━━━───   4/5  ↻8h  │                                       │
└──────────────────────────────────────┴───────────────────────────────────────┘
```

### 4.2 桌面端集中视图（`按权益`）

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ [ Antigravity · Gemini 池 ]                                                  │
│   ● 主号-工作  推荐   ━━━━━━━━━━━━ 100%                                      │
│   ● 副号-开发         ━━━━━━|─────  50%  ↻2h15m                              │
├──────────────────────────────────────────────────────────────────────────────┤
│ [ Antigravity · Claude/第三方池 ]                                            │
│   ● 副号-开发  推荐   ━━━━━━|─────  50%  ↻1h30m                              │
│   ● 主号-工作         ────────────   0%  ↻3h40m                              │
├──────────────────────────────────────────────────────────────────────────────┤
│ [ Google Flow Credits ]                                                      │
│   ● 主号-工作         ━━━━━━━━━───  18,400 / 25,000 Credits  ↻4d后清零       │
│   ● 副号-开发  临近清零 ━━━━━━━─────   650 / 1,000 Credits   ↻2d后清零       │
├──────────────────────────────────────────────────────────────────────────────┤
│ [ 订阅与账单总览 ]                                                           │
│   ● 主号-工作  AI Ultra   $249.99/月  15日扣费  ☁️主力云盘 💼Workspace       │
│   ● 副号-开发  AI Pro      $19.99/月  12日扣费  🛠️纯工具号                   │
└──────────────────────────────────────────────────────────────────────────────┘
```

### 4.3 手机端（`< 640px`）响应式约束
- 顶栏保留 Logo + `[按账号 | 按权益]` 分段开关 + 折叠操作按钮；预警与推荐合并为可点击展开的单行摘要条（`min-h-[44px]`）。
- 单列卡片内点击任意指标行弹出底部/居中轻量操作 Popover，Popover 内所有状态/步长/调时按钮高度 `>= 40px`。

### 4.4 Pace Tick（时间节奏竖线）与单行交互规范

对具备 `nextResetAt` 且 `windowHours > 0` 的周期池，纯函数计算时间参考比例（实现于 `src/lib/quota/pace.ts`）：

```ts
const remainingMs = Math.max(0, new Date(nextResetAt).getTime() - now.getTime());
const windowMs = windowHours * 3_600_000;
const expectedRemainingPct = clamp(0, 100, (remainingMs / windowMs) * 100);
```

- **正常消耗**：进度条从左侧填充至 `actualPct`（明确标示为 **剩余比例 Remaining %**；满血/充足呈蓝或翠绿，紧张呈琥珀色，限流为玫瑰红），在 `expectedRemainingPct` 位置绘制 `2px` 高对比度竖线；Hover 与浮层均明确显示 **「剩余比例 XX%（按当前剩余时间参考应剩 YY%）」**，避免与「已用 %」混淆。
- **消耗过快提示（对标 CC Switch 珊瑚红预警段）**：当 `actualPct < expectedRemainingPct - 15`，在 `[actualPct, expectedRemainingPct]` 区间叠加半透明珊瑚红提示段，并在 Hover/Popover 显示「消耗偏快（按当前剩余时间参考应剩 YY%）」。
- **防浪费提示**：当 `nextResetAt - now <= expiringSoonHours` 且 `actualPct >= 50` 或 `actualPct > expectedRemainingPct + 15`，在推荐与按权益视图标记 `即将重置 · 优先用`。
- **单行点击 Popover**：点击任意指标行原地弹出轻量浮层（头部标明「剩余比例（Remaining %）：XX%」及「按当前剩余时间参考应剩 YY%」；状态池：4 档快捷 + 精确百分比输入 + `1分钟后`/`+1h`/`+3h`/`+5h`/`设为今日`/`datetime-local`；数值池：内联数字编辑 + 双快捷扣减；底部附「更新来源：自动同步 / 自动复位 / 手动 · 时间」）。

---

## 5. 数据模型平滑演进（`prisma/schema.prisma`）

所有修改均为**向后兼容的增量字段**，严格不引入 `enum` 或 `String[]`：

### 5.1 `Account` 新增字段
- `accountKey String? @unique`：稳定同步匹配键（推荐规范化邮箱小写或自定义同步键，如 `work@gmail.com`）。
- `lastSyncedAt DateTime?`：最近一次外部自动同步成功时间。
- `syncStatus String @default("manual")`：`'manual' | 'synced' | 'stale' | 'needs_login' | 'error'`（由 Zod 约束）。
- `lastSyncError String?`：最近同步异常摘要（如 `Google One 未登录`）。

### 5.2 `QuotaPool` 新增字段
- `percentage Float?`：`0`～`100` 精确剩余百分比。当 `mode === 'status'` 且仅传了 `status` 时，映射默认百分比（`full=100, half=50, low=20, limited=0`）；反之同步传入 `percentage` 时，自动反向推导 `status`（`>=80: full`, `>=35: half`, `>0: low`, `0: limited`），保证 V1 推荐排序与样式完全平滑兼容。
- `windowHours Float?`：周期总时长（小时），用于计算 Pace Tick（例如 `5`、`168`、`24`、`720`）。
- `windowLabel String?`：紧凑窗口标签（例如 `5h`、`7d`、`每日`、`月度`），优先在细条左侧展示以达到 CC Switch 式高密度。
- **多窗口（`5h` + `7d`）建模约定（单池单窗口）**：每条 `QuotaPool` 对应一个独立周期窗口（例如需要同时追踪 `5h` 与 `7d` 时，分别使用独立 `poolKey` 如 `ag_gemini_5h` 与 `ag_gemini_7d`，或保留默认 `ag_gemini` + 按需追加 `7d` 子池），与 CC Switch 界面中逐行展示 `Gemini 5h` / `Gemini 7d` 的样式一一对应，无需引入额外子表。

### 5.3 核心引擎与备份升级规则
- **`applyDueResets`**：到期复位时，除恢复 `status = 'full'` 或 `remainingValue = totalValue` 外，同步将 `percentage` 恢复为 `100`。
- **`recommender.ts`**：优先依据精确 `percentage`（或数值池 `remainingValue / totalValue * 100`）进行排序；在全限流与正常状态下同时供顶部摘要行与「按权益」视图高亮角标复用。
- **`backup/export` & `backup/import`**：升级导出格式为 `schemaVersion: 2`（含新增字段），同时在 `backupPayloadSchema` 中使用 `z.union([backupV1Schema, backupV2Schema])` **100% 兼容导入 V1 旧备份文件**。

---

## 6. 整号批量同步接口契约（`POST /api/v1/quota/sync` & `GET /api/v1/quota/sync/status`）

### 6.1 `GET /api/v1/quota/sync/status`（`X-API-Key` 鉴权）
供 Chrome 扩展设置页测试连通性，返回：
```json
{ "ok": true, "serverTime": "2026-12-11T10:15:00.000Z", "accountCount": 2 }
```

### 6.2 `POST /api/v1/quota/sync`（`X-API-Key` 鉴权）
1. **向后兼容 V1 单池模式**：未传 `mode` 或 `mode: "single"` 时保持原行为不变（支持同时选填 `percentage`）。
2. **新增 V2 整号批量同步模式（`mode: "batch"`）**：

```json
{
  "mode": "batch",
  "accountKey": "work@gmail.com",
  "source": "chrome_extension",
  "account": {
    "defaultName": "主号",
    "emailHint": "work***@gmail.com",
    "chromeProfile": "Work · 蓝标",
    "planTier": "AI Pro",
    "monthlyCost": 19.99,
    "currency": "USD",
    "billingDay": 11
  },
  "syncStatus": "synced",
  "syncError": null,
  "pools": [
    {
      "poolKey": "flow_credits",
      "category": "credits",
      "layer": "core",
      "name": "Google Flow Credits",
      "mode": "numeric",
      "remainingValue": 850,
      "totalValue": 1000,
      "unit": "Credits",
      "quickStep": 50,
      "quickStepSecondary": 100,
      "resetType": "monthly_day",
      "resetDayOfMonth": 11,
      "windowHours": 720,
      "windowLabel": "月度",
      "nextResetAt": "2027-01-11T00:00:00.000+08:00"
    },
    {
      "poolKey": "gemini_web",
      "category": "gemini",
      "layer": "core",
      "name": "Gemini 网页端",
      "mode": "status",
      "percentage": 100,
      "resetType": "rolling_cooldown",
      "cooldownHours": 5,
      "windowHours": 5,
      "windowLabel": "5h"
    }
  ]
}
```

- **Upsert 合并策略（保护用户个性化设置与局部字段）**：
  - 按 `accountKey`（或回退按 `accountId` / `accountName`）查找账号；若不存在则自动创建账号并按 `planTier` 补齐缺失的核心池默认值。
  - 若账号已存在：仅更新本次推送中**显式传入（非 `undefined`）**的客观字段（`planTier`、`monthlyCost`、`currency`、`billingDay`、`emailHint`、`chromeProfile`、`lastSyncedAt`、`syncStatus`、`lastSyncError`）；若扩展遇到 Google Play / Apple App Store / Workspace 账单导致无法解析价格或扣费日而省略该字段，服务端绝不清空用户已有或手动补填的兜底值，且**绝不覆盖 `name`（别名）、`colorTag`、`ecosystemTags` 和 `sortOrder`**。
  - 遍历 `pools[]`：对每个 `poolKey` 执行 `upsert`，写入 `lastUpdatedBy = "api"`，同样仅更新显式传入的字段（如未解析出 `totalValue` 或 `nextResetAt` 则保留原值），同时保持未在本次推送中出现的其他池原封不动。

---

## 7. 「QuotaPilot Auto-Sync」Chrome 扩展架构（`extension/`）

### 7.1 目录结构（纯原生 JS + ES Modules，零构建门槛，直接「加载已解压的扩展程序」）

```text
extension/
├── manifest.json             # Manifest V3（permissions: alarms, storage, tabs/scripting; host_permissions 限定 Google 4 个域名 + 用户配置的 Vercel/本地域名）
├── background.js             # 分层定时调度器（15m 高频 / 6h 低频 / 启动同步）+ 统一打包调用 POST /api/v1/quota/sync
├── popup.html / popup.js     # 绑定 Server URL、API Key、当前 Chrome Profile accountKey、各源状态与「↻ 立即全量同步」按钮
├── parsers/                  # 纯函数 DOM/文本提取解析器（在 src/lib/extension/__tests__/ 同步跑 Vitest 夹具单测）
│   ├── google-one.js         # 解析套餐名(Pro/Ultra/Plus)、价格、币种与下次续费/扣费日
│   ├── google-flow.js        # 解析剩余 Flow Credits、总额与周期刷新提示
│   ├── cloud-billing.js      # 解析 Google Cloud 月度赠金/Credit 余额
│   └── gemini-web.js         # 解析当前登录账号标识与限流提示横幅
└── content/
    └── passive-capture.js    # 用户日常打开上述 4 个页面时被动节流捕获（≥ 60s 去重），即时静默上报
```

### 7.2 采集调度与静默上报流程（零打扰优先）

1. **启动与安装（1 Chrome Profile = 1 Google 账号隔离）**：用户在某个 Chrome Profile 填一次 `Server URL`、`X-API-Key` 和该 Profile 对应的 `accountKey`（如 `work@gmail.com`），点「测试连接」调 `GET /api/v1/quota/sync/status` 验证通过。每次采集前优先核对页面当前激活账号邮箱是否匹配 `accountKey`（若同一 Profile 切到了其他 Google 账号则跳过推送并提示，防止串号）。
2. **采集模式（被动顺手捕获 + 一键同步为主，后台开标签为可配置开关）**：
   - **被动顺手捕获（主力、零打扰）**：平时用户自己打开目标页面时，`passive-capture.js` 在页面渲染稳定 2 秒后仅做纯 DOM/文本提取，并通过 `chrome.runtime.sendMessage` 将结构化结果传回 `background.js`（≥ 60s 节流），由 `background.js` 统一发起 `fetch` 推送至 Vercel API（彻底规避 Google 页面的 CSP / CORS 限制）。
   - **Popup 一键立即同步**：点击扩展图标可对当前或配置的目标源发起一次全量刷新。
   - **后台静默开标签定时同步（可配置开关，默认关闭）**：为避免自动弹后台标签页打扰工作，默认关闭自动打开新标签；用户如开启，可选周期 `>= 60 分钟`（高频源）或仅在 `chrome.runtime.onStartup` 时静默检查低频账单页（`one.google.com/settings` 与 `console.cloud.google.com/billing`，单页超时 ≤ 15s 且串行执行、读完即关）。
3. **Phase 2 解析器分步交付优先级与优雅降级**：
   - **① 第一优先级**：Google Flow（`labs.google/fx/tools/flow`）+ Google One（`one.google.com/settings`）；
   - **② 第二优先级**：Gemini 网页端（`gemini.google.com` 账号校验与限流提示检测）；
   - **③ 第三优先级**：Cloud Billing（`console.cloud.google.com/billing`，多结算账号或未显式展示时优雅降级省略，绝不覆盖已有手动值）。
   - 若页面跳转至 `accounts.google.com` 登录页或检测到 CAPTCHA/人机验证，立即关闭临时标签、标记该源为 `needs_login`，向服务端同步 `syncStatus: "needs_login"` 并在扩展图标显示 `!` 角标，绝不尝试绕过。
   - 考虑到 Google 网页国际化、SPA 动态路由与局部改版，所有解析器在 **Phase 2 编码前需先基于真实登录页面文本/DOM 快照补充夹具（Fixtures）**，同时兼容中英文文案并配备可降级策略。

---

## 8. 分期实施计划（2 个独立阶段）

- **Phase 1：数据库演进 + 批量同步接口 + CC Switch 风格极简高密度 UI 重构**
  1. `prisma/schema.prisma` 增量加字段并推送本地与云端 Supabase PostgreSQL。
  2. 实现 `src/lib/quota/pace.ts`（Pace Tick 计算）、升级 `reset-engine.ts` / `recommender.ts` / `alerts.ts` / `backup`（V1+V2 兼容）及 `POST /api/v1/quota/sync`（Batch Upsert）+ `GET /api/v1/quota/sync/status`，补齐 Vitest 单测。
  3. 全面重构前端主面板为 CC Switch 风格高密度单行进度条 + Pace Tick + `[按账号 | 按权益]` 双视角 + 单行点击轻量浮层，保留全部 V1 功能并推送部署至 Vercel 验收。
- **Phase 2：Chrome Auto-Sync 自动同步扩展（按优先级分步交付）**
  1. 搭建 `extension/` MV3 骨架（`background.js` 统一网络层 + `passive-capture.js` 消息桥 + 可配置静默定时开关 + Popup 测试连通与立即同步）。
  2. 分步实现并配夹具单测：① Google Flow + Google One → ② Gemini 限流检测 → ③ Cloud Billing，实机加载验证全链路自动刷新。

---

## 9. 已锁定决策与留给实现工程师的自主项

- **已由用户确认的决策**：
  - 保留全部 V1 功能，不裁剪；视觉与表达全面向 CC Switch 风格看齐，明确标注「剩余比例（Remaining %）」与“按当前剩余时间参考应剩 XX%”。
  - 默认「按账号」紧凑看板 + 顶部 `[ 按账号 | 按权益 ]` 切换；单行点击弹出轻量浮层；Antigravity `5h / 7d` 采用单池单窗口建模并继续保留轻量 Popover 兜底与同步 API。
  - Phase 2 Chrome 扩展以「被动顺手捕获 + 一键同步为主、后台开标签为可配置开关（默认关闭）」，`passive-capture.js` 仅发消息交 `background.js` 统一上报，按 Flow/One → Gemini → Cloud 优先级推进；**当前先实施 Phase 1**。
- **留给实现工程师决定的细节**：
  - 细进度条与 Pace Tick 的具体 Tailwind 色板微调（保持亮/暗双主题清晰对比度）。
  - Chrome 扩展可配置后台标签队列的并发节流与超时回收时长（单页超时 ≤ 15 秒、串行执行）。
  - V2 JSON 备份文件名与提示文案微调。
