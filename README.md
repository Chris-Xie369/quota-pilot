# QuotaPilot（额度领航）

纯个人自用（单用户）的跨设备 Google AI 多账号权益与用量总控台（Next.js App Router + TypeScript + Prisma + Tailwind CSS）。

## 核心特性（V1）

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

外挂脚本或浏览器扩展可通过 `POST /api/v1/quota/sync` 自动上报最新状态（支持 `accountId` 或 `accountName` + `poolKey`）：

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

## 常用开发与验证命令

- `pnpm dev`：启动本地开发服务器
- `pnpm test`：运行 Vitest 单元测试（Mapper、自动复位、智能选号、预警、鉴权加密）
- `pnpm build`：执行 `prisma generate && next build` 生产构建校验
