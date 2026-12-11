# QuotaPilot（额度领航）

纯个人自用（单用户）的跨设备 Google AI 多账号权益与用量总控台（Next.js App Router + TypeScript + Prisma + Tailwind CSS）。

## 本机一键登录与真实数据自动同步（推荐）

无需安装 Chrome 扩展、无需配置密钥或手填邮箱，使用体验对齐 CC Switch：

1. Windows 用户直接双击根目录 [`启动QuotaPilot.bat`](./启动QuotaPilot.bat)（或命令行运行 `pnpm dev`）打开 `http://localhost:3000`；
2. 点击顶部 **`+ 添加 Google 账号`**，系统自动在本机 `%LOCALAPPDATA%\QuotaPilot\profiles` 下创建独立隔离的浏览器会话并弹出真实 Chrome 登录窗口；
3. 在弹出窗口中正常登录您的 Google 账号，登录完成后将自动读取 **Google One（套餐/月费/扣费日）**、**Google Flow Credits** 与 **Gemini 网页限流状态** 并保存至云端数据库，随后自动关闭窗口；
4. 后续支持后台静默定时刷新（默认每 60 分钟，可在右上角 **`⋯ → 采集设置、诊断与备份`** 中调整或关闭），手机或外网访问 Vercel 域名同样可查看最新真实数据。

---

## 核心特性（V1–V3 完整保留）

- **1 秒极速校准**：主卡片内 4 档状态胶囊（满血 / 半血 / 紧张 / 限流）一键切换；点限流自动启动冷却倒计时并支持 `+1h/+3h/+5h`、`1分钟后`、`设为今日` 及具体时刻微调；数值池支持直接点击修改余量与快捷扣减。
- **自动复位引擎**：支持 `rolling_cooldown`（滚动冷却）、`daily`（每日定点）、`monthly_day`（每月清零，自动截断月末）与 `manual` 4 种模式，前后端双重触发校准。
- **顶部决策大脑**：
  - **「现在该用哪个号」**：按 Antigravity 各子池与 Gemini 网页端自动推荐最优号，优先消耗即将重置的满/半血账号；全限流时展示最快解封账号与恢复时间。
  - **防浪费预警条**：Flow Credits / Cloud 赠金清零前 N 天提醒，订阅扣费前 N 天带出月费与生态标签（如 `☁️ 主力云盘` vs `🛠️ 纯工具号`）。
- **三层清爽架构 & 一键建号**：内置 `AI Pro` / `AI Ultra` / `AI Plus` / `Custom` 套餐模板，以及 6 个按需开关的第二层扩展池（Colab / Jules / 图片生成 / Veo / Deep Research / NotebookLM）。
- **访问安全、数据主权与 V2 扩展**：`APP_PASSCODE` 单口令锁（30 天 `HttpOnly` Cookie）、JSON 完整导出/事务导入还原，以及预留 `POST /api/v1/quota/sync` 外部自动同步接口。

---

## 本地快速启动（零配置 SQLite）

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

> 若从旧版本升级数据库结构（新增 `Account.billingProvider` 字段），切换或更新数据库后请执行 `pnpm db:generate && pnpm db:push`。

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
   - **绑定 Google 邮箱 (`accountKey`)**：当前 Chrome Profile 登录的 Google 账号邮箱（如 `work@gmail.com`）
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

> **说明**：Antigravity 桌面客户端额度不在浏览器页面内，暂不支持由 Chrome 扩展直采，继续在面板单行内点击 1 秒校准或通过 `POST /api/v1/quota/sync` 上报。

---

## 常用开发与验证命令

- `pnpm dev`：启动本地开发服务器
- `pnpm test`：运行 Vitest 单元测试（Mapper、自动复位、智能选号、预警、Pace Tick、同步校验、扩展解析器夹具）
- `pnpm build`：执行 `prisma generate && next build` 生产构建校验
