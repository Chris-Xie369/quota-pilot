# QuotaPilot（额度领航）

纯个人自用（单用户）的跨设备 Google AI 多账号权益与用量总控台（Next.js App Router + TypeScript + Prisma + Tailwind CSS + Tauri v2 桌面端）。

## 桌面端 Radar Telemetry HUD（推荐，Windows / macOS）

独立封装的原生轻量托盘/菜单栏弹出窗（**Radar Telemetry HUD · 双环领航舱**），打包后**零 Node.js 与 Playwright 运行时依赖**：

- **全局热键与轻量化单账号窗口**：Windows 使用 `Alt+Q`，macOS 使用 `Option+Q`（可在设置抽屉自定义热键、开机自启与托盘剩余显示）；支持暗夜驾驶舱 / 极简浅色 / 跟随系统主题、窗口置顶（Pin）、自由拖拽/缩放及位置尺寸记忆，关闭自动收起回托盘。
- **账号绑定 Chrome 个人资料与官方 `--no-browser` 模式**：可在账号「管理 → 关联 Chrome 个人资料」中为不同 Google 账号指定对应 Chrome Profile（默认按邮箱自动匹配）。触发「打开用量页」或官方 `agy login` 切号时将优先聚焦该资料窗口，减少切错账号；也可在设置中开启「仅复制链接（`--no-browser`）」，手动粘贴到任意浏览器并填回授权码。
- **Local-First + 异步云端同步架构**：
  - 所有账号状态、手动校准与冷却倒计时均毫秒级写入本地持久化存储（Windows：`%LOCALAPPDATA%\QuotaPilot\`，macOS：`~/Library/Application Support/QuotaPilot/`，支持通过 `QUOTAPILOT_DATA_DIR` 环境变量覆盖），断网也能秒开与校准。
  - 在设置抽屉填入云端 `Server URL` 与 `X-API-Key` 后，本地变更将自动以 **3 秒防抖异步推送** 至 `/api/v1/quota/sync`（`snapshot_sync`），支持首启自动拉取云端快照及手动立即推送/拉取，Web 与手机端通过 Vercel 域名即可无缝同步查看。
- **优先连接日常 Chrome**。桌面端通过 Chrome 原生消息收取权益数据。独立窗口作为备用方式。
- **Antigravity 官方 Hook 零点击桥接**：在桌面端设置抽屉一键安装 Antigravity 官方 `statusLine` / `Stop` Hook 桥接；触发后通过 `--report-agy-statusline` 与 `--report-agy-stop` CLI 快速路径毫秒级写入 `agy-inbox.json` 并由原生文件监听实时更新 HUD（支持账号邮箱绑定与旧版 Hook 路径冲突提醒）。
- **隐私与零真实邮箱约束**：本仓库代码、测试夹具与文档均仅使用匿名占位邮箱（如 `alpha@gmail.com`、`dev@gmail.com`、`studio@gmail.com`），绝不硬编码或提交任何真实个人邮箱或 `.env` 密钥。

### 首次连接日常 Chrome

1. 按 Alt+Q，点 **连接 Chrome**。桌面端会注册当前用户的本机连接，并打开扩展管理页和配套文件夹。Windows 默认目录是 `%LOCALAPPDATA%\QuotaPilot\resources\extension`。
2. 在需要连接的 Chrome 个人资料中，打开 `chrome://extensions/`，启用开发者模式，点 **加载已解压的扩展程序**，选择刚才的 extension 文件夹。已经加载这份扩展时，升级后在扩展页点重新加载。
3. 点浏览器工具栏的扩展图标，选择 **QuotaPilot Auto-Sync → 启用自动同步**。每个 Chrome 个人资料首次设置一次，无需输入邮箱、服务器、密钥或额度。同一 Chrome 资料里有多个网页账号时，分别打开一次相应 Gemini 页面。扩展会记住带账号编号且经头像邮箱识别的页面，下次按编号重新访问并再次核对邮箱。编号或邮箱不符时跳过，不会按旧编号写入。
4. 保持 QuotaPilot 在托盘运行。首次开启及每小时，扩展会使用当前资料的非活动标签依次查看 Gemini 用量、Google One、AI 积分、Flow、Colab、开发者权益、AI Studio 和 Cloud 账单。后台检查不主动切换焦点，标签栏可能出现临时标签。可从扩展点「立即更新」或「暂停自动同步」。桌面端刷新按钮会通知在线扩展。扩展的小时周期与备用独立窗口的刷新设置分别管理。

### 读取范围和注意事项

- 点账号名可打开官方页面。Windows 会按 Chrome 个人资料中的主邮箱匹配，无法匹配时请确认页面头像。扩展以页面显示的 Google 账号邮箱为准。识别不到邮箱、发现冲突或页面要求验证时，保留已有数据。
- 每次只传递邮箱、权益字段和时间。扩展与桌面端之间不传输密码、Cookie、聊天正文或支付资料。已启用云端推送的设备会继续按原有配置同步。默认本机模式无需服务器。通过扩展高级设置也可沿用旧版云端同步或手动复制流程。
- 在「权益账单」中分别查看余额。Colab 按页面明确标注的余额及临期数量显示，临期部分包含在总余额内。图片生成只读取 Gemini 用量页面明确显示的剩余次数。各产品未公开的明细不会按套餐猜测。
- 开发者权益、Cloud 赠金明细和 AI Studio 预付余额在后台检查或访问对应页面时尝试同步。需要有明确的领取、激活、余额或到期字样。账号下有多个结算项目时请核对当前项目，本版本不合并多个项目的独立账本。不会代为领取、绑定付款方式、充值或购买。
- 若套餐由 Jio 等合作方管理且没有公开续费日，面板保留渠道和已知信息。到期和发放时间从实际页面读取。页面变化、折叠的控件和地区差异都可能影响识别。手工校准保留在账号高级设置中。

### 总览与认证

0.2.1 起，总览将每个已认证账号的 Gemini、Antigravity、订阅和已读取的全部权益集中在同一张卡中。只存了邮箱的账号保留在「＋ → 未认证账号」中。认证依据是本机成功识别邮箱的扩展上报、独立登录后的同步记录或已核对身份的 Antigravity 上报。不是对每个账号持续在线的保证。Web 使用已同步且有时间记录的账号。

桌面端启动和定时刷新遵循自动刷新开关，右上角按钮可随时刷新。独立会话以无界面方式采集。已安装旧版扩展时，需在各 Chrome 资料的扩展管理页重新加载 QuotaPilot Auto-Sync，才能使用新版刷新范围。

### Gemini 和 Antigravity 使用不同账号

例如日常浏览器在用 A，Antigravity 在用 B。面板顶部两列显示使用中的账号，最上方「领航建议」只用于推荐。

- Gemini 默认显示最近一次在前台成功同步的用量页邮箱。原生客户端使用不同邮箱时可选择 A 作为本机标记。切换标记不会改变客户端登录。
- 开启后台定时刷新后，打开面板或窗口切回前台会异步核对本机 Antigravity CLI 身份，5 秒内重复探测会合并检查。面板可见时约每分钟检查一次，收起时约每 5 分钟一次。检测到切号时查询新账号的用量和积分，账号不变时按设定间隔刷新。也可以随时手动刷新。查询前后登录邮箱不一致时拒绝入库。其他账号保留历史记录与上次核对时间，自动复位不代表已向官方重新查询。顶部账号切换器会对已触发自动复位的备用号标示「已复位」，并在当前活跃 CLI 低于 40% 时推荐最优备用号。
- 面板跟随 CLI 身份。图形客户端切号后，如果 CLI 没有同步切换，面板无法查询新账号。面板不会替你切号，也无法在同一 Windows 用户下直接查询全部非当前账号。
- 桌面端 Antigravity 优先按上报的邮箱分配。显示「上报」代表最近一次带邮箱的报告，不保证客户端此刻仍在线。即使 Google 网页登录过期，Antigravity 的上报仍可独立更新。
- 没有邮箱时，先显示「待确认」。在右侧选择 B 会把待确认的额度和之后无邮箱的上报记给 B。切换 Antigravity 账号时，请同步改选或取消指定。收到不同邮箱的上报时会自动取消旧指定。旧版自动记下的账号不会直接用于无邮箱上报。
- Web 两列都是本浏览器的标记。手动标记不修改 Google 登录、账号权益或云端的当前账号。点产品页签后，描边标识该产品所选的账号。标记可相同也可不同。

### 桌面端本地构建与打包（Windows & macOS）

```bash
# 1. 构建共享解析器资源包 (生成 desktop/src-tauri/resources/parsers-bundle.js)
pnpm build:parsers

# 2. 安装桌面端前端依赖并校验（如需重新生成图标可执行 pnpm generate:icons）
pnpm --dir desktop install

# 3. 本地开发模式启动桌面端
pnpm --dir desktop tauri dev

# 4. 构建生产桌面端安装包
#    - 默认产物位于 desktop/src-tauri/target/release/bundle/：
#      - Windows：.msi (msi/) 与 NSIS 安装程序 .exe (nsis/)
#      - macOS：.app 与磁盘映像 .dmg (dmg/)
#    - macOS 通用二进制可加 --target universal-apple-darwin，
#      .dmg 产物位于 desktop/src-tauri/target/universal-apple-darwin/release/bundle/dmg/
pnpm --dir desktop tauri build

#    - Windows 受限网络回退（若下载 GitHub WiX Toolset wix314-binaries.zip 超时，仅打包 NSIS .exe）：
pnpm --dir desktop tauri build --bundles nsis
```

- **Windows 安装与本地打包说明**：运行构建产物中的 `.msi` 或 `.exe` 安装程序即可使用，启动后常驻系统托盘，按 `Alt+Q` 呼出/收起面板。若本机受限网络下载 GitHub WiX Toolset（`wix314-binaries.zip`）超时，可使用 `pnpm --dir desktop tauri build --bundles nsis` 仅生成 NSIS `.exe` 安装包；若本地仍需打包 `.msi`，可提前预置 WiX 3.14 到 `%LOCALAPPDATA%\tauri\WixTools314`（GitHub Actions `windows-latest` 会同时构建 `.msi` 与 NSIS `.exe`）。
- **macOS 安装**：打开 `.dmg` 并将 `QuotaPilot.app` 拖入「应用程序」，启动后常驻顶部菜单栏，按 `Option+Q` 呼出/收起面板。
- **跨平台自动发布 CI**：仓库内置 [`.github/workflows/desktop-release.yml`](./.github/workflows/desktop-release.yml)，推送 `v*` 标签或手动触发 `workflow_dispatch` 时自动在 `windows-latest` 与 `macos-latest`（`universal-apple-darwin`）完成测试并发布安装包。
- **桌面端在线自动更新（GitHub Releases + 签名密钥）**：
  - `v0.2.7` 起内置 Tauri 官方 `tauri-plugin-updater`，启动约 8 秒后静默检查 `releases/latest/download/latest.json`，设置抽屉底部亦提供「检查更新」与「一键更新」。
  - 维护者发布前只需在仓库 GitHub Settings → Secrets and variables → Actions 中配置签名私钥 `TAURI_SIGNING_PRIVATE_KEY`（由 `pnpm --dir desktop exec tauri signer generate` 生成；若设置了私钥密码则同步配 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`），后续推送 `v*` 标签即可自动发布 Release 与签名更新清单 `latest.json`。
  - 配套 Chrome 扩展仍受浏览器沙箱限制，仅在扩展本身升级时需在 `chrome://extensions/` 手动点击一次「重新加载」。

---

## Web 与手机

解锁后点 **＋** 输入邮箱，点账号名填写订阅和权益。刷新按钮重新读取面板数据库。浏览器自动采集可使用扩展，桌面端也能按现有设置推送到 Web。桌面自动推送会更新同一账号的数据，保留云端独有的账号和额度。彻底移除云端记录需要在设置里选择「用本机覆盖云端」并确认。手动拉取会替换本机数据，操作前请先备份。

### 本次 Web 数据库升级

`Account` 新增两个可空的日期字符串字段 `renewalDate` 与 `expiryDate`，格式均为 `YYYY-MM-DD`。旧记录继续支持 `billingDay`。旧版备份可导入。只用本地桌面端无需操作数据库。

先备份 Web 数据库，核对连接的目标库，检查差异只包含预期的新增字段后，再执行 `pnpm prisma db push` 和 `pnpm build`。生产数据库也可先单独执行以下等效的增量 SQL。不要接受意外的数据删除提示。

```sql
ALTER TABLE "Account" ADD COLUMN "renewalDate" TEXT;
ALTER TABLE "Account" ADD COLUMN "expiryDate" TEXT;
```

## 核心特性

- **快速校准**。点额度旁的「用尽」或「恢复」直接修改，点额度条可填写实际剩余百分比与时间。
- **自动复位引擎**：支持 `rolling_cooldown`（滚动冷却）、`daily`（每日定点）、`monthly_day`（每月清零，自动截断月末）与 `manual` 4 种模式，前后端双重触发校准。
- **顶部决策大脑**：
  - **「现在该用哪个号」**：按 Antigravity 各子池与 Gemini 网页端自动推荐最优号，优先消耗即将重置的满/半血账号；全限流时展示最快解封账号与恢复时间。
  - **防浪费预警条**：Flow Credits / Cloud 赠金清零前 N 天提醒，订阅扣费前 N 天带出月费与生态标签（如 `☁️ 主力云盘` vs `🛠️ 纯工具号`）。
- **按实际权益建卡**。新建账号默认套餐待确认，未采集到的额度可单独添加。
- **访问安全、数据主权与 V2 扩展**：`APP_PASSCODE` 单口令锁（30 天 `HttpOnly` Cookie）、JSON 完整导出/事务导入还原，以及预留 `POST /api/v1/quota/sync` 外部自动同步接口。

---

## 本地快速启动（SQLite）

仓库中的 Prisma 配置目前指向 PostgreSQL。使用 SQLite 时，先复制 `.env.example` 到 `.env`，选择本地数据库文件，在 `prisma/schema.prisma` 中把 provider 改为 `sqlite` 并移除 directUrl。只在空白的本地演示库执行下方的演示数据步骤。

```bash
# 1. 安装依赖
pnpm install

# 2. 生成 Prisma Client 并初始化本地 SQLite 数据库 (prisma/dev.db)
pnpm db:generate
pnpm db:push

# 3. 写入 3 个演示账号（幂等，重复执行不会覆盖现有数据；如需强制重置可设 SEED_FORCE=1）
pnpm db:seed

# 4. 启动本地开发服务
pnpm dev
```

访问 `http://localhost:3000`，首次将自动跳转到 `/unlock`，输入 `.env` 中的 `APP_PASSCODE`（默认 `123456`）即可进入面板。

---

## 环境变量说明

复制 `.env.example` 为 `.env`（生产部署请在 Vercel Project Settings 中配置）：

| 变量名 | 默认值（本地开发） | 说明 |
| :--- | :--- | :--- |
| `DATABASE_URL` | `file:./dev.db` | 数据库连接串（本地 SQLite，生产切 Supabase Pooler URL） |
| `DIRECT_URL` | — | **仅切 Supabase PostgreSQL 时必填**（Session / Direct URL，用于 `prisma db push`） |
| `APP_TIMEZONE` | `Asia/Shanghai` | 每日/月度复位与扣费日计算时区 |
| `APP_PASSCODE` | `123456` | 单用户访问口令（**生产部署务必修改为强口令**） |
| `SYNC_API_KEY` | `dev-sync-key-change-me` | V2 同步接口 `X-API-Key` 密钥（**生产部署务必替换为随机密钥**） |

---

## 切换到 Supabase PostgreSQL（3 步零代码改造）

QuotaPilot 的 `prisma/schema.prisma` 已遵循双库兼容规范（未使用 `enum` 与 `String[]`），上线切换 Supabase 仅需 3 步：

1. **修改 `prisma/schema.prisma` 数据源配置**：

```prisma
datasource db {
  provider  = "postgresql"
  url       = env("DATABASE_URL") // Supabase Transaction Pooler (port 6543, ?pgbouncer=true)
  directUrl = env("DIRECT_URL")   // Supabase Direct / Session (port 5432)
}
```

2. **配置 `.env` 或部署环境变量**：

```env
DATABASE_URL="postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres?pgbouncer=true"
DIRECT_URL="postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres"
```

3. **同步表结构（可选迁移数据）**：

```bash
pnpm db:generate
pnpm db:push
# 如需初始化演示数据可执行 pnpm db:seed，或直接在面板导入本地导出的 .json 备份文件
```

---

## 部署到 Vercel

1. 将仓库推送到 GitHub，并在 Vercel 中选择 **Import Project**。
2. 在 Vercel 环境变量中添加：
   - `DATABASE_URL`（Supabase Pooler 连接串）
   - `DIRECT_URL`（Supabase Direct 连接串）
   - `APP_TIMEZONE`（例如 `Asia/Shanghai`）
   - `APP_PASSCODE`（自定义登录口令）
   - `SYNC_API_KEY`（自定义随机密钥）
3. 确认 Build Command 为 `pnpm build`（已内置 `prisma generate && next build`）。
4. 部署完成后，通过手机或桌面浏览器访问域名，输入口令即可跨设备实时同步。

---

## V2 外部同步 API 使用示例

外挂脚本、浏览器扩展或桌面端可通过 `/api/v1/quota/sync`（`X-API-Key` 鉴权）同步状态：

- `GET /api/v1/quota/sync`：拉取云端完整账号与额度池快照（返回 `{ ok, serverTime, settings, accounts }`，含 `billingProvider` 等订阅字段，读取前自动执行到期复位）。
- `POST /api/v1/quota/sync`：支持 `single`（单池兼容）、`batch`（单账号批量 upsert，支持 `account.billingProvider`）与 `snapshot_sync`（桌面端全量快照同步，支持 `pruneMissingPools` / `pruneMissingAccounts` / `confirmEmptyPrune` 防误删保护）。

> **数据库迁移说明（`Account.billingProvider`）**：若从旧版本升级数据库结构（新增 `Account.billingProvider` 字段，用于区分 Google 直付 / Apple / Google Play 代扣），更新代码或切换数据库后请务必执行 `pnpm db:generate && pnpm db:push`。

**Bash / macOS / Linux (`curl`)：**

```bash
curl -X POST "http://localhost:3000/api/v1/quota/sync" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: dev-sync-key-change-me" \
  -d '{
    "accountName": "主号-工作",
    "poolKey": "ag_gemini",
    "status": "limited"
  }'
```

**Windows PowerShell：**

```powershell
Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/v1/quota/sync" `
  -Headers @{ "X-API-Key" = "dev-sync-key-change-me" } `
  -ContentType "application/json" `
  -Body '{"accountName":"主号-工作","poolKey":"flow_credits","remainingValue":18000}'
```

---

## Chrome 自动同步扩展（V2 Phase 2）安装与使用指南

仓库内置零构建 Manifest V3 伴侣扩展 [`extension/`](./extension/)，直接复用本机 Chrome 各 Profile 已登录的 Google 会话采集真实额度，密码与 Cookie 不离开本地。

### 1. 安装步骤（零构建直装）
1. 在需要同步对应 Google 账号的 Chrome Profile 中打开 `chrome://extensions`；
2. 打开右上角 **「开发者模式」**；
3. 点击 **「加载已解压的扩展程序」**，选择项目根目录下的 `extension/` 文件夹。

### 2. 配置与绑定（1 Chrome Profile = 1 Google 账号）
1. 点击浏览器右上角 **QuotaPilot Auto-Sync** 扩展图标；
2. 填写：
   - **Server URL**：本地开发填 `http://localhost:3000`，线上填 `https://quota-pilot.vercel.app`
   - **X-API-Key**：`.env`（或 Vercel 环境变量）中的 `SYNC_API_KEY`
   - **绑定 Google 邮箱 (`accountKey`)**：当前 Chrome Profile 登录的 Google 账号邮箱（如 `alpha@gmail.com`）
3. 点击 **「测试连接」** 确认返回成功，再点 **「保存配置」**。

### 3. 采集与同步方式（零后台打扰）
- **被动顺手捕获（默认开启）**：日常打开 Google Flow / Google One / Gemini / Cloud Billing 页面停留约 2 秒，扩展自动读取文本并在 ≥ 60 秒节流后静默推送到 `POST /api/v1/quota/sync`（`mode: "batch"`）。
- **Popup 一键同步**：随时点击扩展弹窗的 **「↻ 同步当前页」** 或 **「⚡ 一键全量同步」**。
- **后台定时开标签（默认关闭）**：可在弹窗「高级设置与解析诊断」按需开启（`>= 60` 分钟），若遇 Google 登录过期或人机验证会立即停止并标为 `需登录`，绝不绕过验证。

### 4. 支持的真实数据源优先级
1. **Google Flow (`labs.google/fx/tools/flow`)**：自动抓取剩余 Flow Credits、总额度（若有）与清零周期；
2. **Google One (`one.google.com/settings`)**：自动抓取订阅等级（`AI Pro` / `AI Ultra` / `AI Plus`）、月费、币种与扣费日（Apple / Google Play 代扣时不覆盖手动月费）；
3. **Gemini 网页端 (`gemini.google.com`)**：自动检测限流提示横幅及预计解封时间；
4. **Google Cloud Billing (`console.cloud.google.com/billing`)**：识别显式赠金余额（未识别到时优雅跳过，不覆盖手动值）。

> **Antigravity 网页检查（扩展 0.3.8）**：在已登录的 [Antigravity Web](https://antigravity.google.com/) 中，如有模型额度区域，先将它展开，再打开扩展点击「检查当前页」。若只显示远程控制列表，检查会提示缺少额度信息，无需连接实例。检查使用 Chrome 的临时标签页权限，不保存或同步检查结果。未发现字段不代表额度为零。当前仍由官方 CLI 提供桌面用量。详见[单用户隔离实验](docs/agy-multi-environment.md)。

---

## 常用开发与验证命令

- `pnpm dev`：启动 Web 本地开发服务器
- `pnpm build:parsers`：编译打包共享解析器到桌面端内嵌资源 `desktop/src-tauri/resources/parsers-bundle.js`
- `pnpm generate:icons`：重新生成桌面端与应用托盘图标
- `pnpm test`：运行 Vitest 单元测试（Mapper、自动复位、智能选号、预警、Pace Tick、同步校验、扩展解析器夹具）
- `pnpm build`：执行 `prisma generate && next build` 生产构建校验
- `pnpm --dir desktop exec tsc --noEmit` & `pnpm --dir desktop build`：桌面端前端类型检查与 Vite 构建
- `cargo test --manifest-path desktop/src-tauri/Cargo.toml`：运行桌面端 Rust 后端单元测试
- `pnpm --dir desktop tauri build`：构建本机生产桌面端可执行文件与安装包（默认输出至 `desktop/src-tauri/target/release/bundle/`，含 `.msi` / `.exe` / `.dmg`；macOS 加 `--target universal-apple-darwin` 时 `.dmg` 输出至 `desktop/src-tauri/target/universal-apple-darwin/release/bundle/dmg/`）
- `pnpm --dir desktop tauri build --bundles nsis`：Windows 受限网络本地打包回退命令（跳过 `wix314-binaries.zip` 下载，仅构建 NSIS `.exe`；本地需 `.msi` 时可先预置 `%LOCALAPPDATA%\tauri\WixTools314`，GitHub Actions `windows-latest` 会同时构建 `.msi` 与 `.exe`）
