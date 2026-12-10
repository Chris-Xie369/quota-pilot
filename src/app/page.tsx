import { loadDashboardData } from "@/lib/quota/dashboard-loader";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const initialData = await loadDashboardData();
  return <DashboardShell initialData={initialData} />;
}
