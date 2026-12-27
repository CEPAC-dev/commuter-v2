import { redirect } from "next/navigation";
import { DatabaseBackup } from "lucide-react";
import { getSession } from "@/lib/auth/session";
import { AdminPageContainer, AdminPageHeader } from "@/components/admin/layout";
import BackupsClient from "@/components/admin/BackupsClient";

export const dynamic = "force-dynamic";

export default async function AdminBackupsPage() {
  const session = await getSession();
  if (!session || session.role !== "admin") redirect("/admin/login");

  return (
    <AdminPageContainer maxWidth={1180}>
      <AdminPageHeader
        title="Database backups"
        description="Monitor encrypted production backups, run one on demand, and verify restores."
        icon={DatabaseBackup}
      />
      <BackupsClient />
    </AdminPageContainer>
  );
}
