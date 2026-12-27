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
        title="Database backups & migration export"
        description="Download lossless MongoDB snapshots directly in your browser for safekeeping and PostgreSQL/Prisma migration."
        icon={DatabaseBackup}
      />
      <BackupsClient />
    </AdminPageContainer>
  );
}
