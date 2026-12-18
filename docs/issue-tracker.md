# QuotaPilot 问题台账（Issue Tracker）

> **隐私约定**：本台账严格遵守仓库隐私规范，所有记录均使用匿名代称（如 `账号 A`、`账号 B`、`alpha@gmail.com`），绝不记录真实个人邮箱、令牌或凭据。

## 状态与优先级约定

- **状态**：
  - `待修复`：已定位代码根因，可立即排期修复
  - `待确认方案`：存在多种交互/技术路线，需先确认取舍
  - `进行中`：正在开发与验证
  - `受限/阻塞`：受外部官方接口/系统边界限制，暂无法直接实现目标态
  - `已解决`：已修复并通过回归测试
- **优先级**：`P0`（阻塞核心可用性）/ `P1`（明显体验或逻辑问题）/ `P2`（体验优化与架构演进）

---

## 台账总览

| 编号 | 提出时间 | 标题 | 模块 | 优先级 | 当前状态 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| [QP-001](#qp-001) | 2026-12-17 | 单账号视图下点击刷新，提示并刷新了非当前选中账号 | 桌面端刷新链路 / HUD | P1 | 已解决 |
| [QP-002a](#qp-002a) | 2026-12-17 | 切换查看 Google 账号与切换 Antigravity CLI 账号语义分离 | 单账号切换器 / Antigravity | P1 | 已解决 |
| [QP-002b](#qp-002b) | 2026-12-17 | Antigravity 已登录过账号免重登无感切换（并重启应用） | Antigravity 切号机制 | P1 | 受限/阻塞 |
| [QP-003](#qp-003) | 2026-12-17 | Google 网页权益后台采集默认纯被动顺手捕获，禁止后台自动开页 | Chrome 扩展 / CDP 采集 | P2 | 已解决 |

---

## 问题详情与追溯记录

### QP-001
- **标题**：单账号视图下点击刷新，提示并刷新了非当前选中账号
- **状态**：`已解决`（2026-12-17）· **优先级**：`P1`
- **现象描述**：
  - 在单账号聚焦视图当前选中 `账号 A`（且为当前本机 CLI 账号）时，点击右上角刷新按钮，界面顶部状态条却显示 `正在静默刷新 账号 B...`。
- **根因定位**：
  1. [hud-titlebar.tsx](file:///d:/Workspace/Project/quota-pilot/src/components/hud/hud-titlebar.tsx) 右上角刷新按钮此前调用的是全局 `onRefreshAll()`（`refreshAccounts(null)`）。
  2. [cdp_collector.rs](file:///d:/Workspace/Project/quota-pilot/desktop/src-tauri/src/cdp_collector.rs) 的 `start_refresh_accounts` 在 `account_id` 为 `None` 时会遍历本地留有独立 CDP Profile 目录的其他账号并拉起后台静默刷新。
- **已落地修复**：
  1. [hud-titlebar.tsx](file:///d:/Workspace/Project/quota-pilot/src/components/hud/hud-titlebar.tsx) 在存在 `activeAccount` 且适配器提供 `onRefreshAccount` 时，顶栏刷新按钮改为仅调用 `onRefreshAccount(activeAccount)`（托盘右键菜单「立即刷新全部」仍保留全局刷新）。
  2. [cdp_collector.rs](file:///d:/Workspace/Project/quota-pilot/desktop/src-tauri/src/cdp_collector.rs) 新增纯决策函数 `decide_single_account_refresh_mode` 并更新 `start_refresh_accounts`：传入 `account_id` 时严格只刷新该选中账号（按「单账号 CDP Profile / 扩展桥接 / 本机活跃 CLI」分流，绝不连带刷新其他账号，且在释放 `store` 互斥锁后才按需触发 `agy_poll::start`）。
  3. [single-account-view.tsx](file:///d:/Workspace/Project/quota-pilot/src/components/hud/single-account-view.tsx) 仅在 `refreshingAccountId` 为空或等于当前账号 `id` 时展示采集进度横幅。
- **回归验证**：`cargo test --manifest-path desktop/src-tauri/Cargo.toml`（含 `test_decide_single_account_refresh_mode`）与 `pnpm test`、`pnpm --dir desktop build`、`pnpm build` 均已通过。

---

### QP-002a
- **标题**：切换账号始终显示所选账号的 Antigravity 快照，右上角提供极简「切换 / 登录 CLI」入口
- **状态**：`已解决`（2026-12-18 · `v0.2.5`）· **优先级**：`P1`
- **需求拆解**：
  - 顶部切换器切换到任意 Google 账号时，卡片内包括 Antigravity 在内的全部区域应统一展示**该所选账号自身**的最新/历史快照，不混显其他账号的 CLI 数据；仅在顶部下拉列表中用绿色 `CLI` 徽标标识当前活跃账号。
  - 切换账号查看时不主动弹出浏览器登录；在非当前 CLI 账号的 Antigravity 卡片右上角保留极简「切换 CLI / 登录 CLI」按钮，按需触发官方 `agy login`。
- **已落地修复**：
  1. [types.ts](file:///d:/Workspace/Project/quota-pilot/src/components/hud/types.ts) 新增纯函数 `resolveAgyActionLabel`，并在 [hud-helpers.test.ts](file:///d:/Workspace/Project/quota-pilot/src/components/hud/__tests__/hud-helpers.test.ts) 补全单测。
  2. [radar-telemetry-hud.tsx](file:///d:/Workspace/Project/quota-pilot/src/components/hud/radar-telemetry-hud.tsx) 与 [single-account-view.tsx](file:///d:/Workspace/Project/quota-pilot/src/components/hud/single-account-view.tsx)：
     - Antigravity 卡片始终严格展示当前所选账号自己的实时数据或历史快照，不再混显其他账号数据或跨账号提示横幅。
     - 当选中非当前 CLI 账号时，Antigravity 卡片右上角渲染紧凑按钮（已有历史显示 `切换 CLI`，未登录过显示 `登录 CLI`）；点击后静默复制该账号邮箱并触发官方 `agy login` 走浏览器完成授权及额度同步。

---

### QP-002b
- **标题**：Antigravity 已登录过的账号希望免重登无感直切（含联动重启客户端）
- **状态**：`受限/阻塞` · **优先级**：`P1`
- **边界核查记录**：
  1. **官方 CLI 能力边界**（已实测本机 `agy v1.5.32`）：`agy` 仅提供 `agy login`（拉起浏览器 OAuth）、`agy login --no-browser`（贴链接与码）、`agy login --status` 与 `agy logout`。官方命令行与公开 OAuth Scope 均**不支持**“按邮箱在多份已授权账号间免认证切换”或“自动重启切换客户端账号”。
  2. **安全与合规红线**：部分第三方切换器通过读取、备份并覆写系统凭据管理器（Windows Credential Manager / Keychain）或客户端私有状态文件中的 Refresh Token 实现免重登直切；该做法依赖非公开私有凭据结构，存在令牌吊销和账号风险，且违反本仓库既有安全原则（不读取、不搬运、不修改其他应用的系统凭据），因此项目**不采纳**覆写凭据实现直切。
- **当前策略**（已于 `v0.2.6` 在官方合规路径内进一步降摩擦）：
  - **平时看额度 0 登录**：对未登录或非当前 Antigravity 账号，保留最近一次核对的历史快照与基于重置时间的自动复位推算；顶部切换器对已由自动复位回满的备用号显示「已复位」，并在当前活跃 CLI 低于 40% 时自动为最充裕备用号标出「推荐」。
  - **绑定 Chrome 个人资料精准聚焦**：支持在账号编辑面板为每个账号指定（或按邮箱自动匹配）Chrome 个人资料；点击 `切换 CLI` / `登录 CLI` 调用官方 `agy login` 前先聚焦对应 Chrome 资料窗口，使授权页直接打开在已登录目标账号的浏览器中，点 1 下确认即可完成，减少切错资料或重输邮箱。
  - **官方 `--no-browser` 链接复制模式**：设置抽屉新增「官方 CLI 登录时仅复制链接（`--no-browser`）」开关，开启后自动提取并复制官方登录 URL，支持在顶部状态条直接填回授权码。
  - **切回前台秒级跟进**：窗口重新聚焦与打开面板的 `agy login --status` 防抖缩短至 5 秒，任何官方途径切号后切回面板即可快速同步。

---

### QP-003
- **标题**：Chrome 扩展后台刷新会自动打开临时标签页，改为默认纯被动无感同步
- **状态**：`已解决`（2026-12-17 · 扩展 `0.3.9` / `v0.2.4`）· **优先级**：`P2`
- **已落地修复**：
  1. [extension/desktop-sync.js](file:///d:/Workspace/Project/quota-pilot/extension/desktop-sync.js) 新增 `qpDesktopAutoTabs` 开关（默认 `false`）：
     - 启用扩展同步后，默认仅在用户日常访问 Google 用量/订阅页时顺手被动捕获并回传桌面端，**不会**注册定时开页闹钟，也不会在收到桌面端刷新或切账号信号时自动创建后台标签页。
     - 仅当用户在扩展弹窗明确勾选「允许后台自动开标签页定时刷新」或主动点击「手动刷全页」时，才会执行后台标签页巡检。
  2. [extension/popup.html](file:///d:/Workspace/Project/quota-pilot/extension/popup.html)、[extension/popup.js](file:///d:/Workspace/Project/quota-pilot/extension/popup.js) 与 [extension/manifest.json](file:///d:/Workspace/Project/quota-pilot/extension/manifest.json)（升级至 `0.3.9`）同步更新交互文案与勾选开关。
  3. [desktop-sync.test.ts](file:///d:/Workspace/Project/quota-pilot/src/lib/extension/__tests__/desktop-sync.test.ts) 新增回归单测验证默认纯被动模式绝不调用 `visit` 开页。
