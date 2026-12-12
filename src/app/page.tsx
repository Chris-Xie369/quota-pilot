import { loadDashboardData } from "@/lib/quota/dashboard-loader";
import { WebHudShell } from "@/components/hud/web-hud-shell";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const initialData = await loadDashboardData();
  return <WebHudShell initialData={initialData} />;
}
