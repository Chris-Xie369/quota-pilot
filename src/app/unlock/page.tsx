import { UnlockForm } from "@/components/auth/unlock-form";

export const dynamic = "force-dynamic";

export default async function UnlockPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const sp = await searchParams;
  const unconfigured =
    sp.error === "unconfigured" || !process.env.APP_PASSCODE?.trim();

  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--background)] px-4 py-10">
      <UnlockForm unconfigured={unconfigured} />
    </main>
  );
}
