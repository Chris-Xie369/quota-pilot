import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

function addMs(base: Date, ms: number): Date {
  return new Date(base.getTime() + ms);
}

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const DAY = 24 * HOUR;

async function main() {
  await prisma.appSetting.upsert({
    where: { id: "default" },
    update: {},
    create: {
      id: "default",
      defaultResetAlertDays: 5,
      billingAlertDays: 3,
      expiringSoonHours: 3,
    },
  });

  const existingCount = await prisma.account.count();
  if (existingCount > 0 && process.env.SEED_FORCE !== "1") {
    console.log(
      `[seed] Found ${existingCount} existing account(s). Skipping seed (set SEED_FORCE=1 to reset).`,
    );
    return;
  }

  if (existingCount > 0 && process.env.SEED_FORCE === "1") {
    console.log("[seed] SEED_FORCE=1 detected, clearing existing accounts...");
    await prisma.account.deleteMany();
  }

  const now = new Date();

  await prisma.account.create({
    data: {
      name: "主号-工作",
      emailHint: "work***@gmail.com",
      chromeProfile: "Work · 蓝标",
      colorTag: "#3B82F6",
      planTier: "AI Ultra",
      ecosystemTagsJson: JSON.stringify(["☁️ 主力云盘", "💼 Workspace"]),
      billingDay: 15,
      monthlyCost: 249.99,
      currency: "USD",
      sortOrder: 0,
      pools: {
        create: [
          {
            category: "gemini",
            layer: "core",
            enabled: true,
            name: "Gemini 网页端",
            poolKey: "gemini_web",
            mode: "status",
            status: "full",
            resetType: "rolling_cooldown",
            cooldownHours: 5,
            alertDaysBeforeReset: 0,
            sortOrder: 0,
            lastUpdatedBy: "manual",
          },
          {
            category: "antigravity",
            layer: "core",
            enabled: true,
            name: "Antigravity · Gemini 池",
            poolKey: "ag_gemini",
            mode: "status",
            status: "half",
            resetType: "rolling_cooldown",
            cooldownHours: 5,
            nextResetAt: addMs(now, 2 * HOUR + 15 * MINUTE),
            alertDaysBeforeReset: 0,
            sortOrder: 1,
            lastUpdatedBy: "manual",
          },
          {
            category: "antigravity",
            layer: "core",
            enabled: true,
            name: "Antigravity · Claude/第三方池",
            poolKey: "ag_claude",
            mode: "status",
            status: "limited",
            resetType: "rolling_cooldown",
            cooldownHours: 5,
            nextResetAt: addMs(now, 3 * HOUR + 40 * MINUTE),
            alertDaysBeforeReset: 0,
            sortOrder: 2,
            lastUpdatedBy: "manual",
          },
          {
            category: "credits",
            layer: "core",
            enabled: true,
            name: "Google Flow Credits",
            poolKey: "flow_credits",
            mode: "numeric",
            remainingValue: 18400,
            totalValue: 25000,
            unit: "Credits",
            quickStep: 50,
            quickStepSecondary: 100,
            resetType: "monthly_day",
            resetDayOfMonth: 15,
            nextResetAt: addMs(now, 4 * DAY),
            alertDaysBeforeReset: 5,
            sortOrder: 3,
            lastUpdatedBy: "manual",
          },
          {
            category: "cloud_credit",
            layer: "core",
            enabled: true,
            name: "Google Cloud 月度赠金",
            poolKey: "cloud_credit",
            mode: "numeric",
            remainingValue: 72,
            totalValue: 100,
            unit: "USD",
            quickStep: 1,
            quickStepSecondary: 5,
            resetType: "monthly_day",
            resetDayOfMonth: 15,
            nextResetAt: addMs(now, 4 * DAY),
            alertDaysBeforeReset: 5,
            sortOrder: 4,
            lastUpdatedBy: "manual",
          },
          {
            category: "daily_feature",
            layer: "optional",
            enabled: true,
            name: "Veo 视频生成",
            poolKey: "veo_video",
            mode: "numeric",
            remainingValue: 4,
            totalValue: 5,
            unit: "次",
            quickStep: 1,
            resetType: "daily",
            dailyResetTime: "00:00",
            nextResetAt: addMs(now, 8 * HOUR),
            alertDaysBeforeReset: 0,
            sortOrder: 10,
            lastUpdatedBy: "manual",
          },
        ],
      },
    },
  });

  await prisma.account.create({
    data: {
      name: "副号-开发",
      emailHint: "dev***@gmail.com",
      chromeProfile: "Dev · 绿标",
      colorTag: "#10B981",
      planTier: "AI Pro",
      ecosystemTagsJson: JSON.stringify(["🛠️ 纯工具号"]),
      billingDay: 12,
      monthlyCost: 19.99,
      currency: "USD",
      sortOrder: 1,
      pools: {
        create: [
          {
            category: "gemini",
            layer: "core",
            enabled: true,
            name: "Gemini 网页端",
            poolKey: "gemini_web",
            mode: "status",
            status: "full",
            resetType: "rolling_cooldown",
            cooldownHours: 5,
            alertDaysBeforeReset: 0,
            sortOrder: 0,
            lastUpdatedBy: "manual",
          },
          {
            category: "antigravity",
            layer: "core",
            enabled: true,
            name: "Antigravity · Gemini 池",
            poolKey: "ag_gemini",
            mode: "status",
            status: "full",
            resetType: "rolling_cooldown",
            cooldownHours: 5,
            alertDaysBeforeReset: 0,
            sortOrder: 1,
            lastUpdatedBy: "manual",
          },
          {
            category: "antigravity",
            layer: "core",
            enabled: true,
            name: "Antigravity · Claude/第三方池",
            poolKey: "ag_claude",
            mode: "status",
            status: "half",
            resetType: "rolling_cooldown",
            cooldownHours: 5,
            nextResetAt: addMs(now, 1 * HOUR + 30 * MINUTE),
            alertDaysBeforeReset: 0,
            sortOrder: 2,
            lastUpdatedBy: "api",
          },
          {
            category: "credits",
            layer: "core",
            enabled: true,
            name: "Google Flow Credits",
            poolKey: "flow_credits",
            mode: "numeric",
            remainingValue: 650,
            totalValue: 1000,
            unit: "Credits",
            quickStep: 50,
            quickStepSecondary: 100,
            resetType: "monthly_day",
            resetDayOfMonth: 12,
            nextResetAt: addMs(now, 2 * DAY),
            alertDaysBeforeReset: 5,
            sortOrder: 3,
            lastUpdatedBy: "manual",
          },
          {
            category: "cloud_credit",
            layer: "core",
            enabled: true,
            name: "Google Cloud 月度赠金",
            poolKey: "cloud_credit",
            mode: "numeric",
            remainingValue: 8,
            totalValue: 10,
            unit: "USD",
            quickStep: 1,
            quickStepSecondary: 5,
            resetType: "monthly_day",
            resetDayOfMonth: 12,
            nextResetAt: addMs(now, 2 * DAY),
            alertDaysBeforeReset: 5,
            sortOrder: 4,
            lastUpdatedBy: "manual",
          },
          {
            category: "colab",
            layer: "optional",
            enabled: false,
            name: "Google Colab 算力",
            poolKey: "colab_cu",
            mode: "numeric",
            remainingValue: 100,
            totalValue: 100,
            unit: "CU",
            quickStep: 10,
            resetType: "manual",
            alertDaysBeforeReset: 0,
            sortOrder: 10,
            lastUpdatedBy: "manual",
          },
        ],
      },
    },
  });

  await prisma.account.create({
    data: {
      name: "轻量号-备用",
      emailHint: "alt***@gmail.com",
      chromeProfile: "Personal · 紫标",
      colorTag: "#8B5CF6",
      planTier: "AI Plus",
      ecosystemTagsJson: JSON.stringify(["📺 YouTube", "🏠 Google Home"]),
      billingDay: 28,
      monthlyCost: 9.99,
      currency: "USD",
      sortOrder: 2,
      pools: {
        create: [
          {
            category: "gemini",
            layer: "core",
            enabled: true,
            name: "Gemini 网页端",
            poolKey: "gemini_web",
            mode: "status",
            status: "low",
            resetType: "rolling_cooldown",
            cooldownHours: 5,
            nextResetAt: addMs(now, 4 * HOUR + 10 * MINUTE),
            alertDaysBeforeReset: 0,
            sortOrder: 0,
            lastUpdatedBy: "manual",
          },
          {
            category: "antigravity",
            layer: "core",
            enabled: true,
            name: "Antigravity · Gemini 池",
            poolKey: "ag_gemini",
            mode: "status",
            status: "full",
            resetType: "rolling_cooldown",
            cooldownHours: 5,
            alertDaysBeforeReset: 0,
            sortOrder: 1,
            lastUpdatedBy: "auto_reset",
          },
          {
            category: "credits",
            layer: "core",
            enabled: true,
            name: "Google Flow Credits",
            poolKey: "flow_credits",
            mode: "numeric",
            remainingValue: 180,
            totalValue: 200,
            unit: "Credits",
            quickStep: 50,
            quickStepSecondary: 100,
            resetType: "monthly_day",
            resetDayOfMonth: 28,
            nextResetAt: addMs(now, 18 * DAY),
            alertDaysBeforeReset: 5,
            sortOrder: 2,
            lastUpdatedBy: "manual",
          },
        ],
      },
    },
  });

  console.log("[seed] Seeded 3 demo accounts and default settings.");
}

main()
  .catch((error) => {
    console.error("[seed] Failed:", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
