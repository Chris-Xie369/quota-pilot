# QuotaPilot 桌面轻常驻面板（双环领航舱 · Radar Telemetry HUD）设计文档

- **日期**：2026-12-11
- **状态**：待确认（Brainstorming 设计阶段定稿稿）
- **适用平台**：Windows 10/11、macOS（Apple Silicon / Intel）+ 现有 Vercel + Supabase 云端只读/手机端视角

---

## 1. 项目定位与设计意图（Intent & Why）

1. **解决核心痛点**：
   - 彻底摆脱当前版本依赖本地 `pnpm dev` 黑窗常驻、必须打开浏览器标签页查看的沉重体验。
   - 跳出 CC-Switch “仅关注编码额度且每次只看当前单一活跃账号”的局限，让个人多账号用户通过点击系统托盘/菜单栏图标或按下全局快捷键，在 `< 50ms` 内唤出悬浮驾驶舱，**一屏零翻页纵览所有 Google 账号的完整真实额度与订阅权益**。
2. **覆盖范围**：
   - **Gemini 网页端**：当前用量（5h）与每周限额（7d）+ 精确重置倒计时 + Pace Tick 消耗参考线。
   - **Google AI Credits**：`https://one.google.com/ai/credits` 实时积分余额（替代易停留在新手引导页的 Flow 页面），并兼容展示既有 `flow_credits` 记录。
   - **Google One 订阅与账单**：真实会员等级（Ultra / Pro / Plus / Free）、月费/周期、续费倒计时（及运营商/商店代付状态）。
   - **Google Cloud Billing**（可选）：月度赠金剩余额度。
   - **Antigravity 4 桶**：Gemini 5h / Gemini 每周 / Claude & 第三方 5h / Claude & 第三方每周。
3. **本机优先，云端异步（Local-first + Async Cloud Sync）**：
   - 桌面端读写本机原子缓存，`< 5ms` 首屏直出、免口令，不因外部网络波动阻塞弹出或刷新。
   - 每次本机状态更新后，后台防抖异步同步至现有 Vercel + Supabase（`POST /api/v1/quota/sync`），手机或异地打开线上页面即可查看（接受数秒级异步延时）。

---

## 2. 目标、非目标与反目标（Goals / Non-Goals / Anti-Goals）

### Goals（必须达成）
- **极致轻量与秒开**：基于 Tauri v2 + 原生系统 WebView（Windows Edge WebView2 / macOS WKWebView），单安装包目标约 ~10MB、常驻内存约 35–50MB、面板弹出 `< 50ms`。
- **零重型运行时依赖**：桌面端运行不依赖本地 Node.js、Next.js 或 Playwright；Rust 后台直接通过 Chrome DevTools Protocol（CDP）WebSocket 并行拉取多账号真实页面。
- **采集显著提速**：最多 3 账号并行无头采集 + CDP 拦截图片/字体/视频/埋点请求，全量刷新压缩至秒级。
- **Antigravity 零点击无感上报**：支持一键配置官方 `agy` CLI `statusLine` 与 Antigravity `Stop` Hook，通过本地收件箱文件 + 系统文件监听自动入库，无需反复点按同步按钮。
- **视觉辨识度与双端复用**：落地已选定的「③ 双环领航舱 · Radar Telemetry HUD」设计，且核心 React HUD 组件与计算纯函数与现有 Vercel 云端查看页复用。
- **登录态无缝继承**：桌面端直接沿用本机已有 Chrome 隔离登录目录（Windows `%LOCALAPPDATA%\QuotaPilot\profiles\<accountId>`），已登录账号零重登。

### Non-Goals（明确不做）
- **严禁违规逆向与越权读写**：严禁冒充 Antigravity 私有 OAuth 客户端凭据、探测或调用未公开本地 RPC/进程内存、或读取/覆盖/篡改系统钥匙串 `gemini:antigravity`。
- **不做内嵌 WebView 登录**：Google 登录受严格风控拦截，交互登录必须拉起本机系统 Chrome / Edge 独立窗口完成。
- **不做重型 Electron 打包**：不随应用捆绑整套 Chromium。
- **不做多用户 SaaS**：坚持个人单用户多账号定位。

### Anti-Goals（绝不允许出现的失败形态）
- 需要用户手动打开控制台、终端黑窗或运行脚本才能常驻使用。
- 页面上继续混入未采集到却写死的“手动预设”假数据（如 `$10` / `1k Cr` / `100 CU`），混淆真实可信度。
- 切换 Antigravity 登录账号时把 A 账号额度串写到 B 账号。
- 云端接口超时或 Vercel 未配置密钥时导致桌面端卡顿、阻塞或弹出报错中断主流程。

---

## 3. 硬约束与合规边界（Constraints）

1. **`AGENTS.md` 工程红线**：
   - 数据库双兼容：`prisma/schema.prisma` 禁用 `enum` 与 `String[]`，枚举与数组结构统一由 `src/types/quota.ts` + `src/lib/validators.ts`（Zod）约束。
   - 核心计算逻辑纯函数化：自动复位、智能选号、防浪费预警、Pace Tick 及双环汇总纯函数统一置于 `src/lib/quota/`，保持零 UI 依赖并配套 Vitest 单测。
   - 服务端读取必做复位校验：任何 Next.js SSR/API 读取接口（含同步前）必须先调用 `applyDueResets()`。
   - 鉴权边界清晰：除 `/unlock`、`/api/auth/*`、`/api/health`、`/api/v1/quota/sync`（走 `X-API-Key`）外，云端页面与业务 API 均受 `APP_PASSCODE` 会话保护；禁止向客户端暴露任何服务端密钥。
   - 移动端线上查看兼容：手机端触控交互控件高度维持 `>= 40px`。
2. **Antigravity 多账号合规边界**：
   - 仅使用 Antigravity 官方公开机制：
     1. `agy` CLI `statusLine` 官方载荷（由 CLI 主动通过 `stdin` 传出，包含 `email`、`plan_tier`、`quota`）；
     2. 官方 `Stop` Hook 触发后静默调用公开命令 `agy usage --json` 与 `agy -p "/credits" --output-format json`。
   - 受 Google 官方单会话机制限制，未经切号且未通过 `statusLine` 上报的其余非活跃 Antigravity 账号，**保留最近一次真实快照并诚实标注时间（如“快照 2天前”）**，同时依据 `nextResetAt` 在本地到达重置点后自动复位至满血。
3. **隐私脱敏**：仓库所有文档、测试样例与截图占位均使用脱敏示例邮箱（如 `alpha@gmail.com`、`dev@gmail.com`、`studio@gmail.com`），禁止提交任何真实个人邮箱或凭据。

---

## 4. 方案对比与最终选型（Approaches）

| 维度 | 方案 A：Tauri v2 原生托盘 + Rust CDP + 共享 React HUD（**已选定**） | 方案 B：Electron 轻托盘（全 TypeScript） | 已排除方案：本地 Next.js + `--app` 浏览器窗口 / 双原生分开重写 |
| --- | --- | --- | --- |
| 包体与常驻内存 | 安装包 ~10MB；常驻 ~35–50MB | 安装包 ~120–150MB；常驻 ~160–220MB | 本地 Node/Next.js 重且冷启慢；双原生（WinUI + Swift）双倍维护成本 |
| 弹出速度与托盘体验 | 系统原生托盘/菜单栏，`< 50ms` 秒弹，macOS 可隐藏 Dock | 原生托盘支持完整，冷启略重 | 无真托盘常驻与轻量快捷键呼出体验 |
| 采集架构 | Rust 直连 Chrome CDP WebSocket 并行 + 屏蔽静态资源，零 Node/Playwright 依赖 | 复用 Node Playwright，但仍需起外部 Chrome | 串行 Playwright，慢且重 |
| Win / macOS 双端 | 一套代码；Win 本机编译 `.exe/.msi`，macOS 在 Mac 或 CI 构建 `.dmg` | 一套代码跨双端构建 | 无法共享界面代码或系统集成割裂 |
| 选型结论 | **最符合“极致轻量快速、Win+macOS 一致、零多余运行环境”要求** | 作为纯 TS 备选未选用 | 彻底放弃 |

---

## 5. 视觉与交互规格：③ 双环领航舱 · Radar Telemetry HUD

视觉风格以已确认的 `cockpit-mockups.html` 中「③ 双环领航舱 Radar Telemetry HUD」为准，遵循以下精确布局与行为约定：

### 5.1 窗口形态与 OS 集成
- **尺寸与自适应高度**：默认宽 `500px`；高度随账号数量紧凑自适应约 `360px–540px`（1–4 个账号完整一屏零纵向滚动；5 个及以上账号仅中间账号列表区开启简洁滚动，顶栏与底轨始终固定）。
- **定位与显隐**：
  - **Windows**：点击任务栏托盘图标后在托盘区域上方贴边弹出（多屏场景按图标所在屏幕工作区裁剪防溢出）。
  - **macOS**：设置 `ActivationPolicy::Accessory`（仅驻留顶部菜单栏，不占 Dock 图标），点击状态栏图标在下方贴边弹出；状态栏支持显示紧凑文案（如 `QP 86%`，表示当前最低健康核心池或最紧迫提醒余量，可在设置开关）。
  - **自动收起与置顶**：失去焦点时自动隐藏至托盘；点击顶栏 `Pin` 图标切换为置顶常驻模式（再次点击或按 `Esc` 恢复）。
- **全局快捷键**：默认 Windows `Alt+Q` / macOS `Option+Q`（一键显示/聚焦或收起面板），可在设置面板自定义或关闭。

### 5.2 视觉层级结构（自上而下）
1. **顶部 2px 青色地平线光带 + `42px` 领航建议栏**：
   - 左：QuotaPilot 自定义地平线雷达矢量徽标 + `领航建议` 标题 + 最多 2 枚一键复制邮箱推荐胶囊（如 `Gem→备用号`、`AG→主力号`，临期优先消耗项采用琥珀色高亮；点击即复制对应 Google 邮箱并在面板内弹出 2s 轻提示）。
   - 右：4 枚紧凑工具按钮——`↻`（并行刷新全部真实源，运行中旋转并显示耗时）、`+`（拉起本机可见 Chrome 窗口登录添加账号）、`Pin`（置顶开关）、`⚙`（内嵌设置抽屉开关）。
2. **`30px` 维度筛选条**：
   - 左侧 4 态切换：`[ 总览 | Gemini | Antigravity | 权益账单 ]`。
   - 右侧图例：`外环7d · 内环5h`（暗夜主题以青/翠绿磷光区分）。
3. **账号遥测列表（每行约 `86–96px`，只呈现真实数据源）**：
   - **左区：`48×48px` 双同心微环仪表（`DualRingGauge`）**：
     - 外环（7d 周窗口健康度）：取该账号所有已启用且已真实同步的周级池（`gemini_weekly`、`ag_gemini_weekly`、`ag_claude_weekly`）剩余百分比的**最小值**；若账号尚未有任何周级池，回退为 5h 池最小值（均无时显示中性灰 `100%`）。
     - 内环（5h 滚动窗口健康度）：取所有已真实同步的 5h 池（`gemini_web`、`ag_gemini`、`ag_claude`）剩余百分比的**最小值**；若无 5h 池则与外环同值。
     - 中心数字：`tabular-nums` 加粗显示当前核心池瓶颈最小值（即 `min(外环, 内环)`）；存在临期余量或瓶颈 `< 35%` 时切换琥珀强调，`<= 15%` 切换玫瑰红警示。
   - **中区：身份栏 + 真实额度条**：
     - 身份栏：账号名称 + 可点击复制的邮箱 + 套餐徽章（`Ultra` / `Pro` / `Plus` / `Free`）+ 右对齐同步状态（AGY 当前在用账号显示绿点 `● 实时`，非活跃账号显示 `快照 X小时前`；若该账号浏览器登录态失效 `needs_login`，直接显示琥珀色 `需重登` 快捷按钮，点一下弹 Chrome 恢复登录）。
     - 进度条区（随筛选条切换显示 Gemini / Antigravity 真实池，总览同时展示已真实同步的 Gemini 5h/7d 与 Antigravity Gem/Cld 核心条）：`6px` 细条、真实消耗进度 + 红色超耗偏差段（`remainingPct < expectedRemainingPct - 15`）+ 白色 `2px` Pace Tick 竖线 + 右对齐 `%` 与紧凑重置倒计时 `↻4h38m`。
     - **交互细节**：点击任一进度条行，在该账号下方或面板底部展开内联 **Telemetry Detail Bar**，明确写明 `剩余 XX% · 按当前剩余时间参考应剩 YY% · 状态判定`，并附带轻量的手动微调入口（如 Antigravity 非实时核对或清理旧池）。
   - **右区：`96px` 权益账单叠排（总览/Gemini/AG 视图）**：
     - 自上而下显示：`AI Credits` 翠绿胶囊（无数据/0 则灰显 `—`）、`Cloud $XX`、续费倒计时（`<= 7 天` 琥珀高亮）或 `运营商代付`。
     - 切换到 **`权益账单`** 标签时，中/右区域合并展开为整齐的 3 格卡片（`AI Credits`、`Cloud 赠金`、`订阅周期与月费`），方便核对每个账号的全部权益与到期日。
4. **`28px` 底部状态轨**：
   - 左：Antigravity 自动桥接状态——已开启且收到过事件时显示绿点与当前活跃邮箱（如 `AGY Hook · dev@gmail.com`）；未安装 Hook 时显示一键操作按钮 `开启 AGY 自动上报`；收到未绑定邮箱的 `Stop` 快照时显示 `绑定当前 AGY 号` 防串号选择器。
   - 右：异步云端同步状态（如 `云端 · 2m前` / `同步中` / `仅本机`）与快捷键提示 `Alt+Q` / `⌥Q`。
5. **皮肤主题**：默认 **暗夜驾驶舱（`#0D1119`）**，支持在设置抽屉切换 **极简浅色（`#F6F8FB`）** 或跟随系统。

### 5.3 支持的交互与写操作边界
- **桌面端交互（`src/components/hud/` + `store.rs`）**：
  - 核心操作：一键复制推荐邮箱或账号邮箱、切换 `[ 总览 | Gemini | Antigravity | 权益账单 ]` 维度、点击任一进度条展开 **Telemetry Detail Bar**；
  - 轻量管理与校准：账号重命名 / 换色标 / 拖拽或上下排序 / 删除账号；行内展开微调池状态、百分比、数值余量或重置倒计时；忽略防浪费或续费预警；在设置抽屉内执行「清理所有手动预设项（`lastUpdatedBy === "manual"`）」、主题切换、快捷键配置、AGY 自动上报开关、JSON 备份导入/导出。
- **云端 Vercel / 手机端（`src/app/page.tsx`）**：
  - `[设计默认决策]` 使用统一响应式 **`RadarTelemetryHud`** 完全替换现行桌面宽屏散列 `DashboardShell` 主视图，让手机端、电脑网页端与桌面悬浮窗视觉一致，且手机端所有可点击控件维持 `>= 40px` 触控高度；原有 `/unlock`、设置弹窗（JSON 备份导出/导入、阈值配置、面板锁定）及底层 `/api/accounts/*`、`/api/pools/*` REST 接口保留可用。

---

## 6. 技术架构与核心机制

### 6.1 仓库模块布局（Monorepo）

```text
quota-pilot/
├── prisma/
│   └── schema.prisma                 # Account 新增 billingProvider String?（SQLite/Postgres 双兼容）
├── src/
│   ├── lib/quota/
│   │   ├── hud-metrics.ts            # 新增：双环外环/内环/瓶颈 + Credits 优先级归并纯函数
│   │   ├── pace.ts / recommender.ts  # 复用：Pace Tick、智能选号、排序优先级
│   │   ├── alerts.ts / reset-engine.ts
│   │   └── sync-service.ts           # 扩展：支持 snapshot_sync 全量同步 + ai_credits + billingProvider
│   ├── app/api/v1/quota/sync/        # 扩展：GET 拉取状态（X-API-Key）+ POST snapshot_sync / batch
│   ├── components/hud/               # 新增：Win/macOS 桌面与 Vercel 云端共享 HUD 组件库
│   └── app/                          # Next.js App Router（云端/手机端统一渲染 components/hud）
├── extension/parsers/
│   ├── google-ai-credits.js          # 新增：解析 https://one.google.com/ai/credits
│   ├── google-one.js                 # 增强：提取 billingProvider（Jio / Apple / Google Play 等代付方）
│   ├── gemini-web.js / cloud-billing.js / google-flow.js
│   └── index.js                      # 导出统一 parsePageSnapshot + SOURCE_META
├── scripts/
│   └── build-parser-bundle.mjs       # 将 extension/parsers 打包为无依赖 IIFE JS（供 Rust CDP 注入）
└── desktop/                          # 新增：Tauri v2 轻桌面端
    ├── package.json
    ├── vite.config.ts
    ├── src/                          # React 19 + Tailwind v4 桌面入口（封装 Tauri invoke/listen）
    └── src-tauri/
        ├── Cargo.toml
        ├── tauri.conf.json
        ├── resources/parsers-bundle.js
        └── src/
            ├── main.rs               # CLI 参数模式（--report-agy-statusline / --report-agy-stop）或 GUI 托盘启动
            ├── tray.rs               # Win 托盘 / macOS 状态栏 + Accessory 策略 + 菜单
            ├── window.rs             # 贴边弹窗定位、失焦隐藏、Pin、全局快捷键
            ├── store.rs              # 本地原子 JSON 状态库 + 自动复位 + 历史占位池清理 + 首次迁移
            ├── cdp_collector.rs      # Chrome/Edge 探测 + 可见登录 + 并行无头 CDP 采集
            ├── agy_bridge.rs         # AGY statusLine/Hooks 安装卸载 + Inbox 文件监听 + 防串号路由
            └── cloud_sync.rs         # 3s 防抖后台异步推送到 Vercel /api/v1/quota/sync
```

### 6.2 本地持久化目录、首次迁移与清理规则
- **根目录路径**：
  - **Windows**：`%LOCALAPPDATA%\QuotaPilot\`
  - **macOS**：`~/Library/Application Support/QuotaPilot/`
- **目录文件**：
  - `state.json`：当前所有账号、`QuotaPool` 快照、云同步状态时间戳、待绑定 AGY 暂存快照。
  - `config.json`：快捷键、主题、自动刷新间隔（默认 `60m`）、并发上限（默认 `3`）、是否开启 Cloud Billing、是否启用菜单栏实时余量显示、`cloudSyncUrl`、`cloudSyncApiKey`、`agyBoundAccountId`。（若检测到旧版 `collector-config.json` 存在则自动导入其 `autoRefreshEnabled` / `intervalMinutes` / `includeCloudBilling` / `agyBoundAccountId`）
  - `agy-inbox.json`：来自官方 `statusLine` / `Stop` Hook 的最新原始报文收件箱。
  - `profiles/<accountId>/`：各 Google 账号完全隔离的本地 Chrome 用户数据目录（沿用既有 UUID 命名格式，不破坏旧会话）。
- **首次启动无 `state.json` 时的平滑迁移流程** `[设计默认决策]`：
  1. macOS 若检测到历史 `~/.quotapilot/profiles` 且目标目录为空，自动迁移至 `~/Library/Application Support/QuotaPilot/profiles/`；
  2. 若 `config.json` 中已配置 `cloudSyncUrl` 与 `cloudSyncApiKey`，优先调用 `GET /api/v1/quota/sync` 拉取云端账号清单写入 `state.json`（保留原 UUID 从而与本机 `profiles/<uuid>` 自动对齐）；
  3. 若未配置云端且本地检测到已有 `profiles/<uuid>/` 目录（即使尚未关联到 `state.json`），自动在后台触发一轮静默无头 CDP 探测，从各个 `profiles/<uuid>` 恢复邮箱、套餐与实时额度，并以原 `<uuid>` 建号入库，确保用户历史登录态零丢失。
- **清理历史占位池精确规则** `[设计默认决策]`：
  - 设置中的「仅保留真实采集项 / 清理手动预设」按钮将精准移除所有 `lastUpdatedBy === "manual"` 的额度池记录，**严格保留** `lastUpdatedBy === "api"`（自动采集）与 `lastUpdatedBy === "auto_reset"`（由真实额度到期自动复位）的池；清理后自动触发一次异步云同步，将清理结果同步到 Supabase。
- **原子写入与自动复位**：所有本地 JSON 写入采用 `*.tmp` + `rename` 原子替换；每次从 `store.rs` 读取状态前均运行等价于 `reset-engine.ts` 的到期复位逻辑（含 `5h`/`168h` 滚动重置与按月续期复位）。

### 6.3 Rust 原生 Chrome CDP 并行采集引擎（`cdp_collector.rs`）
1. **浏览器发现**：支持 Windows（Chrome x64/x86/LocalAppData、Edge）与 macOS（`/Applications/Google Chrome.app`、`/Applications/Microsoft Edge.app`）及环境变量覆盖。
2. **添加 / 重登账号（交互式可见窗口）**：
   - 当用户点击 `+` 或账号上的 `需重登` 时，为该账号分配/复用隔离目录 `profiles/<accountId>`，启动**真实可见 Chrome 窗口**直达 `https://gemini.google.com/usage` 并绑定本地随机空闲 CDP 调试端口。
   - Rust 后台每 `1s` 通过 CDP `Runtime.evaluate` 检测页面是否已登录完成且获取到真实账号邮箱（`extractDetectedEmail`）或额度元素；确认已登录后自动在同一进程内静默完成剩余数据源采集，随后关闭窗口并将邮箱精准归一化绑定为 `accountKey`。
   - 为避免登录窗口干扰，若用户在登录页前自行关闭窗口则礼貌中止并保持 `needs_login` 状态，绝不写假数据。
3. **并行静默采集流程（`刷新全部` / `单号刷新` / 定时刷新）**：
   - 使用信号量控制并发度（默认最多同时 **3 个账号**并行，防止单机内存尖峰；100% 各自独立 `--user-data-dir`，Cookie 绝不串号）。
   - 每个账号任务启动带 `--headless=new --mute-audio --disable-gpu` 的无头进程，连接 CDP WebSocket 后：
     1. 调用 `Network.enable` 与 `Network.setBlockedURLs`，拦截 `*.png`、`*.jpg`、`*.jpeg`、`*.webp`、`*.gif`、`*.svg`、`*.woff`、`*.woff2`、`*.ttf`、`*.mp4`、字体与统计埋点域名，只保留 HTML/CSS/核心 JS 与接口请求。
     2. 单账号顺序访问数据源页面（单页面加载完等待 DOM 稳定 `600ms–1200ms`，单源上限 8s，单账号总超时 25s）：
        - `https://gemini.google.com/usage` → 提取 `gemini_web`（5h）、`gemini_weekly`（7d）、账号邮箱与顶栏套餐；
        - `https://one.google.com/ai/credits` → 提取 `ai_credits` 剩余 AI Credits 余额与重置/购买提示；
        - `https://one.google.com/settings?expand=upgrade` → 提取真实订阅档位、月费金额、币种、续费日期或运营商/应用商店代付状态；
        - （仅设置开启时）`https://console.cloud.google.com/billing` → 提取赠金剩余。
     3. 若某页出现 Google 登录门 / 验证码页，立即标记该账号 `syncStatus: "needs_login"`，保留既有已同步池、只更新状态提示。
     4. **诚实解析校验**：沿用 `parsers-bundle.js` 的标准输出结构，只有在至少提取到 1 个真实额度池或订阅字段时才更新为 `synced`；若 0 字段命中，返回结构化诊断警告。

### 6.4 Google AI Credits、Google One 代付与合并规则
- **Google AI Credits 解析器（`extension/parsers/google-ai-credits.js`）**：
  - 纳入 `SOURCE_META` 核心采集列表（与 `gemini_web`、`google_one` 同优先级；`google_flow` 保留作可选/兼容解析，不再作为默认强依赖页）。
  - 解析目标 `https://one.google.com/ai/credits`：提取剩余 AI Credits 数字（支持 `"剩余积分"`、`"Available credits"`、`"AI credits"` 等中英文格式），输出标准化 `QuotaPool`：`poolKey: "ai_credits"`、`category: "credits"`、`layer: "core"`、`name: "AI Credits"`、`mode: "numeric"`、`unit: "Credits"`、`resetType: "monthly_day"`。
- **Credits 徽章归并规则（`hud-metrics.ts`）** `[设计默认决策]`：
  - 每个账号右侧的 `AI Credits` 徽章按固定优先级取唯一真源展示：`ai_credits`（来自 `one.google.com/ai/credits`） → `ag_ai_credits`（来自 `agy` Credits） → `flow_credits`（仅当尚未采集到前两者时作向下兼容回退），避免同一账号同时出现两份重复积分数字。
- **运营商 / 商店代付持久化（`prisma/schema.prisma`）** `[设计默认决策]`：
  - 在 `prisma/schema.prisma` 的 `Account` 模型新增标量可空字段 `billingProvider String?`（无 `enum`、无 `String[]`，完全符合 `AGENTS.md` 双库兼容红线；同步补充 `AccountDto` 与 `syncQuotaBatchSchema` / `syncSnapshotSchema`）；
  - `extension/parsers/google-one.js` 在识别到 `由 Jio 提供`、`managed through Apple`、`billed through Google Play` 等第三方代付文案时提取归一化 `billingProvider`（如 `"Jio"`、`"Apple App Store"`、`"Google Play"`、`"运营商代付"`），HUD 与云端权益栏据此展示 `代付 · Jio` / `运营商代付`。

### 6.5 Antigravity 零点击官方桥接（`agy_bridge.rs`）与精确契约
1. **复用自身二进制作为极轻上报命令（零外部脚本解释器）**：
   - 在 `desktop/src-tauri/src/main.rs` 最前端拦截两个 CLI 标记（不初始化 GUI/WebView，耗时 `< 15ms` 完成写入即退出）：
     - `quotapilot --report-agy-statusline`：从 `stdin` 读取 `agy` CLI 传来的官方 `statusLine` JSON，原子写入 `agy-inbox.json`（`source: "statusline"`）。
       - **官方 `statusLine` `stdin` 精确字段契约**：
         - `email?: string`（当前活跃账号邮箱）
         - `plan_tier?: string`（如 `"Pro"` / `"Ultra"` / `"Plus"` / `"Free"`，映射到 `PlanTier`）
         - `quota?: Record<string, { remaining_fraction?: number; remaining_amount?: number; reset_time?: string; reset_in_seconds?: number; disabled?: boolean }>`：其中 `remaining_fraction` 为 `0..1` 浮点比例（换算 `percentage = round(clamp(f, 0, 1) * 100)`）；支持映射官方 4 个标准桶 `gemini-5h` → `ag_gemini`、`gemini-weekly` → `ag_gemini_weekly`、`3p-5h` → `ag_claude`、`3p-weekly` → `ag_claude_weekly`；`reset_time` 为 ISO8601 UTC 字符串（若为 1970/1971 哨兵值则置为 `null`）。
     - `quotapilot --report-agy-stop`：`[设计默认决策]` 仅静默执行公开命令 `agy usage --json`（超时 8s，零 token 且耗时短），将 4 个标准桶（`command.data.groups[].buckets[]`）连同时间戳原子写入 `agy-inbox.json`（`source: "stop_hook"`）。AI Credits 统一由 Chrome CDP 采集 `one.google.com/ai/credits`，不再在每次对话结束额外起一次 `agy -p "/credits"`。
2. **一键安全配置 / 一键卸载精确 JSON 结构**：
   - **`~/.gemini/antigravity-cli/settings.json`**（安装前备份为 `settings.json.quotapilot.bak`，保留其余所有键）：
     ```json
     {
       "statusLine": {
         "type": "command",
         "command": "\"<quotapilot-exe-path>\" --report-agy-statusline",
         "stack_with_default": true
       }
     }
     ```
     （若用户原本配置了自定义 `statusLine.command` 且非 QuotaPilot，默认提示保护不强覆盖；仅在空或经用户确认时写入，停用时按备份恢复或仅删除 QuotaPilot 自有 `statusLine`。）
   - **`~/.gemini/config/hooks.json`**（安装前备份为 `hooks.json.quotapilot.bak`，按具名键追加，保留其他 Hook/插件）：
     ```json
     {
       "quotapilot-agy-sync": {
         "Stop": [
           {
             "type": "command",
             "command": "\"<quotapilot-exe-path>\" --report-agy-stop",
             "timeout": 15
           }
         ]
       }
     }
     ```
     停用时仅删除 `"quotapilot-agy-sync"` 顶层键，完全不影响其他规则或插件 Hook。
3. **文件监听与离线补收**：
   - 主托盘进程启动时先读一次 `agy-inbox.json`（确保应用未开期间产生的新快照启动即补收），随后使用 OS 原生文件事件监听 `agy-inbox.json` 变更（**不占用任何本地 TCP 端口、不触发防火墙弹窗、空载 0% CPU**）。
4. **严格防串号规则**：
   - 收到带 `email` 的 `statusLine` 上报：精确按 `normalizeAccountKey(email)` 匹配本地账号（不存在时自动建号），直接更新该账号的 Antigravity 4 桶，同时自动将 `activeAgyAccountId` 切换为该账号并标为 `● 实时`。
   - 收到不带 `email` 的 `Stop` Hook 上报：
     - 若配置中已有用户明确确认的 `agyBoundAccountId`（或此前 `statusLine` 已确认过唯一活跃号），则仅写入该绑定账号，其他账号保持上次快照不受污染；
     - 若 `agyBoundAccountId` 为空（尚未确认当前登录的是哪个号），先暂存至 `pendingAgySnapshot`，并在面板底轨亮起轻提示「检测到本机 Antigravity 新数据，点此绑定当前账号」，用户选定后立即落盘。

### 6.6 异步云同步扩展契约与安全边界（`cloud_sync.rs` + `/api/v1/quota/sync`）
- **单向可选**：不配置 `cloudSyncUrl` / `cloudSyncApiKey` 时，桌面端完全离线纯本机运行，不发出任何外网同步请求。
- **扩展 API 契约（均走 `X-API-Key` 鉴权，向下兼容旧版 `mode: "batch"` 与 `single`）** `[设计默认决策]`：
  - **`GET /api/v1/quota/sync`**：校验 `X-API-Key` 后执行 `applyDueResets()`，返回 `{ ok: true, serverTime, settings, accounts }`，专供桌面端首次冷启动从 Supabase 拉取已有账号清单与 UUID 映射。
  - **`POST /api/v1/quota/sync` 新增 `mode: "snapshot_sync"`（`syncSnapshotSchema`）**：
    - 接收桌面端完整本地真相数组 `accounts[]`（含 `id` / `accountKey` / `name` / `colorTag` / `sortOrder` / `planTier` / `billingProvider` / `monthlyCost` / `currency` / `billingDay` / `lastSyncedAt` / `syncStatus` / `pools[]`）以及布尔开关 `pruneMissingPools: true`、`pruneMissingAccounts: true`；
    - 在单次 Prisma 事务中同步更新各账号元数据、按 `poolKey` upsert 真实池并清理桌面端已删除的占位池/已删除账号，让桌面端删号、改名、配色与“清理历史占位池”完整同步至手机端。
- **防抖与容错**：每次本机采集完成、AGY 入库或本地编辑后触发 **3 秒防抖**，后台异步 POST `snapshot_sync`（超时 `10s`）。失败仅记录于本地 `lastCloudSyncError` 并在底栏以灰色小字提示（如 `云端离线`），绝不阻塞桌面弹出、刷新或日常使用。

### 6.7 跨平台构建与分发
- **Windows**：本机安装依赖后直接执行 `pnpm --dir desktop tauri build`，生成轻量化 `.msi` 与 NSIS `.exe` 安装包（支持设置勾选“开机自启”，通过 `tauri-plugin-autostart` 实现）。
- **macOS**：仓库新增 `.github/workflows/desktop-release.yml`（或直接在 macOS 本机执行同条 `pnpm --dir desktop tauri build` 命令），在 `macos-latest` Runner 上构建 Universal / Apple Silicon `.dmg`（内部同样调用 `Cargo` + `tauri-build`，无需改动业务代码）。

---

## 7. 设计阶段默认决策（供审核核对）

以下细节在未增加额外打扰的前提下按行业最佳实践做了默认决定，如有异议可直接调整：
1. `[设计默认决策]` **全局快捷键默认设为 Windows `Alt+Q` / macOS `Option+Q`**，并在设置面板支持重绑或关闭，避免与系统剪贴板/截图/IDE 常用快捷键冲突。
2. `[设计默认决策]` **并行刷新上限设为 3 账号并发**（3 个主流账号恰好一轮同时拉完，且避免同时拉起过多无头浏览器占满内存）。
3. `[设计默认决策]` **云端 Vercel 同步维持“桌面推、手机看（异步全量快照覆盖）”**：扩展 `/api/v1/quota/sync` 支持 `GET` 拉取与 `POST snapshot_sync`，让桌面删号/改名/清理占位池无缝同步至手机端，同时以本机为唯一真源避免双向冲突。
4. `[设计默认决策]` **AI Credits 采集切至 `https://one.google.com/ai/credits`**（归并优先顺序 `ai_credits` → `ag_ai_credits` → `flow_credits`），并新增 `Account.billingProvider` 持久化运营商/商店代付方。
5. `[设计默认决策]` **使用 QuotaPilot 主程序自身的 CLI 模式响应 Hook**：`--report-agy-statusline` 接收完整官方 `stdin` JSON；`--report-agy-stop` 仅执行轻量 `agy usage --json`（不额外触发 `/credits` 耗时调用），零外部 Python/Node 解释器。
6. `[设计默认决策]` **网页端 `src/app/page.tsx` 替换为响应式 `RadarTelemetryHud`**：让手机/云端与桌面端体验一致，同时保留 JSON 备份与轻量弹窗微调能力；首次启动无 `state.json` 时优先从云端拉取或自动静默扫回本地已有 `profiles/<uuid>` 登录态。

---

## 8. 验证与验收标准（Verification Plan）

1. **核心算法与解析器单测（`pnpm test`）**：
   - 新增 `hud-metrics.ts` 单元测试（覆盖双环外环/内环取最小值、空池回退、临期/瓶颈色态阈值）；
   - 新增 `google-ai-credits.js` 单元测试（覆盖中英文余额格式、登录门拦截、无匹配降级）；
   - 保证现有 `auth`、`reset-engine`、`sync-validators`、`mapper`、`recommender`、`alerts`、`pace`、`parsers` 全部通过。
2. **Rust 引擎与桥接单测（`cargo test`）**：
   - 本地原子读写 + 跨边界到期自动复位测试；
   - `agy_bridge` 防串号路由测试（带 email 精确入库、无 email 未绑定暂存、绑定后落盘）及 `settings.json` / `hooks.json` 安全合并与卸载无残留测试；
   - `parsers-bundle.js` IIFE 语法与导出契约检查。
3. **双端生产构建验证**：
   - `pnpm build`（Next.js 云端 HUD 页与 API 构建通过，不破坏 Vercel 部署与 `@vercel/nft` 打包）；
   - `pnpm --dir desktop tauri build`（在当前 Windows 实机完成原生安装包编译并记录包体体积）。
4. **真机端到端验收**：
   - 启动编译后的桌面端，验证任务栏托盘图标、`Alt+Q` 秒弹/失焦隐藏、`Pin` 置顶与双环 HUD 渲染；
   - 用本机已有隔离 Chrome 登录目录触发真实账号并行采集，核对耗时、控制台零报错、无假数据注入；
   - 模拟写入官方 `statusLine` 与 `Stop` Hook 测试载荷，验证 `agy-inbox.json` 自动入库与后台异步推送到数据库/云端接口成功。

---

## 9. 留给实施规划阶段的具体实现项（Left to the Builder）
- `desktop/src-tauri/Cargo.toml` 中 Tauri v2 插件（`tray-icon`、`global-shortcut`、`autostart`、`single-instance`）与 `tokio-tungstenite` / `notify` / `reqwest` 的精确兼容版本号；
- Vite 共享 `@/` 路径别名配置与 `scripts/build-parser-bundle.mjs`（利用 `esbuild` 或零配置脚本打包 `extension/parsers/`）；
- Windows 与 macOS 托盘矢量/模板图标（`.ico` / `.png`）尺寸生成与 `tauri.conf.json` 资源声明；
- `.github/workflows/desktop-release.yml` 的缓存与产物上传配置。
