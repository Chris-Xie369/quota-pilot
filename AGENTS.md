# AGENTS.md — QuotaPilot 开发规范

## 项目定位
QuotaPilot（额度领航）是个人单用户 Google AI 多账号权益与用量面板（Next.js App Router + TypeScript + Prisma + Tailwind/shadcn）。

## 核心架构红线
1. **数据库双兼容**：本地默认 SQLite，生产支持切换 Supabase PostgreSQL。`prisma/schema.prisma` **禁止使用 `enum` 和 `String[]`**，枚举与数组结构统一由 `src/types/quota.ts` + `src/lib/validators.ts`（Zod）约束。
2. **核心逻辑纯函数化**：自动复位、智能选号、防浪费预警统一放在 `src/lib/quota/`，保持无 UI 依赖并配套 Vitest 单测。
3. **服务端读取必做复位校验**：任何读取面板/账号数据的接口（含 SSR 首屏与同步前）必须先调用 `applyDueResets()`，严禁返回过期状态。
4. **鉴权边界清晰**：除 `/unlock`、`/api/auth/*`、`/api/health`、`/api/v1/quota/sync`（走 `X-API-Key`）外，所有页面与业务 API 均受 `APP_PASSCODE` 会话保护；禁止向客户端暴露任何服务端密钥。
5. **1 秒交互原则**：高频状态切换与数值扣减必须在主卡片内 1 次点击完成（乐观更新 + 失败回滚），禁止跳转二级页面；手机端交互按钮高度 `>= 40px`。

## 常用命令
- 开发启动：`pnpm dev`
- 同步数据库：`pnpm prisma db push`
- 写入演示数据：`pnpm prisma db seed`
- 单元测试：`pnpm test`
- 生产构建检查：`pnpm build`

## 变更要求
- 每个里程碑完成前必须执行 `pnpm test` 与 `pnpm build` 验证通过。
- 修改 Schema 或环境变量时，同步更新 `.env.example` 与 `README.md`。
